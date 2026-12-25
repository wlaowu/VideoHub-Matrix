import { readFileSync } from 'node:fs';
import { defineConfig } from 'vite';
import { fileURLToPath } from 'node:url';
import tailwindcss from '@tailwindcss/vite';

export default defineConfig({
  root: fileURLToPath(new URL('.', import.meta.url)),
  base: '/',
  plugins: [
    tailwindcss(),
    {
      name: 'platform-font-licenses',
      generateBundle() {
        const dir = new URL('../../packages/ui/src/assets/fonts/', import.meta.url);
        for (const path of [
          'manifest.json',
          'fira-code/OFL.txt',
          'inter/OFL.txt',
          'jetbrains-mono/OFL.txt',
          'noto-sans-sc/OFL.txt',
        ]) {
          this.emitFile({
            type: 'asset',
            fileName: 'assets/fonts/' + path,
            source: readFileSync(new URL(path, dir)),
          });
        }
      },
    },
  ],
  resolve: { dedupe: ['react', 'react-dom'] },
  build: { outDir: '../../dist/admin', emptyOutDir: true, assetsInlineLimit: 0 },
});
