import { CODE_LENGTH, CODE_LETTERS } from '../shared/protocol.ts';
export { GameRoom } from './room.ts';
export { Campaign, DmIndex } from './campaign.ts';
export { Guard, Ops, Backups } from './ops.ts';
import type { ErrorReport } from './ops.ts';

// The Worker is the front door: it serves the game API and sends each
// game's connections to that game's own GameRoom (a Durable Object).
// Everything else (the web app's files) is served by Cloudflare directly.

const CODE = `[A-Za-z]{${CODE_LENGTH}}`;
const ROOM_PATH = new RegExp(`^/api/rooms/(${CODE})$`);
const WS_PATH = new RegExp(`^/ws/(${CODE})$`);
const IMAGE_PATH = new RegExp(`^/api/rooms/(${CODE})/images/([0-9a-f-]{36})$`);

function room(env: Env, code: string) {
  return env.GAME_ROOM.get(env.GAME_ROOM.idFromName(code.toUpperCase()));
}

function json(data: unknown, status = 200) {
  return Response.json(data, { status, headers: { 'cache-control': 'no-store' } });
}

/** Limits per visitor (IP address). */
const LIMITS = {
  create: { limit: 30, windowMs: 60 * 60 * 1000 }, // new games per hour
  miss: { limit: 40, windowMs: 10 * 60 * 1000 }, // wrong game codes per 10 minutes
  error: { limit: 30, windowMs: 60 * 60 * 1000 }, // error reports per hour
};

function guard(env: Env, request: Request) {
  const ip = request.headers.get('cf-connecting-ip') ?? 'local';
  return env.GUARD.get(env.GUARD.idFromName(ip));
}

const ops = (env: Env) => env.OPS.get(env.OPS.idFromName('ops'));

const tooMany = () => json({ error: 'Too many tries. Please wait a few minutes and try again.' }, 429);

const clip = (v: unknown, max: number) => (typeof v === 'string' ? v.slice(0, max) : undefined);

/** Every night: a backup of each campaign that changed since its last backup. */
async function nightlyBackups(env: Env) {
  for (const key of await ops(env).campaigns()) {
    try {
      const campaign = env.CAMPAIGN.get(env.CAMPAIGN.idFromName(key));
      const summary = await campaign.summary();
      if (!summary) continue;
      const backups = env.BACKUPS.get(env.BACKUPS.idFromName(key));
      if (summary.updatedAt <= (await backups.lastAt())) continue;
      const data = await campaign.exportAll();
      if (data) await backups.add(JSON.stringify(data));
    } catch (err) {
      console.error('backup failed', key.slice(0, 3), err);
    }
  }
}

function randomCode() {
  const bytes = crypto.getRandomValues(new Uint8Array(CODE_LENGTH));
  return Array.from(bytes, (b) => CODE_LETTERS[b % CODE_LETTERS.length]).join('');
}

export default {
  async fetch(request, env): Promise<Response> {
    const url = new URL(request.url);

    // A screen reports an error (shown in the Worker's logs, and kept in the error log).
    if (url.pathname === '/api/errors' && request.method === 'POST') {
      if (!(await guard(env, request).hit('error', LIMITS.error.limit, LIMITS.error.windowMs))) return tooMany();
      const body = (await request.json().catch(() => null)) as Record<string, unknown> | null;
      const report: ErrorReport = {
        at: Date.now(),
        message: clip(body?.message, 500) ?? 'Unknown error',
        stack: clip(body?.stack, 4000),
        where: clip(body?.where, 200),
        version: clip(body?.version, 40),
        agent: clip(request.headers.get('user-agent'), 200),
      };
      console.error('client error', report);
      await ops(env).logError(report);
      return json({ ok: true });
    }
    // The error log, for whoever has the ERRORS_TOKEN secret (if one is set).
    if (url.pathname === '/api/errors' && request.method === 'GET') {
      const token = (env as Env & { ERRORS_TOKEN?: string }).ERRORS_TOKEN;
      if (!token || request.headers.get('authorization') !== `Bearer ${token}`) return json({ error: 'Not found.' }, 404);
      return json(await ops(env).errors());
    }

    // Main Screen creates a new game.
    if (url.pathname === '/api/rooms' && request.method === 'POST') {
      if (!(await guard(env, request).hit('create', LIMITS.create.limit, LIMITS.create.windowMs))) return tooMany();
      const body = (await request.json().catch(() => null)) as { clientId?: unknown } | null;
      const clientId = body?.clientId;
      if (typeof clientId !== 'string' || !clientId || clientId.length > 100) {
        return json({ error: 'Invalid device id.' }, 400);
      }
      for (let attempt = 0; attempt < 20; attempt++) {
        const code = randomCode();
        if (await room(env, code).init(code, clientId)) return json({ code });
      }
      return json({ error: 'Could not create a game. Please try again.' }, 503);
    }

    // Look at a game before joining (to see free seats and whether there's a DM).
    const peek = url.pathname.match(ROOM_PATH);
    if (peek && request.method === 'GET') {
      const g = guard(env, request);
      if (await g.over('miss', LIMITS.miss.limit, LIMITS.miss.windowMs)) return tooMany();
      const state = await room(env, peek[1]).getState();
      if (!state) await g.hit('miss', LIMITS.miss.limit, LIMITS.miss.windowMs);
      return state
        ? json(state)
        : json({ error: `No game found with code "${peek[1].toUpperCase()}".` }, 404);
    }

    // A handout's picture.
    const image = url.pathname.match(IMAGE_PATH);
    if (image && request.method === 'GET') {
      const g = guard(env, request);
      if (await g.over('miss', LIMITS.miss.limit, LIMITS.miss.windowMs)) return tooMany();
      const data = await room(env, image[1]).image(image[2]);
      const m = data?.match(/^data:(image\/[a-z]+);base64,(.*)$/);
      if (!m) {
        await g.hit('miss', LIMITS.miss.limit, LIMITS.miss.windowMs);
        return json({ error: 'Not found.' }, 404);
      }
      const bytes = Uint8Array.from(atob(m[2]), (ch) => ch.charCodeAt(0));
      // A picture never changes (a new one gets a new id).
      return new Response(bytes, { headers: { 'content-type': m[1], 'cache-control': 'private, max-age=86400, immutable' } });
    }

    // A device connects to a game.
    const ws = url.pathname.match(WS_PATH);
    if (ws) {
      if (request.headers.get('Upgrade')?.toLowerCase() !== 'websocket') {
        return json({ error: 'Expected a WebSocket connection.' }, 426);
      }
      // Someone trying many codes is stopped before reaching any game.
      const g = guard(env, request);
      if (await g.over('miss', LIMITS.miss.limit, LIMITS.miss.windowMs)) return tooMany();
      const target = room(env, ws[1]);
      if (!(await target.exists())) await g.hit('miss', LIMITS.miss.limit, LIMITS.miss.windowMs);
      return target.fetch(request);
    }

    return json({ error: 'Not found.' }, 404);
  },

  async scheduled(_controller, env, ctx) {
    ctx.waitUntil(nightlyBackups(env));
  },
} satisfies ExportedHandler<Env>;
