import { defineConfig } from 'vite';
import tailwindcss from '@tailwindcss/vite';
import { fileURLToPath } from 'node:url';
import { fontLicenses } from '../shared/font-assets.ts';
import desktop from '../../crates/desktop-shell/tauri.conf.json' with { type: 'json' };

const devUrl = new URL(desktop.build.devUrl);

export default defineConfig(({ command, isPreview }) => ({
  root: fileURLToPath(new URL('.', import.meta.url)),
  base: './',
  // Only the UI regression harness opts into its fixture. A build never
  // includes it, even if a test runner passes the same define to build().
  define: {
    __WORKSTATION_DEV_SERVER__: false,
    __WEB_SERVE__: command === 'serve' && !isPreview,
  },
  server: { host: devUrl.hostname, port: Number(devUrl.port), strictPort: true },
  plugins: [
    tailwindcss(),
    fontLicenses(),
    {
      name: 'desktop-development-csp',
      apply: 'serve',
      configureServer(server) {
        // External dev URLs must receive CSP from Vite as well as Tauri's asset configuration.
        const policy = desktop.app.security.devCsp.replaceAll(
          devUrl.host,
          `${devUrl.hostname}:${server.config.server.port}`,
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
}));
