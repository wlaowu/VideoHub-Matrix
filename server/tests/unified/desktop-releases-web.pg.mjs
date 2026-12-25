import assert from 'node:assert/strict';
import { mkdir } from 'node:fs/promises';
import { join } from 'node:path';
import test from 'node:test';
import { expect } from '@playwright/test';
import { releaseFixture } from './release-support.mjs';
import { login, openFrontend } from './web-support.mjs';

const path = '/admin/desktop-releases';
const endpoint = '/admin-api/desktop-releases';
const button = (scope, name) => scope.getByRole('button', { name, exact: true });
const row = (page, version) =>
  page.getByRole('row').filter({ has: page.getByText(version, { exact: true }) });
const metadataFile = (metadata) => ({
  name: 'VideoHub.json',
  mimeType: 'application/json',
  buffer: Buffer.from(JSON.stringify(metadata)),
});

async function chooseFiles(page, { bytes, metadata }) {
  await button(page, '上传版本').click();
  await page.getByLabel('安装包 (.exe)').setInputFiles({
    name: 'VideoHub.exe',
    mimeType: 'application/x-msdownload',
    buffer: bytes,
  });
  await page.getByLabel('配套 JSON (.json)').setInputFiles(metadataFile(metadata));
}

async function upload(page, artifact) {
  await chooseFiles(page, artifact);
  const request = page.waitForRequest('**' + endpoint + '/upload');
  await button(page, '上传草稿').click();
  const sent = await request;
  assert.equal(sent.method(), 'POST');
  assert.equal(sent.headers()['content-type'], 'application/octet-stream');
  assert.ok(sent.headers()['x-csrf-token']);
  assert.equal(sent.headers()['x-release-metadata'], btoa(JSON.stringify(artifact.metadata)));
  await expect(row(page, artifact.metadata.version)).toContainText('草稿');
}

async function publish(page, version, minimum, mandatory = false) {
  await button(row(page, version), '发布').click();
  const dialog = page.getByRole('dialog');
  await expect(dialog.getByRole('switch', { name: '强制更新' })).not.toBeChecked();
  await expect(dialog).toContainText('普通发布保持最低支持版本 ' + minimum);
  const notes = '修复视频导入问题 ' + version;
  await dialog.getByLabel('更新说明').fill(notes);
  if (mandatory) {
    await dialog.getByRole('switch', { name: '强制更新' }).click();
    await expect(dialog).toContainText('最低支持版本将升至 ' + version);
  }
  const sent = page.waitForRequest('**' + endpoint + '/*/publish');
  await button(dialog, mandatory ? '确认强制发布' : '普通发布').click();
  const body = (await sent).postDataJSON();
  assert.deepEqual(body, { revision: body.revision, notes, mandatory });
  assert.ok(Number.isInteger(body.revision));
  await expect(row(page, version)).toContainText('当前');
  await expect(row(page, version)).toContainText(notes);
  await expect(page.getByRole('region', { name: '发布状态' })).toHaveText(
    '当前版本' + version + '最低支持版本' + (mandatory ? version : minimum),
  );
}

test('unconfigured desktop publishing is distinct from a failed read and cannot upload', async (t) => {
  const { page } = await openFrontend(t);
  await page.route(
    '**' + endpoint,
    (route) =>
      route.fulfill({
        status: 503,
        json: { error: '暂时无法获取版本' },
      }),
    { times: 1 },
  );
  await login(page, path);
  await expect(page.getByText('暂时无法获取版本')).toBeVisible();
  const unconfigured = page.getByRole('heading', { name: '桌面版本发布未配置' });
  await expect(unconfigured).toHaveCount(0);
  await button(page, '重试').click();
  await expect(unconfigured).toBeVisible();
  await expect(button(page, '上传版本')).toHaveCount(0);
  await expect(page.getByText('暂无发布')).toHaveCount(0);
  await expect(page.getByText('0%')).toHaveCount(0);
});

