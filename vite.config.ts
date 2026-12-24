import { existsSync, readFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { defineConfig, type Plugin, type PreviewServer, type ViteDevServer } from 'vite';
import react from '@vitejs/plugin-react';
import { cloudflare } from '@cloudflare/vite-plugin';

/**
 * Trying the art and the sounds on this computer (docs/ART.md, docs/SOUND.md): while `npm run dev` or `vite preview` runs, the
 * files in art-build/art/ and art-build/sounds/ are served at /api/art/ and /api/sound/ (where the real server serves them from
 * private storage), to this computer and the local network only. A screen asks for the art after
 * opening the game with `?art=local`. Only a dev/preview server hook: never part of the build.
 */
function localArt(): Plugin {
  const dir = resolve(import.meta.dirname, 'art-build');
  const local = (ip = '') => /^(::1|127\.|::ffff:127\.|10\.|::ffff:10\.|192\.168\.|::ffff:192\.168\.|172\.(1[6-9]|2\d|3[01])\.|::ffff:172\.(1[6-9]|2\d|3[01])\.|fe80:)/.test(ip);
  const serve = (server: ViteDevServer | PreviewServer) => {
    server.middlewares.use((req, res, next) => {
      const m = req.url?.match(/^\/api\/(?:(art)\/([\w-]+(?:\.(?:sd|hi|lo))?\.webp|index(?:-\d{1,3})?\.json)|(sound)\/(snd-[\w-]+\.mp3))(?:\?.*)?$/);
      const file = m && join(dir, m[1] ? 'art' : 'sounds', m[2] ?? m[4]);
      if (!file || !local(req.socket.remoteAddress) || !existsSync(file)) return next();
      res.setHeader('content-type', file.endsWith('.json') ? 'application/json' : file.endsWith('.mp3') ? 'audio/mpeg' : 'image/webp');
      res.setHeader('cache-control', 'no-store');
      res.end(readFileSync(file));
    });
  };
  return { name: 'local-art', configureServer: serve, configurePreviewServer: serve };
}

// `npm run dev` runs the web app and the Cloudflare game server together.
export default defineConfig({
  plugins: [localArt(), react(), cloudflare()],
  server: { host: true }, // reachable from phones on the same Wi-Fi during development
  define: {
    // Which build a screen runs (the commit on Cloudflare's builds, else the build date).
    __APP_VERSION__: JSON.stringify(process.env.WORKERS_CI_COMMIT_SHA?.slice(0, 7) ?? new Date().toISOString().slice(0, 16)),
  },
});
