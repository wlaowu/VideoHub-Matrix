const { setTimeout: delay } = require('node:timers/promises');
const { chromium } = require('../../../server/node_modules/playwright'),
  assert = require('node:assert/strict'),
  fs = require('node:fs'),
  path = require('node:path');
const out = path.join(__dirname, '../../../artifacts/ui-review/windows-browser');
fs.mkdirSync(out, { recursive: true });
(async () => {
  let buf = '';
  for await (const chunk of process.stdin) buf += chunk;
  const { web, api, account } = JSON.parse(buf);
  for (const origin of [web, api]) assert.match(origin, /^http:\/\/127\.0\.0\.1:\d+$/);
  assert.equal(account.email, 'matrix-preview@example.test');
  // The Linux listener can be ready before WSL has forwarded both test
  // ports to Windows. Only probe anonymous GETs. Never retry credentials.
  for (const url of [web + '/auth/login', api + '/']) {
    await assert.doesNotReject(async () => {
      for (let i = 0; i < 20; i++) {
        const res = await fetch(url, { signal: AbortSignal.timeout(1200) }).catch(() => null);
        if (res) {
          await res.body?.cancel();
          if (res.ok) return;
        }
        await delay(300);
      }
      throw Error('Windows loopback not ready ' + new URL(url).pathname);
    });
  }
  const result = { browsers: [], views: [], issues: [] };
  for (const [id, executablePath] of [
    ['Chrome', path.join(process.env.ProgramFiles, 'Google/Chrome/Application/chrome.exe')],
    ['Edge', path.join(process.env['ProgramFiles(x86)'], 'Microsoft/Edge/Application/msedge.exe')],
  ]) {
    const browser = await chromium.launch({
      executablePath,
      headless: true,
      args: ['--no-first-run', '--disable-component-update', '--disable-background-networking'],
    });
    try {
      result.browsers.push([id, browser.version()]);
      console.log(id, browser.version());
      const login = await browser.newPage({ locale: 'zh-CN', serviceWorkers: 'block' });
      const watch = async (p) => {
        p.on('requestfailed', (r) => {
          const failure = r.failure()?.errorText;
          if (failure !== 'net::ERR_ABORTED')
            console.log(id, 'network', new URL(r.url()).pathname, failure);
        });
        p.on('response', (r) => {
          if (r.status() >= 400)
            result.issues.push([id, 'http', r.status(), new URL(r.url()).pathname]);
        });
        p.setDefaultTimeout(12000);
        p.on('pageerror', (err) => result.issues.push([id, 'runtime', err.name]));
        p.on('console', (m) => {
          if (['warning', 'error'].includes(m.type()))
            result.issues.push([
              id,
              'console',
              m.type(),
              m.text().match(/status of \d+/)?.[0] ?? 'diagnostic',
            ]);
        });
        await p.route('**/*', (r) => {
          if ([web, api].includes(new URL(r.request().url()).origin)) return r.continue();
          result.issues.push([id, 'external request']);
          return r.abort();
        });
      };
      await watch(login);
      await login.goto(web + '/auth/login', { waitUntil: 'networkidle' });
      await login.locator('input[type=email]').fill(account.email);
      await login.locator('input[type=password]').fill(account.password);
      await login.locator('button[type=submit]').click();
      await login.waitForURL('**/overview', { waitUntil: 'networkidle' });
      const storageState = await login.context().storageState();
      await login.close();
      for (const scale of [1, 1.25, 1.5, 2]) {
        const viewport = { width: Math.round(1440 / scale), height: Math.round(900 / scale) };
        const p = await browser.newPage({
          locale: 'zh-CN',
          viewport,
          storageState,
          deviceScaleFactor: scale,
          serviceWorkers: 'block',
          reducedMotion: 'reduce',
        });
        await watch(p);
        for (const route of [
          'overview',
          'workstations',
          'creators',
          'resources',
          'collection',
          'collection/issues',
          'collection/usage',
          'collection/settings',
          'members',
          'events',
          'launches',
        ]) {
          // Do not flood the local service. Its normal rate limits remain in effect.
          await delay(1300);
          await p.goto(web + '/' + route, { waitUntil: 'networkidle' });
          await p.locator('main h1').first().waitFor();
          assert.equal(new URL(p.url()).pathname, '/' + route);
          await p
            .locator('main [aria-busy=true][role=status]')
            .first()
            .waitFor({ state: 'hidden' });
          assert.equal(await p.locator('main [role=alert]').count(), 0);
          await p.evaluate(() => document.fonts.ready.then(() => true));
          const measure = await p.evaluate(() => ({
            width: innerWidth,
            height: innerHeight,
            dpr: devicePixelRatio,
            scroll: document.documentElement.scrollWidth,
            title: document.querySelector('main h1').textContent,
            active: document.querySelector('#workspace-nav [aria-current=page]')?.ariaLabel,
            rail: getComputedStyle(document.querySelector('#workspace-nav')).backgroundColor,
            navOverflow: (() => {
              const nav = document.querySelector('#workspace-nav nav');
              return nav.scrollHeight - nav.clientHeight;
            })(),
          }));
          assert.equal(measure.rail, 'rgb(255, 255, 255)');
          assert.equal(measure.dpr, scale);
          assert.ok(measure.scroll <= measure.width);
          if (measure.width >= 880 && measure.height >= 512) assert.ok(measure.navOverflow <= 1);
          const name = id + '-' + scale * 100 + '-' + route.replace('/', '-');
          if (route === 'collection' || route === 'overview' || route === 'workstations')
            await p.screenshot({ path: path.join(out, name + '.png'), animations: 'disabled' });
          if (route === 'collection/issues') {
            const picker = p.getByLabel('原单状态');
            await picker.click();
            const popup = await picker.evaluate((el) => {
              const selected = el.selectedOptions[0],
                bounds = selected.getBoundingClientRect();
              const css = getComputedStyle(el, '::picker(select)');
              return {
                shown: el.matches(':open'),
                appearance: css.appearance,
                radius: css.borderRadius,
                selected: getComputedStyle(selected).backgroundColor,
                mark: getComputedStyle(selected, '::checkmark').borderRightWidth,
                inView:
                  bounds.left >= 0 &&
                  bounds.top >= 0 &&
                  bounds.right <= innerWidth &&
                  bounds.bottom <= innerHeight,
                visible: bounds.height,
              };
            });
            measure.popup = popup;
            assert.equal(popup.appearance, 'base-select');
            assert.equal(popup.radius, '12px');
            assert.ok(popup.shown && popup.inView && popup.visible >= 36 && popup.mark === '2px');
            await p.screenshot({
              path: path.join(out, name + '-menu.png'),
              animations: 'disabled',
            });
            await p.keyboard.press('Escape');
            assert.equal(await picker.inputValue(), 'fault');
          }
          result.views.push({ id, route, scale, ...measure });
        }
        await p.context().close();
        console.log(id, scale, result.views.length);
      }
    } finally {
      await browser.close();
      fs.writeFileSync(path.join(out, 'result.json'), JSON.stringify(result, null, 2));
    }
  }
  assert.equal(result.views.length, 88);
  assert.deepEqual(result.issues, []);
})().catch((err) => {
  console.error(
    err.name,
    err.stack
      .split('\n')
      .filter((x) => x.includes('browsers.cjs'))
      .at(-1),
  );
  process.exitCode = 1;
});
