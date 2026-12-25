import { defineConfig } from 'vite';
import tailwindcss from '@tailwindcss/vite';
import { fileURLToPath } from 'node:url';
import { fontLicenses } from '../shared/font-assets.ts';
export default defineConfig({
  root: fileURLToPath(new URL('.', import.meta.url)),
  base: './',
  cacheDir: fileURLToPath(new URL('../../node_modules/.vite/publisher-local-ai', import.meta.url)),
  server: { host: '127.0.0.1', port: 5198, strictPort: true },
  plugins: [tailwindcss(), fontLicenses()],
  build: {
    // The native HTTP server serves fonts as files, but has no SVG endpoint.
    assetsInlineLimit(file) {
      if (file.endsWith('.woff2')) return false;
      if (file.endsWith('.svg')) return true;
      return undefined;
    },
    outDir: '../../dist-local-ai',
    emptyOutDir: true,
    rolldownOptions: {
      output: {
        assetFileNames: (asset) =>
          asset.names.some((name) => name.endsWith('.css'))
            ? 'style.css'
            : 'assets/[name]-[hash][extname]',
      },
    },
  },
});
