import { readFileSync } from 'node:fs';
import type { Plugin } from 'vite';

// Both frontends distribute the unchanged licenses and provenance with their font assets.
export function fontLicenses(): Plugin {
  return {
    name: 'local-font-licenses',
    generateBundle() {
      for (const file of [
        'fira-code/OFL.txt',
        'inter/OFL.txt',
        'jetbrains-mono/OFL.txt',
        'noto-sans-sc/OFL.txt',
        'manifest.json',
      ]) {
        this.emitFile({
          type: 'asset',
          fileName: `assets/fonts/${file}`,
          source: readFileSync(new URL(`./font-kit/assets/fonts/${file}`, import.meta.url)),
        });
      }
    },
  };
}
