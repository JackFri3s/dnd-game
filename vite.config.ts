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

/** Which build this is (the commit on Cloudflare's builds, else the build date): screens and the server compare it, to notice a new version. */
const VERSION = process.env.WORKERS_CI_COMMIT_SHA?.slice(0, 7) ?? new Date().toISOString().slice(0, 16);

/** What the app keeps on a player's device (client/app/sw.js): what these parts need. The DM's tools and the Main Screen are left out. */
const KEPT_PARTS = ['/pages/JoinScreen.tsx', '/pages/PlayerGame.tsx', '/pages/Offline.tsx', '/pages/Settings.tsx', '/components/RulesHelp.tsx', '/characters/CharacterScreen.tsx', '/rules/srd-2024.json', '/i18n/es.json'];

/** Writes /sw.js: client/app/sw.js with this build's version and the files to keep. */
function appHelper(): Plugin {
  return {
    name: 'app-helper',
    applyToEnvironment: (env) => env.name === 'client',
    generateBundle(_, bundle) {
      const chunks = Object.values(bundle).filter((f) => f.type === 'chunk');
      const files = new Set<string>();
      const add = (name: string) => {
        if (files.has(name)) return;
        files.add(name);
        const f = bundle[name];
        if (f?.type === 'chunk') f.imports.forEach(add);
      };
      const entry = chunks.find((c) => c.isEntry)!;
      add(entry.fileName);
      for (const part of KEPT_PARTS) {
        const chunk = chunks.find((c) => c.moduleIds.some((id) => id.endsWith(part)));
        if (!chunk) throw new Error(`Nothing to keep for ${part}: has it moved?`);
        add(chunk.fileName);
      }
      for (const name of Object.keys(bundle)) if (/\.(css|woff2)$/.test(name)) add(name);
      const paths = ['/', '/manifest.webmanifest', '/icon.svg', '/icon-192.png', '/icon-180.png', ...[...files].sort().map((f) => `/${f}`)];
      const source = readFileSync(join(import.meta.dirname, 'client/app/sw.js'), 'utf8')
        .replace("'__VERSION__'", JSON.stringify(VERSION))
        .replace("['__FILES__']", JSON.stringify(paths))
        .replace("'__ENTRY__'", JSON.stringify(entry.fileName));
      this.emitFile({ type: 'asset', fileName: 'sw.js', source });
    },
  };
}

// `npm run dev` runs the web app and the Cloudflare game server together.
export default defineConfig({
  plugins: [localArt(), react(), cloudflare(), appHelper()],
  server: { host: true }, // reachable from phones on the same Wi-Fi during development
  define: {
    __APP_VERSION__: JSON.stringify(VERSION),
  },
});
