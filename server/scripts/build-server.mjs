import { build } from 'esbuild';
import { cp, mkdir, rm } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
const root = fileURLToPath(new URL('../', import.meta.url));
const output = new URL('../dist/', import.meta.url);
await mkdir(output, { recursive: true });
await build({
  absWorkingDir: root,
  entryPoints: { server: 'src/main.ts', cli: 'src/cli.ts' },
  bundle: true,
  platform: 'node',
  target: 'node24',
  format: 'esm',
  outdir: fileURLToPath(output),
  outExtension: { '.js': '.mjs' },
  plugins: [
    {
      name: 'javascript-postgres-driver',
      setup(builder) {
        builder.onResolve({ filter: /^\.\/native$/ }, (args) => {
          if (args.importer.replaceAll('\\', '/').endsWith('/pg/lib/index.js'))
            return { path: 'unavailable', namespace: 'optional-native-driver' };
        });
        builder.onLoad({ filter: /.*/, namespace: 'optional-native-driver' }, () => ({
          contents:
            "throw Object.assign(new Error('JavaScript driver selected'), { code: 'MODULE_NOT_FOUND' });",
        }));
      },
    },
  ],
  define: { 'process.env.NODE_PG_FORCE_NATIVE': 'undefined' },
  banner: {
    js: "import { createRequire } from 'node:module'; const require = createRequire(import.meta.url);",
  },
});
await rm(new URL('db/migrations/', output), { recursive: true, force: true });
await cp(new URL('../src/db/migrations/', import.meta.url), new URL('db/migrations/', output), {
  recursive: true,
});
