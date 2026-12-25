import { openChannelPolicy } from './channel-policy-fixture';
import { test, expect } from '@playwright/test';
import { installBridge } from './bridge';
import { chooseOption, expectChoice } from '../controls';

test('custom controls expose visible listboxes and preserve a leap-day date', async ({ page }) => {
  await installBridge(page);
  await page.goto('/__ui');
  const choice = page.getByLabel('长选项选择器', { exact: true });
  await choice.click();
  await expect(page.getByRole('listbox')).toBeVisible();
  await expect(page.getByRole('option', { name: '不可用记录' })).toBeDisabled();
  await page.getByRole('option', { name: '当前记录', exact: true }).click();
  await expect(choice).toContainText('当前记录');
  await page.getByRole('button', { name: '打开示例日期日历', exact: true }).click();
  await expect(page.getByRole('grid')).toBeVisible();
  await expect(page.getByRole('gridcell', { selected: true })).toContainText('29');
  await page.keyboard.press('Escape');
  await expect(page.getByRole('grid')).toHaveCount(0);
  await page.screenshot({
    path: 'artifacts/custom-controls-20261102/controls-first.png',
    fullPage: true,
  });
});

test('keyboard selection skips disabled entries, Escape and Tab return focus without committing', async ({
  page,
}) => {
  await installBridge(page);
  await page.goto('/__ui');
  const choice = page.getByLabel('长选项选择器', { exact: true });
  await chooseOption(choice, 'current');
  await choice.focus();
  await page.keyboard.press('ArrowDown');
  await expect(page.locator('.ui-choice-popup')).toHaveCSS('opacity', '1');
  await expect(page.getByRole('option', { name: '当前记录', exact: true })).toBeFocused();
  await page.keyboard.press('End');
  await expect(page.getByRole('option', { name: /用于检查长中文/ })).toBeFocused();
  await page.keyboard.press('Escape');
  await expectChoice(choice, 'current');
  await expect(choice).toBeFocused();
  await choice.click();
  await page.keyboard.press('Home');
  await expect(page.getByRole('option', { name: '当前记录', exact: true })).toBeFocused();
  await page.keyboard.press('ArrowDown');
  await page.keyboard.press('Enter');
  await expectChoice(choice, 'long');
  await expect(page.getByRole('listbox')).toHaveCount(0);
  await choice.click();
  await expect(page.locator('.ui-choice-popup')).toHaveCSS('opacity', '1');
  await page.getByRole('option', { name: /用于检查长中文/ }).focus();
  await page.keyboard.press('Tab');
  await expect(page.getByRole('listbox')).toHaveCount(0);
  await expectChoice(choice, 'long');
  await expect(page.getByLabel('长列表选择器', { exact: true })).toBeFocused();
  const many = page.getByLabel('长列表选择器', { exact: true });
  await many.click();
  await expect(page.locator('.ui-choice-popup')).toHaveCSS('opacity', '1');
  await page.getByRole('option', { name: '合成频道 1', exact: true }).focus();
  await page.keyboard.press('End');
  const last = page.getByRole('option', { name: '合成频道 50', exact: true });
  await expect(last).toBeFocused();
  await expect(last).toBeInViewport();
  await page.keyboard.press('Enter');
  await expectChoice(many, 'entry-49');
  await choice.click();
  await expect(page.locator('.ui-choice-popup')).toHaveCSS('opacity', '1');
  await page.getByRole('option', { name: /用于检查长中文/ }).focus();
  await page.keyboard.press('Shift+Tab');
  await expect(page.getByLabel('说明', { exact: true })).toBeFocused();
});

test('select form submission keeps raw values including an explicitly selected empty value', async ({
  page,
}) => {
  await installBridge(page);
  await page.goto('/__ui');
  const choice = page.getByLabel('必选范围', { exact: true });
  const form = page.locator('form').filter({ has: choice });
  const submitted = () =>
    form.evaluate((node) => {
      if (!(node instanceof HTMLFormElement)) throw new Error('Expected a form');
      return Object.fromEntries(new FormData(node).entries());
    });
  await chooseOption(choice, 'current');
  expect(await submitted()).toMatchObject({ scope: 'current' });
  await chooseOption(choice, '');
  expect(await submitted()).toMatchObject({ scope: '' });
  await expect(choice).toContainText('请选择范围');
});

test('checkbox marks and channel selectors preserve keyboard and selection semantics', async ({
  page,
}) => {
  await page.goto('/__ui');
  const check = page.getByRole('checkbox', { name: '复选示例', exact: true });
  expect(await check.evaluate((node) => getComputedStyle(node).appearance)).toBe('none');
  await expect(check).toBeChecked();
  await check.focus();
  await page.keyboard.press('Space');
  await expect(check).not.toBeChecked();
  await expect(page.getByRole('checkbox', { name: '部分选择示例' })).toBeChecked({
    indeterminate: true,
  });
  await expect(page.getByRole('checkbox', { name: '禁用勾选示例' })).toBeDisabled();
  await openChannelPolicy(page, true, false, false);
  const picker = page.getByLabel('标题前缀', { exact: true });
  await expect(picker).toBeEnabled();
  await picker.focus();
  await picker.press('Enter');
  const list = page.getByRole('listbox');
  await expect(list).toBeVisible();
  await list.getByRole('option', { name: '【精選全集短劇】', exact: true }).click();
  await expect(picker).toContainText('【精選全集短劇】');
  await expect(picker).toBeFocused();
});

