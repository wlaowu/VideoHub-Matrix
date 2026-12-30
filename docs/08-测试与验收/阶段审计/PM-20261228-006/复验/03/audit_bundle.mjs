// 不输出文件。检查两种构建环境的真实 JS 模块图，不把开发服务器访问当作正式发行能力。
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { mkdirSync } from 'node:fs';
const here = fileURLToPath(new URL('.', import.meta.url));
const desktop = resolve(here, 'sandbox/desktop');
const tmp = resolve(here, 'tmp');
mkdirSync(tmp, { recursive:true });
for (const name of ['TMPDIR','HOME','XDG_CONFIG_HOME','XDG_CACHE_HOME']) process.env[name] = tmp;
process.chdir(desktop);
const local = createRequire(resolve(desktop, 'package.json'));
const { build } = await import(pathToFileURL(local.resolve('vite')).href);
for (const env of ['production', 'development']) {
  process.env.NODE_ENV = env;
  const bundle = await build({
    configFile:resolve(desktop, 'apps/web/vite.config.ts'),
    logLevel:'error', build:{write:false}
  });
  const chunks = [bundle].flat().flatMap(x=>x.output).filter(x=>x.type==='chunk');
  assert(chunks.some(x=>x.isEntry));
  const modules = chunks.flatMap(x=>Object.keys(x.modules));
  assert(modules.some(x=>x.endsWith('/src/App.tsx')));
  const labModules = modules.filter(x=>x.includes('/features/workstation/') || x.includes('/features/recovery/'));
  const markers = ['#workstation','#recovery','/__recovery/','matrix-recovery-v1','workstation-lab.pending-start']
    .filter(marker=>chunks.some(x=>x.code.includes(marker)));
  assert.equal(labModules.length,0);
  assert.equal(markers.length,0);
  console.log(JSON.stringify({case:'vite_bundle',env,chunks:chunks.length,modules:modules.length,labModules:labModules.length,markers:markers.length}));
}