test('signed desktop drafts support ordinary, mandatory, inherited minimum, history and withdrawal', async (t) => {
  const { releases, artifact } = await releaseFixture(t);
  const { page, pool } = await openFrontend(t, { releases });
  await pool.query(`insert into members(email,desktop_version,desktop_seen_at) values
    ('a@example.test','1.2.0',now()), ('b@example.test','1.2.0',now()-interval '6 days'),
    ('c@example.test','1.0.0',now()), ('old@example.test','0.9.0',now()-interval '8 days')`);
  await login(page, path);
  await expect(page.getByText('暂无发布')).toBeVisible();
  const first = artifact('1.0.0');
  await upload(page, first);
  await publish(page, '1.0.0', '0.0.0');
  await upload(page, artifact('1.1.0'));
  await publish(page, '1.1.0', '0.0.0', true);
  await upload(page, artifact('1.2.0'));
  await publish(page, '1.2.0', '1.1.0');
  const coverage = page.getByRole('region', { name: '会员版本分布' });
  await expect(coverage).toContainText('当前版本占比66.7%');
  await expect(coverage).toContainText('共 3 人');
  await expect(coverage).not.toContainText('0.9.0');
  await expect(row(page, '1.0.0')).toContainText('历史');
  await expect(button(page, '撤回')).toHaveCount(1);
  await expect(button(page, '删除草稿')).toHaveCount(0);
  const detail = button(row(page, '1.0.0'), '详情');
  await detail.focus();
  await page.keyboard.press('Enter');
  await expect(page.getByRole('dialog')).toContainText(first.metadata.sha256);
  await page.keyboard.press('Escape');
  await expect(detail).toBeFocused();

  for (const [width, height] of [
    [2560, 1392],
    [1280, 900],
    [720, 900],
  ]) {
    await page.setViewportSize({ width, height });
    for (const theme of ['light', 'dark']) {
      await page.evaluate(async (theme) => {
        document.documentElement.dataset.theme = theme;
        await document.fonts.ready;
      }, theme);
      assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
      await expect(button(page, '撤回')).toBeInViewport();
      assert.ok(
        await row(page, '1.2.0').evaluate((row) => {
          const visible = [...row.cells].filter((cell) => cell.offsetWidth > 0);
          const action = visible.at(-1).getBoundingClientRect();
          return (
            action.left >= visible.at(-2).getBoundingClientRect().right - 1 &&
            action.right <= window.innerWidth
          );
        }),
      );
      const directory = process.env.YOUTUBE_RELEASE_SCREENSHOTS;
      if (directory) {
        await mkdir(directory, { recursive: true });
        await page.screenshot({
          path: join(directory, 'releases-' + width + '-' + theme + '.png'),
        });
      }
    }
  }
  for (const [version, previous, minimum] of [
    ['1.2.0', '1.1.0', '1.1.0'],
    ['1.1.0', '1.0.0', '0.0.0'],
    ['1.0.0', '暂无发布', '—'],
  ]) {
    await button(row(page, version), '撤回').click();
    await expect(page.getByRole('dialog')).toContainText('恢复上一发布版本');
    await button(page, '确认撤回').click();
    await expect(row(page, version)).toContainText('已撤回');
    await expect(page.getByRole('region', { name: '发布状态' })).toHaveText(
      '当前版本' + previous + '最低支持版本' + minimum,
    );
  }
  await expect(button(page, '撤回')).toHaveCount(0);
  await expect(button(page, '删除草稿')).toHaveCount(0);
});

test('invalid files, statistics errors and a stale revision never report success or retry a write', async (t) => {
  const { releases, artifact } = await releaseFixture(t);
  const { page, pool } = await openFrontend(t, { releases });
  await page.route(
    '**' + endpoint + '/statistics',
    (route) =>
      route.fulfill({
        status: 503,
        json: { error: '版本统计暂不可用' },
      }),
    { times: 1 },
  );
  await login(page, path);
  await expect(page.getByText('版本统计暂不可用')).toBeVisible();
  await expect(page.getByText('暂无会员版本记录')).toHaveCount(0);
  await button(page, '重试').click();
  await expect(page.getByText('暂无会员版本记录')).toBeVisible();

  const file = artifact('1.0.0');
  let writes = 0;
  page.on('request', (request) => {
    if (request.url().includes(endpoint) && request.method() === 'POST') writes++;
  });
  await chooseFiles(page, { ...file, metadata: { ...file.metadata, product: 'wrong' } });
  await button(page, '上传草稿').click();
  await expect(page.getByText(/配套 JSON 无效/)).toBeVisible();
  await page
    .getByLabel('配套 JSON (.json)')
    .setInputFiles(metadataFile({ ...file.metadata, size: 1 }));
  await button(page, '上传草稿').click();
  await expect(page.getByText(/配套 JSON 无效/)).toBeVisible();
  await page
    .getByLabel('配套 JSON (.json)')
    .setInputFiles(metadataFile({ ...file.metadata, schema_max: 23 }));
  await button(page, '上传草稿').click();
  await expect(page.getByText(/工作区兼容范围/)).toBeVisible();
  await page
    .getByLabel('配套 JSON (.json)')
    .setInputFiles(metadataFile({ ...file.metadata, size: file.bytes.length + 1 }));
  await button(page, '上传草稿').click();
  await expect(page.getByText(/安装包大小与配套 JSON 不符/)).toBeVisible();
  assert.equal(writes, 0);
  await page.getByLabel('配套 JSON (.json)').setInputFiles(metadataFile(file.metadata));
  await button(page, '上传草稿').click();
  await button(row(page, '1.0.0'), '发布').click();
  await button(page, '普通发布').click();
  await expect(page.getByLabel('更新说明')).toBeFocused();
  await page.getByLabel('更新说明').fill('保留说明');
  await pool.query('update desktop_release_policy set revision=revision+1');
  await button(page, '普通发布').click();
  await expect(page.getByLabel('更新说明')).toHaveValue('保留说明');
  await button(page, '核对版本历史').click();
  await expect(button(row(page, '1.0.0'), '发布')).toBeEnabled();
  await expect(row(page, '1.0.0')).toContainText('草稿');
  assert.equal(writes, 2);
});