test('owned listbox and calendar stay interactive inside the native modal and Escape closes only the inner layer', async ({
  page,
}) => {
  await installBridge(page);
  await page.goto('/__ui');
  const opener = page.getByRole('button', { name: '打开确认示例' });
  await opener.click();
  const modal = page.locator('dialog[open]');
  const choice = modal.getByLabel('弹窗范围', { exact: true });
  await chooseOption(choice, 'all');
  await choice.click();
  await expect(modal.getByRole('listbox')).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(modal).toBeVisible();
  await expect(choice).toBeFocused();
  const calendar = modal.getByRole('button', { name: '打开弹窗日期日历', exact: true });
  await calendar.click();
  await expect(modal.getByRole('grid')).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(modal.getByRole('grid')).toHaveCount(0);
  await expect(modal).toBeVisible();
  await expect(calendar).toBeFocused();
  await page.keyboard.press('Escape');
  await expect(modal).toHaveCount(0);
  await expect(opener).toBeFocused();
});

test('model suggestions are filtered, selectable, and never erase an unlisted draft on blur', async ({
  page,
}) => {
  await installBridge(page);
  await page.goto('/__ui');
  const model = page.getByRole('combobox', { name: '模型建议', exact: true });
  await model.click();
  await model.pressSequentially('writer');
  await expect(page.getByRole('option')).toHaveCount(2);
  await expect(page.locator('.ui-choice-popup')).toHaveCSS('opacity', '1');
  await page.getByRole('option', { name: 'writer-large', exact: true }).click();
  await expect(model).toHaveValue('writer-large');
  await model.fill('custom-provider/model:latest');
  await page.getByLabel('示例数量', { exact: true }).click();
  await expect(model).toHaveValue('custom-provider/model:latest');
  await page.getByRole('button', { name: '查看模型建议建议' }).click();
  await expect(page.getByRole('option')).toHaveCount(3);
  await page.keyboard.press('Escape');
  await expect(model).toHaveValue('custom-provider/model:latest');
});

test('number steps respect boundaries while empty and invalid drafts remain editable', async ({
  page,
}) => {
  await installBridge(page);
  await page.goto('/__ui');
  const number = page.getByLabel('示例数量', { exact: true });
  await number.fill('50');
  await page.getByRole('button', { name: '增加示例数量', exact: true }).click();
  await expect(number).toHaveValue('50');
  await number.fill('1');
  await page.getByRole('button', { name: '减少示例数量', exact: true }).click();
  await expect(number).toHaveValue('1');
  await number.fill('51');
  await page.keyboard.press('Tab');
  await expect(number).toHaveValue('51');
  await number.fill('');
  await page.keyboard.press('Tab');
  await expect(number).toHaveValue('');
  expect(await number.evaluate((node) => getComputedStyle(node).appearance)).toBe('textfield');
});

for (const theme of ['light', 'dark'] as const) {
  test(`popup geometry, custom calendar and choice marks at narrow width (${theme})`, async ({
    page,
  }, info) => {
    await installBridge(page);
    await page.setViewportSize({ width: 640, height: 760 });
    await page.goto('/__ui');
    if (theme === 'dark') await page.getByRole('button', { name: '切换深色预览' }).click();
    const choice = page.getByLabel('长选项选择器', { exact: true });
    const dateFrame = await page
      .getByRole('group', { name: '示例日期', exact: true })
      .boundingBox();
    expect(dateFrame?.height).toBe(40);
    await choice.click();
    const popup = page.locator('[data-ui-popup]');
    await expect(popup).toHaveCSS('opacity', '1');
    const box = await popup.boundingBox();
    expect(box).not.toBeNull();
    if (box) {
      expect(box.x).toBeGreaterThanOrEqual(0);
      expect(box.x + box.width).toBeLessThanOrEqual(640);
    }
    await popup.screenshot({ path: info.outputPath(`select-${theme}.png`) });
    await page.keyboard.press('Escape');
    await page.getByRole('button', { name: '打开示例日期日历', exact: true }).click();
    await expect(page.locator('[data-ui-popup]')).toHaveCSS('opacity', '1');
    await page
      .locator('[data-ui-popup]')
      .screenshot({ path: info.outputPath(`calendar-${theme}.png`) });
    await page.getByRole('button', { name: '清除', exact: true }).click();
    await expect(page.getByRole('button', { name: '清除示例日期', exact: true })).toHaveCount(0);
    await page.getByRole('button', { name: '打开示例日期日历', exact: true }).click();
    await page.getByRole('button', { name: '今天', exact: true }).click();
    await expect(page.getByRole('button', { name: '清除示例日期', exact: true })).toBeVisible();
    expect(
      await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth),
    ).toBe(true);
  });
}

test('civil date keyboard editing does not change across time zones', async ({
  browser,
  baseURL,
}) => {
  for (const timezoneId of ['Pacific/Honolulu', 'Asia/Shanghai']) {
    const context = await browser.newContext({ timezoneId, baseURL });
    const page = await context.newPage();
    await installBridge(page);
    await page.goto('/__ui');
    const group = page.getByRole('group', { name: '示例日期', exact: true });
    await expect(group.getByRole('spinbutton', { name: /^年,/ })).toHaveText('2024');
    await group.getByRole('spinbutton', { name: /^日,/ }).focus();
    await page.keyboard.press('ArrowDown');
    await page.getByRole('button', { name: '打开示例日期日历', exact: true }).click();
    await expect(page.getByRole('gridcell', { selected: true })).toContainText('28');
    await context.close();
  }
});
