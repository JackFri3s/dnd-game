// The art from the Forgotten Adventures packs (see docs/ART.md). Its files are only in private
// storage (an R2 bucket bound as ART), never in the repository or the public web app, and are
// only handed to devices in a game: a device asks its game for a pass over the WebSocket
// ('art:ticket'), then downloads the files from /api/art/<file> with that pass.
//
// Without the ART binding the art is simply off: no passes are given and the map keeps its
// drawn shapes. Don't add the binding to wrangler.jsonc before the bucket exists.

/** The art bucket, if this server has one. */
export function artBucket(env: Env): R2Bucket | null {
  return (env as Env & { ART?: R2Bucket }).ART ?? null;
}

/** How long a pass works (a long game night, with room to spare). */
export const ART_TICKET_MS = 16 * 60 * 60 * 1000;

/** Atlases and the index: plain file names only (they become storage keys). */
export const ART_FILE = /^(index(-\d{1,3})?\.json|[\w-]{1,80}(\.(sd|hi|lo))?\.webp)$/;

/** A new random pass: 24 bytes, URL-safe. */
export function newTicket(): string {
  const bytes = crypto.getRandomValues(new Uint8Array(24));
  return btoa(String.fromCharCode(...bytes)).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

export const isTicket = (v: unknown): v is string => typeof v === 'string' && /^[\w-]{32}$/.test(v);

/** The response for one art file (already checked: the pass is good and the name is plain). */
export async function artFile(bucket: R2Bucket, file: string): Promise<Response> {
  const object = await bucket.get(file);
  if (!object) return Response.json({ error: 'Not found.' }, { status: 404, headers: { 'cache-control': 'no-store' } });
  const index = file.endsWith('.json');
  return new Response(object.body, {
    headers: {
      'content-type': index ? 'application/json' : 'image/webp',
      // Atlases are named by their content, so a device keeps them; the index changes with each build.
      // Private: no shared cache may keep a copy.
      'cache-control': index ? 'private, no-cache' : 'private, max-age=31536000, immutable',
    },
  });
}
