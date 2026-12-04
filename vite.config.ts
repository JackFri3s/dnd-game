import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import { cloudflare } from '@cloudflare/vite-plugin';

// `npm run dev` runs the web app and the Cloudflare game server together.
export default defineConfig({
  plugins: [react(), cloudflare()],
  server: { host: true }, // reachable from phones on the same Wi-Fi during development
  define: {
    // Which build a screen runs (the commit on Cloudflare's builds, else the build date).
    __APP_VERSION__: JSON.stringify(process.env.WORKERS_CI_COMMIT_SHA?.slice(0, 7) ?? new Date().toISOString().slice(0, 16)),
  },
});
