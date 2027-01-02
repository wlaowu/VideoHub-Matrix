import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { createServer } from 'vite';
import { after } from 'node:test';
import { profileSuite } from './matrix-station-profile.cases.mjs';
import { profileR1 } from './matrix-profile-r1.cases.mjs';
import { upgradeSuite } from './matrix-station-upgrade.cases.mjs';
import { historySuite } from './matrix-station-history.cases.mjs';
import { viewSuite } from './matrix-station-view.cases.mjs';
const require = createRequire(import.meta.url);
const load = (moduleName) =>
  require('../apps/backend/dist/libraries/nestjs-libraries/src/matrix/' + moduleName);
const domain = {
  ...load('devices'),
  ...load('collection/discovery'),
  ...load('collection/orders'),
  ...load('collection/dispatch'),
  ...load('collection/receipts'),
  ...load('collection/paired-retry'),
  ...load('recovery'),
  ...load('collection/history'),
  ...load('collection/creator-view'),
};
const vite = await createServer({
  root: fileURLToPath(new URL('../', import.meta.url)),
  configFile: false,
  envDir: false,
  server: { middlewareMode: true, watch: null, hmr: false, ws: false },
  optimizeDeps: { noDiscovery: true },
  oxc: { jsx: { runtime: 'automatic' } },
  resolve: { tsconfigPaths: true },
});
after(async () => {
  await vite.close();
});
const { EventLog } = await vite.ssrLoadModule(
  '/apps/frontend/src/components/matrix/station-overview.tsx',
);
profileSuite(domain);
profileR1(domain);
upgradeSuite(domain);
historySuite(domain);
viewSuite(domain, (data) =>
  renderToStaticMarkup(createElement(EventLog, { data }))
    .replace(/<[^>]*>/g, ' ')
    .replace(/\s+/g, ' ')
    .trim(),
);
