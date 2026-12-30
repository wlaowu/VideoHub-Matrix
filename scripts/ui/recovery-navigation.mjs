import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
const server = createRequire(new URL('../../server/package.json', import.meta.url));
export const { expect } = server('playwright/test');
export const { chromium } = server('playwright');
export const button = (page, name) => page.getByRole('button', { name, exact: true });

export async function checkFonts(page) {
  const title = page.locator('main h1').first();
  await title.waitFor();
  await page.evaluate(() => document.fonts.ready.then(() => true));
  assert.match(
    await title.evaluate((el) => getComputedStyle(el).fontFamily),
    /InterVariable.*Noto Sans SC/,
  );
  const cdp = await page.context().newCDPSession(page);
  try {
    await cdp.send('DOM.enable');
    await cdp.send('CSS.enable');
    const { root } = await cdp.send('DOM.getDocument');
    const { nodeId } = await cdp.send('DOM.querySelector', {
      nodeId: root.nodeId,
      selector: 'main h1',
    });
    const { fonts } = await cdp.send('CSS.getPlatformFontsForNode', { nodeId });
    assert(fonts.some((font) => font.isCustomFont && font.familyName.startsWith('Noto Sans SC')));
  } finally {
    await cdp.detach();
  }
}

export async function checkNavigation(page) {
  const nav = page.getByRole('navigation', { name: '工作站导航' });
  await nav.waitFor();
  for (const [name, titles] of Object.entries({
    博主管理: ['发现博主', '我的博主', '全部博主'],
    采集中心: ['采集任务', '异常任务', '采集记录'],
    系统设置: ['工作站信息', '采集设置'],
  })) {
    const section = button(nav, name);
    const group = nav.getByRole('group', { name });
    if (!(await group.isVisible())) await section.click();
    await expect(group.getByRole('link')).toHaveText(titles);
    await section.press('Enter');
    await expect(section).toHaveAttribute('aria-expanded', 'false');
    await expect(group).toBeHidden();
    await section.press('Space');
    await expect(group).toBeVisible();
  }
  return async (name) => {
    const link = nav.getByRole('link', { name, exact: true });
    await link.click();
    await expect(link).toHaveAttribute('aria-current', 'page');
    await expect(nav.locator('[aria-current="page"]')).toHaveCount(1);
    await expect(page.getByRole('heading', { name, exact: true })).toBeVisible();
    assert(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
  };
}
