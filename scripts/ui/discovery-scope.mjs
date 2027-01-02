// Optional extension for the 01-03 integration candidate. Existing regression
// assertions run first, with the original, unmodified order/assignment counts.
import assert from 'node:assert/strict';
import { join } from 'node:path';
import { mkdirSync } from 'node:fs';
import { button, expect } from './recovery-navigation.mjs';

async function capture(page, name) {
  const out = process.env.MATRIX_UI_OUTPUT;
  if (!out) return;
  mkdirSync(out, { recursive: true });
  await page.evaluate(() => document.fonts.ready.then(() => true));
  assert(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
  await page.screenshot({ path: join(out, `scope18-${name}.png`), fullPage: true });
}

export async function verifyDiscovery(station, admin, web, uid) {
  const original = await station.collection({ action: 'snapshot' });
  const row = original.creators.find((r) => r.uid === uid);
  assert(row?.assignmentId && row.catalog?.items.length);
  const batchId = 'smoke-matrix-01-03';
  const url = 'https://www.douyin.com/user/' + row.catalog.secUserId;
  const input = {
    action: 'importBatch',
    batchId,
    mode: 'DISCOVER',
    format: 'ROWS',
    rows: [
      { line: 2, raw: url, type: 'PROFILE' },
      { line: 8, raw: url, type: 'PROFILE' },
      { line: 12, raw: '@unknown_example', type: 'HANDLE' },
    ],
  };
  const imported = (await station.collection(input)).local.lastAction;
  assert.deepEqual(
    imported.rows.map((r) => [r.line, r.state]),
    [
      [2, 'READY'],
      [8, 'DUPLICATE'],
      [12, 'UNRESOLVED'],
    ],
  );
  assert.equal(imported.rows[1].duplicateOf, 2);
  const select = { action: 'confirmImport', batchId, line: 2, creatorUid: uid };
  const confirmed = (await station.collection(select)).local.lastAction;
  assert.equal(confirmed.state, 'EXISTS');
  assert.deepEqual((await station.collection(select)).local.lastAction, confirmed);
  const workId = row.catalog.items[0].workId;
  const focus = { action: 'focusWork', creatorUid: uid, workId };
  assert.equal((await station.collection(focus)).local.lastAction.state, 'RECORDED');
  const repeated = await station.collection(focus);
  assert.equal(repeated.local.lastAction.state, 'EXISTS');
  assert.equal(repeated.jobs.length, original.jobs.length);
  assert.equal(repeated.creators.find((c) => c.uid === uid).assignmentId, row.assignmentId);
  await admin.setViewportSize({ width: 1440, height: 900 });
  const resources = admin
    .getByRole('navigation', { name: '工作区', exact: true })
    .getByRole('link', { name: '作品资源库', exact: true });
  if (!(await resources.isVisible())) await button(admin, '片源管理').click();
  await expect(resources).toHaveAttribute('href', '/resources');
  await resources.click();
  await admin.waitForURL(web + '/resources');
  await admin
    .getByLabel('搜索作品', { exact: true })
    .fill('https://www.douyin.com/video/' + workId);
  await expect(admin.getByText('共 1 条作品', { exact: true })).toBeVisible();
  await button(admin, '查看作品 ' + workId).click();
  const detail = admin.getByRole('region', { name: '作品详情' });
  await expect(detail.getByText('主页目录', { exact: true })).toBeVisible();
  const currentOwner = detail.locator('dl > div').filter({ hasText: '当前负责工作站' });
  await expect(currentOwner.getByText(station.name, { exact: true })).toBeVisible();
  await expect(currentOwner.getByText(original.workstationId, { exact: true })).toBeVisible();
  const first = detail.locator('dl > div').filter({ hasText: '首次贡献工作站' });
  await expect(first.getByText(original.workstationId, { exact: true })).toBeVisible();
  const origins = detail.locator('ol');
  await expect(origins.getByText(original.workstationId, { exact: true })).toBeVisible();
  await expect(origins.locator('bdi')).toHaveText(await first.locator('bdi').innerText());
  await expect(detail.getByRole('alert')).toHaveCount(0);
  await capture(admin, 'resources');
  await expect(detail).toBeFocused();
  await admin.keyboard.press('Escape');
  await expect(detail).toHaveCount(0);
  await expect(button(admin, '查看作品 ' + workId)).toBeFocused();
  await button(admin, '清除筛选').press('Enter');
  await expect(admin.getByLabel('搜索作品', { exact: true })).toBeFocused();
  await expect(admin.getByLabel('搜索作品', { exact: true })).toHaveValue('');
  console.log('PASS 重复行合并、同批确认、关注幂等、管理台作品来源和工作站核对');
  return async (desktop, go) => {
    const current = await station.collection({ action: 'snapshot' });
    assert(current.local.focus.some((r) => r.creatorUid === uid && r.workId === workId));
    assert(current.local.imports.some((r) => r.batchId === batchId));
    const policy = await station.collection({ action: 'discoveryPolicy' });
    assert.equal(policy.local.lastAction.revision, 0);
    const directory = await station.collection({
      action: 'directory',
      page: 1,
      pageSize: 12,
      source: 'IMPORT',
      filter: 'MINE',
      query: uid,
    });
    assert.equal(directory.local.lastAction.total, 1);
    assert.equal(directory.local.lastAction.items[0].assignmentId, row.assignmentId);
    const detail = await station.collection({
      action: 'creatorDetail',
      creatorUid: uid,
      page: 1,
      pageSize: 20,
    });
    assert.deepEqual(detail.local.lastAction.focus, [workId]);
    assert.equal(detail.local.lastAction.total, 3);
    assert.equal(detail.local.lastAction.sampleWorkIds.length, 3);
    console.log('PASS 原站重启后从矩阵查询归属、重点线索与有效初筛样本');
    await go('我的博主');
    await button(desktop, '作品目录 ' + uid).click();
    await desktop.getByText('模拟初筛 · 仅用于联调').click();
    await desktop.getByText('低适配度', { exact: true }).click();
    await desktop.getByLabel('题材', { exact: true }).fill('都市、亲情');
    await desktop.getByLabel('内容类型', { exact: true }).fill('解说');
    await desktop.getByLabel('作品质量', { exact: true }).fill('A');
    await desktop.getByLabel('方向适配度', { exact: true }).fill('C');
    await button(desktop, '保存模拟初筛').click();
    await expect(desktop.getByText(/人工指定，已保留低适配度评价/)).toBeVisible();
    await capture(desktop, 'manual');
    await button(desktop, '继续采集 ' + uid).click();
    await expect(desktop.getByText('示例短剧 第6集')).toBeVisible();
    await go('全部博主');
    await desktop.getByLabel('按 UID 筛选博主').fill(uid);
    await button(desktop, '博主详情 ' + uid).click();
    const panel = desktop.getByRole('region', { name: '博主详情 ' + uid });
    await expect(panel.getByText('已确认 6 部作品')).toBeVisible();
    await expect(panel.getByText('重点关注 1 部')).toBeVisible();
    const updated = await station.collection({
      action: 'creatorDetail',
      creatorUid: uid,
      page: 1,
      pageSize: 10,
    });
    assert.equal(updated.local.lastAction.assessment.outcome, 'FILTERED');
    assert.equal(updated.local.lastAction.assessment.revision, policy.local.lastAction.revision);
    assert.equal(updated.local.lastAction.assessment.workIds.length, 3);
    await capture(desktop, 'directory');
    console.log('PASS 人工指定低适配度继续采集、评级不改写、全部博主详情与矩阵目录一致');
    // Finish the browser read scenario before driving the separate IPC
    // replay. Otherwise the live directory's automatic refresh competes for
    // the one worker slot and the test never exercises the stale release.
    await go('工作站信息');
    await station.waitForSync();
    const release = {
      action: 'releaseAssignments',
      assignments: [
        { creatorUid: uid, assignmentId: row.assignmentId },
        { creatorUid: '00101', assignmentId: 'stale-id' },
      ],
    };
    const released = await station.collection(release);
    assert.deepEqual(
      released.local.lastAction.results.map((r) => r.state),
      ['RELEASED', 'STALE'],
    );
    assert.equal(released.creators.find((c) => c.uid === uid).assignmentId, null);
    await expect
      .poll(
        async () =>
          (
            await station.view('CONNECTED')
          ).assignments.some((a) => a.assignmentId === row.assignmentId),
        { timeout: 15000 },
      )
      .toBe(false);
    await station.waitForSync();
    const repeat = await station.collection(release);
    assert.deepEqual(
      repeat.local.lastAction.results.map((r) => r.state),
      ['STALE', 'STALE'],
    );
    assert.equal(repeat.local.focus.filter((r) => r.workId === workId).length, 1);
    console.log('PASS 重启保留批次与关注、批量退回逐条确认、旧分配不能再次释放');
  };
}
