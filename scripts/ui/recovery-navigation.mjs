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
  await nav.getByRole('button', { name: '收起导航' }).click();
  await nav.getByRole('button', { name: '展开导航' }).click();
  return async (name) => {
    const link = nav.getByRole('link', { name, exact: true });
    await expect(link).toBeInViewport({ ratio: 0.95 });
    await link.click();
    await expect(link).toHaveAttribute('aria-current', 'page');
    await expect(page.locator('nav [aria-current]')).toHaveCount(1);
  };
}
