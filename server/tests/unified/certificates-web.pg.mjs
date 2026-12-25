import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { mkdir, mkdtemp, readFile, readdir, rename, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { expect } from '@playwright/test';
import { openFrontend, login } from './web-support.mjs';

const endpoint = '/admin-api/certificates';
const adminPath = '/admin/certificates';

async function setup(t) {
  const path = await mkdtemp(join(tmpdir(), 'youtube-certificate-web-'));
  t.after(() => rm(path, { force: true, recursive: true }));
  const config = {
    statusDirectory: join(path, 'status'),
    queueDirectory: join(path, 'queue'),
  };
  await mkdir(join(config.statusDirectory, 'jobs'), { recursive: true });
  await mkdir(config.queueDirectory);
  const { page, origin, pool } = await openFrontend(t, { certificates: config });
  const status = {
    version: 1,
    checkedAt: new Date().toISOString(),
    domain: '127.0.0.1',
    managed: {
      issuer: 'Synthetic CA',
      serial: '01',
      fingerprint: 'a'.repeat(64),
      hostnameMatches: true,
      validFrom: new Date(Date.now() - 1000).toISOString(),
      validUntil: new Date(Date.now() + 42 * 86400_000).toISOString(),
    },
    servedFingerprint: 'a'.repeat(64),
    error: null,
    autoRenewEnabled: true,
    nextAutoRenewAt: new Date(Date.now() + 3600_000).toISOString(),
    thresholds: { warningDays: 30, criticalDays: 7 },
    automatic: [],
  };
  const save = () => writeFile(join(config.statusDirectory, 'status.json'), JSON.stringify(status));
  await save();
  return { config, page, origin, pool, status, save };
}

test('certificate page explains an unconfigured local host without exposing actions', async (t) => {
  const { page } = await openFrontend(t);
  await login(page, adminPath);
  await expect(page.getByRole('heading', { name: '证书管理未配置' })).toBeVisible();
  await expect(page.getByRole('button', { name: '检查并续期' })).toHaveCount(0);
});

test('super admin can queue a fixed test action, recover an original receipt and validate settings', async (t) => {
  const { page, origin, config, pool } = await setup(t);
  assert.equal((await page.request.get(origin + endpoint + '/status')).status(), 401);
  await login(page, adminPath);
  await expect(page.getByText('与托管证书一致', { exact: true })).toBeVisible();
  assert.equal((await page.request.get(origin + endpoint + '/status?q=1')).status(), 400);
  const action = { operation: 'test', reason: '合成联调', requestId: randomUUID() };
  assert.equal(
    (
      await page.request.post(origin + endpoint + '/commands', {
        headers: { Origin: origin },
        data: action,
      })
    ).status(),
    403,
  );
  await page.getByRole('button', { name: '测试续期' }).click();
  await page.getByLabel('操作原因', { exact: true }).fill('合成联调');
  const response = page.waitForResponse(
    (result) =>
      result.url() === origin + endpoint + '/commands' && result.request().method() === 'POST',
  );
  await page.getByRole('button', { name: '确认提交' }).click();
  const submitted = await response;
  assert.equal(submitted.status(), 202);
  const receipt = await submitted.json();
  assert.equal(receipt.state, 'queued');
  const file = join(config.queueDirectory, receipt.id + '.json');
  const queued = JSON.parse(await readFile(file, 'utf8'));
  assert.deepEqual(Object.keys(queued).sort(), ['operation', 'reason', 'requestId', 'requestedAt']);
  assert.equal(queued.operation, 'test');

  const csrf = (await (await page.request.get(origin + '/admin-api/auth/session')).json()).csrf;
  const send = (data) =>
    page.request.post(origin + endpoint + '/commands', {
      headers: { Origin: origin, 'X-CSRF-Token': csrf },
      data,
    });
  assert.equal((await send({ ...action, domain: 'other.example.test' })).status(), 400);
  assert.equal(
    (await send({ ...action, operation: 'settings', warningDays: 7, criticalDays: 14 })).status(),
    400,
  );
  assert.equal(
    (await send({ ...action, requestId: receipt.id, reason: '不同原因' })).status(),
    409,
  );
  assert.equal((await send(action)).status(), 429);
  await writeFile(
    join(config.statusDirectory, 'jobs', receipt.id + '.json'),
    JSON.stringify({
      id: receipt.id,
      operation: 'test',
      requestedAt: queued.requestedAt,
      startedAt: queued.requestedAt,
      finishedAt: queued.requestedAt,
      state: 'succeeded',
      error: null,
    }),
  );
  await rm(file);
  const repeated = await send({ ...action, requestId: receipt.id });
  assert.equal(repeated.status(), 202);
  assert.equal((await repeated.json()).state, 'succeeded');
  const detail = await page.request.get(origin + endpoint + '/commands/' + receipt.id);
  assert.equal((await detail.json()).state, 'succeeded');
  assert.deepEqual(await readdir(config.queueDirectory), []);
  assert.equal(
    (await pool.query('select count(*)::int as n from certificate_operations')).rows[0].n,
    1,
  );
  await page.getByRole('button', { name: '刷新状态' }).click();
  await page.getByRole('tab', { name: '执行记录' }).click();
  await expect(page.getByRole('row', { name: /测试续期.*已完成/ })).toBeVisible();

  // Simulate a delivery error after the durable intent, then retry the same request.
  await pool.query("update certificate_operations set requested_at = now() - interval '2 minutes'");
  await rename(config.queueDirectory, config.queueDirectory + '.away');
  const delayed = await send(action);
  assert.equal(delayed.status(), 503);
  assert.equal((await delayed.json()).code, 'CERTIFICATE_DISPATCH_PENDING');
  await rename(config.queueDirectory + '.away', config.queueDirectory);
  const retry = () =>
    page.request.post(origin + endpoint + '/commands/' + action.requestId, {
      headers: { Origin: origin, 'X-CSRF-Token': csrf },
      data: {},
    });
  const concurrent = await Promise.all([retry(), retry()]);
  for (const response of concurrent) assert.equal((await response.json()).state, 'queued');
  assert.deepEqual(await readdir(config.queueDirectory), [action.requestId + '.json']);
  assert.equal(
    (await pool.query('select count(*)::int as n from certificate_operations')).rows[0].n,
    2,
  );
});

test('stale host status disables new operations and mismatch gets a distinct warning', async (t) => {
  const { page, origin, status, save } = await setup(t);
  await login(page, adminPath);
  status.servedFingerprint = 'b'.repeat(64);
  await save();
  await page.getByRole('button', { name: '刷新状态' }).click();
  await expect(page.getByText('与托管证书不一致', { exact: true })).toBeVisible();
  status.checkedAt = '2020-01-01T00:00:00.000Z';
  await save();
  const res = await page.request.get(origin + endpoint + '/status');
  assert.equal((await res.json()).state, 'stale');
  await page.getByRole('button', { name: '刷新状态' }).click();
  await expect(page.getByRole('button', { name: '检查并续期' })).toBeDisabled();
});

test('certificate views fit wide and narrow windows and the tabs are keyboard accessible', async (t) => {
  const { page } = await setup(t);
  await login(page, adminPath);
  await expect(page.getByRole('region', { name: '证书有效期' })).toBeVisible();
  const captures = process.env.YOUTUBE_CERTIFICATE_SCREENSHOTS;
  for (const [width, height] of [
    [2560, 1392],
    [1280, 900],
    [720, 900],
  ]) {
    await page.setViewportSize({ width, height });
    for (const theme of ['light', 'dark']) {
      await page.evaluate((theme) => {
        document.documentElement.dataset.theme = theme;
      }, theme);
      assert.equal(
        await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth),
        true,
      );
      if (captures) {
        await mkdir(captures, { recursive: true });
        await page.screenshot({ path: join(captures, `certificates-${width}-${theme}.png`) });
      }
    }
  }
  const overview = page.getByRole('tab', { name: '证书概况' });
  await overview.focus();
  await page.keyboard.press('ArrowRight');
  await expect(page.getByRole('tabpanel', { name: '执行记录' })).toBeVisible();
  await page.keyboard.press('ArrowRight');
  await expect(page.getByRole('tabpanel', { name: '提醒设置' })).toBeVisible();
  await page.getByRole('button', { name: '修改提醒' }).click();
  await expect(page.getByRole('dialog', { name: '保存提醒设置' })).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(page.getByRole('dialog')).toHaveCount(0);
  await expect(page.getByRole('button', { name: '修改提醒' })).toBeFocused();
});
