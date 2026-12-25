// Who is asking: device ids stay private. A browser keeps a secret key of its own and sends it only
// to the server, which makes the id the others see out of it (one way). Everything past this file,
// and everything stored or sent, knows people by that id only.
//
// What a device sends (never in the address of a request, which ends up in logs):
//   key         its secret
//   old         the id it had before keys existed (dnd.clientId): becomes the same person, once
//   clientId    a page from before keys existed that is still open (this one does come in the address)
//
// `DmIndex` (campaign.ts) keeps for each device whose place it has: its own, that of the id it had
// before keys, or that of the player it carried over from (room/carry.ts).

/** Who a device is in a game. */
export interface Device {
  /** The id everyone may see: the person. */
  memberId: string;
  /** The device itself, for what isn't the person's: its list of campaigns. Never sent to anyone. */
  deviceId: string;
  /** It carried over from another device: a player there is a player here, nothing more. */
  carried?: boolean;
  /** A page from before keys existed knows itself by this: see say() in room/game.ts. */
  oldId?: string;
}

const PUBLIC_ID = /^m-[0-9a-f]{32}$/;
const KEY = /^[\w-]{20,100}$/;

async function made(kind: 'key' | 'old', secret: string): Promise<string> {
  const bytes = new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(`${kind}:${secret}`)));
  return `m-${Array.from(bytes.slice(0, 16), (b) => b.toString(16).padStart(2, '0')).join('')}`;
}

/** The id that goes with a key, or null when it isn't one. */
export const idOfKey = async (key: unknown) => (typeof key === 'string' && KEY.test(key) ? made('key', key) : null);
/** The id someone from before keys existed goes by now. */
export const idOfOld = (old: string) => made('old', old);
export const isPublicId = (v: unknown): v is string => typeof v === 'string' && PUBLIC_ID.test(v);

// (not the name it had before keys: an id everyone can see must never lead to that one)
export const deviceIndex = (env: Env, id: string) => env.DM_INDEX.get(env.DM_INDEX.idFromName(`device:${id}`));

/** Checks what a device sent and says who it is. Null: nothing usable, or an old page whose id has a key by now. */
export async function whoIs(env: Env, sent: Record<string, unknown> | null): Promise<Device | null> {
  const old = (v: unknown): v is string => typeof v === 'string' && v.length > 0 && v.length <= 100;
  const own = await idOfKey(sent?.key);
  if (!own) {
    if (!old(sent?.clientId)) return null;
    const id = await idOfOld(sent.clientId);
    return (await deviceIndex(env, id).claim(sent.clientId, null)) ? { memberId: id, deviceId: id, oldId: sent.clientId } : null;
  }
  const device = deviceIndex(env, own);
  const person = await device.person();
  if (person) {
    const as = await deviceIndex(env, person).knows(own);
    // (carried over once, and dropped since: someone of its own)
    return as ? { memberId: person, deviceId: own, ...(as === 'carried' ? { carried: true } : {}) } : { memberId: own, deviceId: own };
  }
  if (old(sent?.old)) {
    const id = await idOfOld(sent.old);
    const had = await deviceIndex(env, id).claim(sent.old, own);
    // (said once more when this answer gets lost: nothing happens twice)
    if (had) {
      await device.become(id, had);
      return { memberId: id, deviceId: own };
    }
  }
  return { memberId: own, deviceId: own };
}

/** What a page opens its connection with: `dnd`, and its credentials as `key.…` and `old.…` (a WebSocket can't send other headers). */
export function shownIn(request: Request): Record<string, string> {
  const offered = (request.headers.get('sec-websocket-protocol') ?? '').split(',').map((p) => p.trim());
  const shown: Record<string, string> = {};
  for (const p of offered) for (const k of ['key', 'old']) if (p.startsWith(`${k}.`)) shown[k] = p.slice(k.length + 1);
  const clientId = new URL(request.url).searchParams.get('clientId');
  return shown.key || !clientId ? shown : { clientId };
}

/** The answer that opens a connection. (The browser insists on one of the names it offered; an older page offers none.) */
export function opened(request: Request, webSocket: WebSocket): Response {
  const named = request.headers.has('sec-websocket-protocol');
  return new Response(null, { status: 101, webSocket, headers: named ? { 'sec-websocket-protocol': 'dnd' } : {} });
}
