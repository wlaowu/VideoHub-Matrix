// Real Matrix pages. No embedded service, operator switch or administrator proxy.
import assert from 'node:assert/strict';
import { button, checkFonts, expect } from './recovery-navigation.mjs';

export async function approve(page, web, account, station) {
  const view = await station.view('PENDING');
  await page.goto(web + '/auth/login', { waitUntil: 'networkidle' });
  await page.locator('input[type=email]').fill(account.email);
  await page.locator('input[type=password]').fill(account.password);
  await page.locator('button[type=submit]').click();
  await page.waitForURL('**/launches');
  await button(page, '工作站管理').click();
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

export async function verifyAdmin(page, web, uid, name, count) {
  await button(page, '博主归属').click();
  await page.waitForURL(web + '/creators');
  const creator = page.getByRole('article', { name: '博主 ' + uid, exact: true });
  await expect(creator).toContainText(name);
  await expect(creator).toContainText('已读 1 页');
  await creator.locator('summary').click();
  await expect(creator).toContainText('matrix_demo_01');
  await expect(creator).toContainText('示例短剧');
  await button(page, '采集原单').click();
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
  await page.setViewportSize({ width: 390, height: 780 });
  assert(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
}
