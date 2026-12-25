import { defineConfig } from 'vite';
import tailwindcss from '@tailwindcss/vite';
import { fileURLToPath } from 'node:url';
import { fontLicenses } from '../shared/font-assets.ts';
import desktop from '../../crates/desktop-shell/tauri.conf.json' with { type: 'json' };

const uiTest = process.env.VIDEO_PUBLISHER_UI_TEST === '1';

export default defineConfig({
  root: fileURLToPath(new URL('.', import.meta.url)),
  base: './',
  // Dev WebView2 and isolated UI tests must not invalidate each other's optimized imports.
  cacheDir: fileURLToPath(
    new URL(`../../node_modules/.vite/publisher-web-${uiTest ? 'test' : 'dev'}`, import.meta.url),
  ),
  server: { host: '127.0.0.1', port: 5197, strictPort: true, watch: uiTest ? null : undefined },
  plugins: [
    tailwindcss(),
    fontLicenses(),
    {
      name: 'desktop-development-csp',
      apply: 'serve',
      configureServer(server) {
        // External dev URLs must receive CSP from Vite as well as Tauri's asset configuration.
        // Isolated UI tests use a separate loopback port, with the same image restrictions.
        const policy = desktop.app.security.devCsp.replaceAll(
          '127.0.0.1:5197',
          `127.0.0.1:${server.config.server.port}`,
        );
        server.middlewares.use((_request, response, next) => {
          response.setHeader('Content-Security-Policy', policy);
          next();
        });
      },
    },
  ],
  build: {
    // Font assets remain same-origin files under the existing CSP.
    assetsInlineLimit: (file) => (file.endsWith('.woff2') ? false : undefined),
    outDir: '../../dist',
    emptyOutDir: true,
  },
});