test('upload refuses a redirect and requires reconciliation before another attempt', async (t) => {
  const { releases, artifact } = await releaseFixture(t);
  const { page } = await openFrontend(t, { releases });
  await login(page, path);
  let redirected = false;
  page.on('request', (request) => {
    if (request.url().endsWith('/redirect-target')) redirected = true;
  });
  await page.route('**' + endpoint + '/upload', (route) =>
    route.fulfill({
      status: 307,
      headers: { location: '/redirect-target' },
    }),
  );
  await chooseFiles(page, artifact('1.0.0'));
  await button(page, '上传草稿').click();
  await expect(page.getByRole('dialog')).toContainText('操作结果未确认');
  await expect(button(page, '上传草稿')).toHaveCount(0);
  await button(page, '核对版本历史').click();
  await expect(button(page, '上传版本')).toBeEnabled();
  await expect(page.getByText(/暂无版本，上传安装包/)).toBeVisible();
  assert.equal(redirected, false);
});

test('deleting a draft requires confirmation and refreshes history without publishing', async (t) => {
  const { releases, artifact } = await releaseFixture(t);
  const { page } = await openFrontend(t, { releases });
  await login(page, path);
  const file = artifact('2.0.0');
  await upload(page, file);
  const writes = [];
  page.on('request', (r) => {
    if (r.url().includes(endpoint) && r.method() === 'POST') writes.push(r);
  });
  const remove = button(row(page, '2.0.0'), '删除草稿');
  const dialog = page.getByRole('dialog');
  for (const width of [2560, 1280, 720]) {
    await page.setViewportSize({ width, height: width === 2560 ? 1392 : 900 });
    for (const theme of ['light', 'dark']) {
      await page.evaluate(async (theme) => {
        document.documentElement.dataset.theme = theme;
        await document.fonts.ready;
      }, theme);
      const directory = process.env.YOUTUBE_RELEASE_SCREENSHOTS;
      if (directory) {
        await mkdir(directory, { recursive: true });
        await page.screenshot({
          animations: 'disabled',
          path: join(directory, 'draft-' + width + '-' + theme + '.png'),
        });
      }
      await expect(remove).toBeInViewport();
      assert.ok(
        await remove.evaluate(
          (el) =>
            el.getBoundingClientRect().right <= el.closest('td').getBoundingClientRect().right &&
            document.documentElement.scrollWidth <= innerWidth,
        ),
      );
      await remove.focus();
      await page.keyboard.press('Enter');
      await expect(dialog).toContainText('2.0.0');
      await expect(dialog).toContainText(file.metadata.sha256);
      if (directory)
        await page.screenshot({
          animations: 'disabled',
          path: join(directory, 'confirm-' + width + '-' + theme + '.png'),
        });
      if (theme === 'light') await button(dialog, '取消').click();
      else await page.keyboard.press('Escape');
      await expect(remove).toBeFocused();
    }
  }
  assert.equal(writes.length, 0);
  await remove.click();
  await button(dialog, '确认删除').click();
  await expect(page.getByText(/暂无版本，上传安装包/)).toBeVisible();
  await expect(page.getByText('暂无发布')).toBeVisible();
  assert.equal(writes.length, 1);
  assert.match(writes[0].url(), /\/delete-draft$/);
  assert.deepEqual(writes[0].postDataJSON(), { revision: 0 });
});

test('a lost deletion response is reconciled by reading history, without a second POST', async (t) => {
  const { releases, artifact } = await releaseFixture(t);
  const { page } = await openFrontend(t, { releases });
  await login(page, path);
  await upload(page, artifact('2.0.0'));
  let attempts = 0;
  await page.route('**' + endpoint + '/*/delete-draft', async (route) => {
    attempts++;
    const result = await route.fetch();
    assert.equal(result.status(), 200);
    await route.fulfill({ status: 502, body: '' });
  });
  await button(page, '删除草稿').click();
  await button(page, '确认删除').click();
  await expect(page.getByRole('dialog')).toContainText('操作结果未确认');
  await expect(button(page, '确认删除')).toHaveCount(0);
  await button(page, '核对版本历史').click();
  await expect(page.getByText(/暂无版本，上传安装包/)).toBeVisible();
  assert.equal(attempts, 1);
});
