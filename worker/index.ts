import { CLOSE_REPLACED, CODE_LENGTH, CODE_LETTERS } from '../shared/protocol.ts';
export { GameRoom } from './room/game-room.ts';
export { Campaign, DmIndex } from './campaign.ts';
export { Guard, Ops, Backups } from './ops.ts';
export { Account } from './accounts.ts';
import type { ErrorReport } from './ops.ts';
import { accountId, normalEmail, signInAllowed } from './accounts.ts';
import { appHelper } from './app.ts';
import { sendSignInEmail, signInEmail } from './email.ts';
import { deviceIndex, idOfKey, opened, shownIn, whoIs } from './devices.ts';
import { ART_FILE, artBucket, artFile, isTicket } from './art.ts';
import { SOUND_PATH, soundFile } from './sound.ts';

// The Worker is the front door: it serves the game API and sends each
// game's connections to that game's own GameRoom (a Durable Object).
// Everything else (the web app's files) is served by Cloudflare directly.

const CODE = `[A-Za-z]{${CODE_LENGTH}}`;
const ROOM_PATH = new RegExp(`^/api/rooms/(${CODE})$`);
const CARRY_PATH = new RegExp(`^/api/rooms/(${CODE})/carry$`);
const WS_PATH = new RegExp(`^/ws/(${CODE})$`);
const IMAGE_PATH = new RegExp(`^/api/rooms/(${CODE})/images/([0-9a-f-]{36})$`);
const ART_PATH = /^\/api\/art\/([^/]+)$/;
const CODE_ONLY = new RegExp(`^${CODE}$`);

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
  login: { limit: 10, windowMs: 60 * 60 * 1000 }, // sign-in emails per hour
  digits: { limit: 30, windowMs: 60 * 60 * 1000 }, // sign-in codes typed in per hour
  carry: { limit: 10, windowMs: 10 * 60 * 1000 }, // wrong codes for carrying over per 10 minutes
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
    try {
      return await serve(request, env);
    } catch (err) {
      // E.g. in the middle of a deploy: the games may run on the version before this one for a
      // moment. Not "no such game": a screen that is connecting tries again by itself.
      console.error(err);
      return json({ error: 'The game is being updated. Please try again in a moment.' }, 503);
    }
  },

  async scheduled(_controller, env, ctx) {
    ctx.waitUntil(nightlyBackups(env));
  },
} satisfies ExportedHandler<Env>;

