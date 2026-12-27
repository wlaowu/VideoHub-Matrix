// Each preview compiles against its own React, UI entry, theme and Tailwind pipeline.
import { mkdirSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { fontLicenses } from '../../desktop/apps/shared/font-assets.ts';

const root = fileURLToPath(new URL('../../', import.meta.url));
const output = join(root, 'artifacts/ui-gallery');
for (const target of ['desktop', 'web']) {
  const desktop = target === 'desktop';
  const project = join(root, desktop ? 'desktop' : 'server');
  const app = join(project, desktop ? 'apps/web' : 'apps/frontend');
  const require = createRequire(join(project, 'package.json'));
  const { build } = require('vite');
  const preview = await build({
    configFile: false,
    envDir: false,
    publicDir: false,
    root: app,
    base: './',
    plugins: desktop ? [require('@tailwindcss/vite').default(), fontLicenses()] : [],
    resolve: {
      alias: {
        react: join(project, 'node_modules/react'),
        'react-dom': join(project, 'node_modules/react-dom'),
      },
      tsconfigPaths: !desktop,
    },
    oxc: { jsx: { runtime: 'automatic' } },
    define: {
      'import.meta.url': 'document.baseURI',
      'process.env.NODE_ENV': JSON.stringify('production'),
    },
    css: {
      postcss: {
        plugins: desktop
          ? []
          : [
              require('tailwindcss')({
                ...require('./apps/frontend/tailwind.config.cjs'),
                content: [
                  'apps/frontend/src/components/matrix/ui/**/*.{ts,tsx}',
                  'libraries/react-shared-libraries/src/form/*.{ts,tsx}',
                ].map((path) => join(project, path).replaceAll('\\', '/')),
              }),
            ],
      },
    },
    build: {
      write: false,
      modulePreload: false,
      assetsInlineLimit: 0,
      cssCodeSplit: false,
      rolldownOptions: {
        input: join(root, 'scripts/ui/gallery', target + '.jsx'),
        onwarn(warning, warn) {
          if (warning.code === 'MODULE_LEVEL_DIRECTIVE') return;
          // A single classic bundle never uses Vite's dynamic module preload helper.
          if (
            warning.code === 'EMPTY_IMPORT_META' &&
            warning.id?.endsWith('vite/preload-helper.js')
          )
            return;
          warn(warning);
        },
        output: { format: 'iife', codeSplitting: false, entryFileNames: target + '.js' },
      },
    },
  });
  const files = preview.output;
  for (const file of files) {
    const path = join(output, file.fileName);
    mkdirSync(dirname(path), { recursive: true });
    writeFileSync(path, file.type === 'asset' ? file.source : file.code);
  }
  const css = files.find((file) => file.fileName.endsWith('.css')).fileName;
  // Classic scripts and relative links allow direct offline inspection via file://.
  const html = desktop ? 'index.html' : 'web.html';
  writeFileSync(
    join(output, html),
    `<!doctype html>
<html lang="zh-CN" data-theme="light"><head>
<meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">
<title>${desktop ? '桌面端' : '管理台'}组件展示中心 · VideoHub Matrix</title>
<link rel="icon" href="data:,"><link rel="stylesheet" href="./${css}">
<script defer src="./${target}.js"></script></head>
<body class="light${desktop ? '' : ' matrix-fonts'}"><main id="gallery"></main></body></html>`,
  );
  console.log('预览入口 ' + join(output, html));
}
