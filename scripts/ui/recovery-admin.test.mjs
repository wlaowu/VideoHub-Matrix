// Real Matrix pages. No embedded service, operator switch or administrator proxy.
import assert from 'node:assert/strict';
import { button, checkFonts, expect } from './recovery-navigation.mjs';

const workspaceLink = (page, name) =>
  page
    .getByRole('navigation', { name: '工作区', exact: true })
    .getByRole('link', { name, exact: true });

export async function approve(page, web, account, station) {
  const view = await station.view('PENDING');
  await page.goto(web + '/auth/login', { waitUntil: 'networkidle' });
  await page.locator('input[type=email]').fill(account.email);
  await page.locator('input[type=password]').fill(account.password);
  await page.locator('button[type=submit]').click();
  await page.waitForURL(web + '/overview');
  await expect(page.getByRole('region', { name: '采集概况' })).toBeVisible();
  await workspaceLink(page, '发布日历').click();
  await page.waitForURL(web + '/launches');
  await workspaceLink(page, '工作站管理').click();
  const pending = page.getByRole('article', { name: '待批 ' + station.name, exact: true });
  await pending.getByLabel('现场核对码').fill(view.code);
  await button(pending, '批准').click();
  await page.getByRole('article', { name: '工作站 ' + station.name, exact: true }).waitFor();
  await station.retry(view.stamp);
  const connected = await station.view('CONNECTED');
  assert.equal(connected.assignments.length, 0);
  await checkFonts(page);
  return connected.workstationId;
}

export async function verifyAdmin(page, web, uid, name, count, stationId) {
  await workspaceLink(page, '博主归属').click();
  await page.waitForURL(web + '/creators');
  const creator = page.getByRole('article', { name: '博主 ' + uid, exact: true });
  await expect(creator).toContainText(name);
  await expect(creator).toContainText('已读 1 页');
  await creator.locator('summary').click();
  await expect(creator).toContainText('matrix_demo_01');
  await expect(creator).toContainText('示例短剧');
  await workspaceLink(page, '采集原单').click();
  await page.waitForURL(web + '/collection');
  await expect(page.getByText('模拟数据源', { exact: true })).toBeVisible();
  const rows = page.locator('details[aria-label^="执行 "]');
  await expect(rows).toHaveCount(count);
  for (const item of await rows.all()) {
    await expect(item.locator('summary')).toContainText('已确认');
    await expect(item).toContainText(name);
    await item.locator('summary').click();
    await expect(item).toContainText('已放行');
  }
  await inspectConsole(page, web, stationId, count);
  await page.setViewportSize({ width: 390, height: 780 });
  assert(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
}

// Verify the authenticated Matrix console alongside the Rust workstation.
// Every write below targets the disposable profile created for this test.
async function inspectConsole(page, web, stationId, count) {
  const go = async (title, path) => {
    await workspaceLink(page, title).click();
    await page.waitForURL(web + path);
    await expect(workspaceLink(page, title)).toHaveAttribute('aria-current', 'page');
  };
  const rows = page.locator('details[aria-label^="执行 "]');
  const execution = (await rows.first().getAttribute('aria-label')).slice(3);
  assert.match(execution, /^[A-Za-z0-9-]{12,}$/);
  const query = page.getByLabel('查找编号', { exact: true });
  const stations = page.getByLabel('执行工作站', { exact: true });
  await query.fill(execution);
  await button(page, '查询').click();
  await expect(rows).toHaveCount(1);
  await stations.selectOption(stationId);
  await expect(stations).toHaveValue(stationId);
  await page.reload();
  await expect(query).toHaveValue(execution);
  await expect(stations).toHaveValue(stationId);
  await expect(rows).toHaveCount(1);
  await expect(rows.first()).toHaveAttribute('aria-label', '执行 ' + execution);
  await button(page, '清空筛选').click();
  await expect(rows).toHaveCount(count);
  await go('异常原单', '/collection/issues');
  await expect(page.getByLabel('原单状态', { exact: true })).toHaveValue('fault');
  await expect(rows).toHaveCount(0);
  await go('消费统计', '/collection/usage');
  await expect(rows).toHaveCount(count);
  await expect(page.getByText('已知预计消费', { exact: true })).toBeVisible();
  await go('采集设置', '/collection/settings');
  const account = page.locator('input[name="accountRate"]');
  const endpoint = page.locator('input[name="endpointRate"]');
  const save = button(page, '保存采集设置');
  const confirmation = page.getByRole('region', { name: '核对采集设置' });
  const writes = [];
  page.on('request', (request) => {
    if (
      request.method() === 'POST' &&
      new URL(request.url()).pathname === '/matrix/collection/settings'
    )
      writes.push(request.postDataJSON());
  });
  const confirm = async (name) => {
    const result = page.waitForResponse(
      (response) =>
        response.request().method() === 'POST' &&
        new URL(response.url()).pathname === '/matrix/collection/settings',
    );
    await button(confirmation, '确认' + name).click();
    assert.equal((await result).status(), 200);
    await expect(confirmation).toHaveCount(0);
  };
  await expect(account).toHaveValue('10');
  await expect(endpoint).toHaveValue('5');
  await account.fill('0');
  await expect(save).toBeDisabled();
  await account.fill('12');
  await endpoint.fill('7');
  await save.click();
  await button(confirmation, '取消').click();
  assert.equal(writes.length, 0);
  await save.click();
  await confirm('保存');
  await page.reload();
  await expect(account).toHaveValue('12');
  await expect(endpoint).toHaveValue('7');
  await button(page, '暂停采集').click();
  assert.equal(writes.length, 1);
  await confirm('暂停');
  await expect(button(page, '恢复采集')).toBeEnabled();
  await page.reload();
  await button(page, '恢复采集').click();
  await confirm('恢复');
  await expect(button(page, '暂停采集')).toBeEnabled();
  assert.deepEqual(
    writes.map((s) => [s.accountRate, s.endpointRate, s.paused]),
    [
      [12, 7, false],
      [12, 7, true],
      [12, 7, false],
    ],
  );
  for (const body of writes)
    assert.deepEqual(Object.keys(body).sort(), [
      'accountRate',
      'endpointRate',
      'paused',
      'revision',
      'version',
    ]);
  await go('事件记录', '/events');
  const events = page.getByRole('region', { name: '采集事件' });
  await expect(events).toBeVisible();
  await events.getByLabel('查找采集事件').fill(execution);
  await expect(events).toContainText('Matrix-QA');
  await go('成员与频道管理', '/members');
  await page.getByLabel('运营人员邮箱').waitFor();
  await go('运营总览', '/overview');
  const summary = page.getByRole('region', { name: '采集概况' });
  await expect(summary.getByRole('link', { name: /全部执行/ })).toContainText(String(count));
  await go('采集原单', '/collection');
  await expect(rows).toHaveCount(count);
  console.log('PASS 历史检索 · 异常和消费 · 设置校验、取消、读回、暂停恢复 · 十页导航');
}