async function serve(request: Request, env: Env): Promise<Response> {
  const url = new URL(request.url);
  // The browser tests make many games from one address: on a local test server the
  // limit on new games is much higher (never on the real site).
  const testServer = (env as Env & { EMAIL_TEST_MODE?: string }).EMAIL_TEST_MODE === 'on' && /^(localhost|127\.0\.0\.1)$/.test(url.hostname);
  const createCap = LIMITS.create.limit * (testServer ? 100 : 1);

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

  // Accounts: sign in with a link sent by email (see worker/accounts.ts).
  if (url.pathname.startsWith('/api/auth/') && request.method === 'POST') {
    const body = (await request.json().catch(() => null)) as Record<string, unknown> | null;
    const account = (id: string) => env.ACCOUNT.get(env.ACCOUNT.idFromName(id));
    // A session is "<account id>.<secret>".
    const session = typeof body?.session === 'string' && /^[0-9a-f]{64}\.[\w-]{20,64}$/.test(body.session) ? body.session.split('.') : null;
    const device = async () => (await whoIs(env, body))?.deviceId;
    const allowed = signInAllowed(env);
    const on = testServer || allowed.length > 0;
    const notYet = () => json({ error: 'We can\'t send email to this address yet: that still has to be set up for this site. Campaign keys work without signing in.' }, 403);
    switch (url.pathname) {
      case '/api/auth/ready':
        return json({ on });
      case '/api/auth/start': {
        if (!on) return notYet();
        const email = normalEmail(body?.email);
        if (!email) return json({ error: 'That doesn\'t look like an email address.' }, 400);
        if (!(await guard(env, request).hit('login', LIMITS.login.limit, LIMITS.login.windowMs))) return tooMany();
        if (allowed.length && !allowed.includes(email)) return notYet();
        // (nothing here says whether there is an account)
        const id = await accountId(email);
        const login = await account(id).startLogin(email, (await device()) ?? null);
        if (!login) return json({ error: 'Several emails went to this address already. Use the newest one, or try again in an hour.' }, 429);
        const link = `${url.origin}/signin#${id}.${login.token}`;
        // Testing on this computer (.dev.vars): what the email says comes back instead of being sent.
        if (testServer) return json({ ok: true, link, digits: login.digits });
        const sent = await sendSignInEmail(env, email, signInEmail(login.digits, link, body?.lang === 'es' ? 'es' : 'en'));
        if (sent === 'not-yet') return notYet();
        if (sent === 'later') return json({ error: 'The email could not be sent right now. Please try again later.' }, 502);
        return json({ ok: true });
      }
      case '/api/auth/finish': {
        // The code from the email, typed in on the device that asked for it.
        if (typeof body?.digits === 'string') {
          const email = normalEmail(body.email);
          const digits = body.digits.replace(/\D/g, '');
          const id = await device();
          if (!(await guard(env, request).hit('digits', LIMITS.digits.limit, LIMITS.digits.windowMs))) return tooMany();
          const who = email && (await accountId(email));
          const done = who && id && digits.length === 8 ? await account(who).finishWithDigits(id, digits) : 'wrong';
          if (done === 'wrong') return json({ error: 'That code isn\'t right. Look in the newest email and try again.' }, 400);
          if (done === 'gone') return json({ error: 'This code has expired or was tried too often. Ask for a new email.' }, 400);
          await deviceIndex(env, id!).link(who!);
          return json({ session: `${who}.${done.session}`, email: done.email });
        }
        const code = typeof body?.code === 'string' ? body.code.match(/^([0-9a-f]{64})\.([\w-]{20,64})$/) : null;
        const done = code && (await account(code[1]).finishLogin(code[2]));
        if (!done) return json({ error: 'This sign-in link has expired or was already used. Ask for a new one.' }, 400);
        const id = await device();
        if (id) await deviceIndex(env, id).link(code![1]);
        return json({ session: `${code![1]}.${done.session}`, email: done.email });
      }
      case '/api/auth/me': {
        const email = session && (await account(session[0]).check(session[1]));
        if (email) return json({ email });
        // Signed out elsewhere, or expired: the account's campaigns leave this device too.
        const id = await device();
        if (id) await deviceIndex(env, id).unlink();
        return json({ error: 'Signed out.' }, 401);
      }
      case '/api/auth/delete': {
        if (!session || !(await account(session[0]).check(session[1]))) return json({ error: 'Signed out.' }, 401);
        const id = await device();
        // (without knowing the device, its campaigns could not be kept on it)
        if (!id) return json({ error: 'Invalid device id.' }, 400);
        await deviceIndex(env, id).keepAll(session[0]);
        await account(session[0]).delete();
        return json({ ok: true });
      }
      case '/api/auth/signout': {
        if (session && (await account(session[0]).check(session[1]))) await account(session[0]).signOut(session[1]);
        // (a device may always sign itself out, also when its session is gone)
        const id = await device();
        if (id) await deviceIndex(env, id).unlink();
        return json({ ok: true });
      }
    }
  }

  // Main Screen creates a new game.
  if (url.pathname === '/api/rooms' && request.method === 'POST') {
    if (!(await guard(env, request).hit('create', createCap, LIMITS.create.windowMs))) return tooMany();
    const table = await whoIs(env, (await request.json().catch(() => null)) as Record<string, unknown> | null);
    if (!table) return json({ error: 'Invalid device id.' }, 400);
    for (let attempt = 0; attempt < 20; attempt++) {
      const code = randomCode();
      if (await room(env, code).start(code, table)) return json({ code });
    }
    return json({ error: 'Could not create a game. Please try again.' }, 503);
  }

  // Look at a game before joining (to see free seats and whether there's a DM).
  const peek = url.pathname.match(ROOM_PATH);
  if (peek && request.method === 'GET') {
    const g = guard(env, request);
    if (await g.over('miss', LIMITS.miss.limit, LIMITS.miss.windowMs)) return tooMany();
    const state = await room(env, peek[1]).peek();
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

  // The art from the packs (worker/art.ts): only with a pass from a game this device is in.
  // The game's code and the pass come in headers, so one file has one address (and stays cached).
  const art = url.pathname.match(ART_PATH);
  if (art && request.method === 'GET') {
    const bucket = artBucket(env);
    if (!bucket || !ART_FILE.test(art[1])) return json({ error: 'Not found.' }, 404);
    const code = request.headers.get('x-game') ?? '';
    const ticket = request.headers.get('x-art-ticket');
    const g = guard(env, request);
    if (await g.over('miss', LIMITS.miss.limit, LIMITS.miss.windowMs)) return tooMany();
    if (!CODE_ONLY.test(code) || !isTicket(ticket) || !(await room(env, code).artAllowed(ticket))) {
      await g.hit('miss', LIMITS.miss.limit, LIMITS.miss.windowMs);
      return json({ error: 'Not allowed.' }, 403);
    }
    return artFile(bucket, art[1]);
  }

  // A recording for the Main Screen (worker/sound.ts).
  const recording = url.pathname.match(SOUND_PATH);
  if (recording && request.method === 'GET') return soundFile(env, recording[1]);

  // A player carries over to the installed app or a new phone, with the code from their own device (worker/room/carry.ts).
  const carry = url.pathname.match(CARRY_PATH);
  if (carry && request.method === 'POST') {
    const g = guard(env, request);
    if (await g.over('carry', LIMITS.carry.limit - 1, LIMITS.carry.windowMs)) return tooMany();
    const body = (await request.json().catch(() => null)) as { code?: unknown; key?: unknown } | null;
    const ownId = await idOfKey(body?.key);
    const who = ownId && typeof body?.code === 'string' && body.code.length <= 20 ? await room(env, carry[1]).carry(body.code.toUpperCase(), ownId) : null;
    if (who) return json(who);
    await g.hit('carry', LIMITS.carry.limit, LIMITS.carry.windowMs);
    return json({ error: 'That code doesn\'t work (any more). Ask for a new one on the device you play on.' }, 404);
  }

  // The installed app's helper (worker/app.ts).
  if (url.pathname === '/sw.js') return appHelper(request, env);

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
    // (also proves that the game runs this version: one from before it can't answer, see above)
    if (!(await target.ready())) await g.hit('miss', LIMITS.miss.limit, LIMITS.miss.windowMs);
    const device = await whoIs(env, shownIn(request));
    if (!device) {
      // (an old page left open next to a newer one: that one goes on)
      const { 0: client, 1: server } = new WebSocketPair();
      server.accept();
      server.close(CLOSE_REPLACED, 'Opened on another tab or device.');
      return opened(request, client);
    }
    // The game gets who it is, not how they showed it.
    const headers = new Headers(request.headers);
    headers.set('x-device', JSON.stringify(device));
    return target.fetch(new Request(`${url.origin}/enter`, { headers }));
  }

  return json({ error: 'Not found.' }, 404);
}
