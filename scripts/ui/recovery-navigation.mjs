import assert from 'node:assert/strict';

// Check rendered glyphs, including after a cold page load, not just the CSS stack.
export async function checkFonts(page) {
  await page.evaluate(() => document.fonts.ready.then(() => true));
  const stacks = await page
    .locator('main button, main h1, nav a, main td')
    .evaluateAll((nodes) => [...new Set(nodes.map((node) => getComputedStyle(node).fontFamily))]);
  assert.equal(stacks.length, 1, stacks.join(' / '));
  assert.match(stacks[0], /Fira Code.*InterVariable.*Noto Sans SC/);
  const cdp = await page.context().newCDPSession(page);
  try {
    await cdp.send('DOM.enable');
    await cdp.send('CSS.enable');
    const { root } = await cdp.send('DOM.getDocument');
    for (const [selector, family] of [
      ['h1', 'Noto Sans SC'],
      ['nav a', 'Noto Sans SC'],
      ['td:first-child', 'Fira Code'],
      ['td:nth-child(2)', 'Fira Code'],
    ]) {
      const { nodeId } = await cdp.send('DOM.querySelector', { nodeId: root.nodeId, selector });
      assert(nodeId, selector);
      const { fonts } = await cdp.send('CSS.getPlatformFontsForNode', { nodeId });
      assert(
        fonts.some((font) => font.isCustomFont && font.familyName.startsWith(family)),
        selector + ' should render ' + family,
      );
    }
  } finally {
    await cdp.detach();
  }
}

export async function checkNavigation(page, expect, home) {
  const nav = page.getByRole('navigation');
  await expect(nav.getByRole('link', { name: home })).toHaveAttribute('aria-current', 'page');
  const groups =
    home === '总工作台'
      ? {
          博主管理: ['发现博主', '我的博主', '全部博主'],
          采集中心: ['采集任务', '异常任务', '采集记录', '采集设置'],
        }
      : {
          矩阵管理: ['工作站管理', '博主管理'],
          原单与费用: ['采集原单', '待核账原单', '费用管理'],
          系统管理: ['采集设置', '事件记录'],
        };
  const section = (name) => nav.getByRole('button', { name, exact: true });
  for (const [name, titles] of Object.entries(groups)) {
    const group = nav.getByRole('group', { name, exact: true });
    await expect(group.getByRole('link')).toHaveText(titles);
    const trigger = section(name);
    await trigger.press('Enter');
    await expect(trigger).toHaveAttribute('aria-expanded', 'false');
    await expect(group).toBeHidden();
    await trigger.press('Space');
    await expect(group).toBeVisible();
    await expect(nav.locator('[aria-current]')).toHaveText(home);
  }
  // Pick an item from a collapsed group while only icons are visible.
  const [parent, children] = Object.entries(groups)[0];
  const target = nav.getByRole('link', { name: children[0], exact: true });
  await section(parent).click();
  await expect(target).toBeHidden();
  await nav.getByRole('button', { name: '收起导航' }).click();
  await expect(nav.getByRole('link')).toHaveCount(8);
  await target.click();
  await expect(target).toHaveAttribute('aria-current', 'page');
  await nav.getByRole('button', { name: '展开导航' }).click();
  await expect(target).toBeVisible();
  await expect(section(parent)).toHaveAttribute('aria-expanded', 'true');
  await target.press('Escape');
  await expect(section(parent)).toBeFocused();
  await expect(target).toBeHidden();
  // The same hash won't trigger a hashchange when the current icon is selected.
  await nav.getByRole('button', { name: '收起导航' }).click();
  await target.click();
  await nav.getByRole('button', { name: '展开导航' }).click();
  await expect(target).toBeInViewport({ ratio: 0.95 });
  await expect(target).toHaveAttribute('aria-current', 'page');
  await nav.getByRole('link', { name: home, exact: true }).click();
  await expect(nav.locator('[aria-current]')).toHaveText(home);
  return async (name) => {
    const link = nav.getByRole('link', { name, exact: true });
    const owner = Object.entries(groups).find(([, titles]) => titles.includes(name))?.[0];
    if (owner && !(await link.isVisible())) await section(owner).click();
    await expect(link).toBeInViewport({ ratio: 0.95 });
    await link.click();
    await expect(link).toHaveAttribute('aria-current', 'page');
    await expect(page.locator('nav [aria-current]')).toHaveCount(1);
  };
}
