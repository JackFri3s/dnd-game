// Who is asking: device ids stay private. A browser keeps a secret key of its own and sends it only
// to the server, which makes the id the others see out of it (one way). Everything past this file,
// and everything stored or sent, knows people by that id only.
//
// What a device sends:
//   key         its secret
//   id          the id the server gave it, when that isn't simply made from its key (below)
//   old         the id it had before keys existed (dnd.clientId): becomes the same person, once
//   clientId    a page from before keys existed that is still open
//
// `DmIndex` (campaign.ts) keeps, for an id, which other keys belong to it: the one that took over an
// old id, and those of the devices a player carried over to (room/carry.ts).

export interface Device {
  /** The id everyone may see. */
  id: string;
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
    return (await deviceIndex(env, id).enter(sent.clientId, null)) ? { id, oldId: sent.clientId } : null;
  }
  // (a wrong claim is no error: they are simply someone new)
  if (isPublicId(sent?.id)) return { id: sent.id === own || (await deviceIndex(env, sent.id).knows(own)) ? sent.id : own };
  if (old(sent?.old)) {
    const id = await idOfOld(sent.old);
    if (await deviceIndex(env, id).enter(sent.old, own)) return { id };
  }
  return { id: own };
}
