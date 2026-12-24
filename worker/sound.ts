// The recordings the Main Screen plays (docs/SOUND.md): free to share, so unlike the map art they
// need no pass. They are in the same storage; one is named by its content and never changes.

import { artBucket } from './art.ts';

export const SOUND_PATH = /^\/api\/sound\/(snd-[a-z0-9-]{1,60}\.mp3)$/;

export async function soundFile(env: Env, file: string): Promise<Response> {
  const object = await artBucket(env)?.get(file);
  if (!object) return Response.json({ error: 'Not found.' }, { status: 404, headers: { 'cache-control': 'no-store' } });
  return new Response(object.body, { headers: { 'content-type': 'audio/mpeg', 'cache-control': 'public, max-age=31536000, immutable' } });
}
