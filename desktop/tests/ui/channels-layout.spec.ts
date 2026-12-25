import { expect, test } from '@playwright/test';
import { chooseOption, expectChoice } from '../controls';
import { openChannelPolicy as open, policyChannel as channel } from './channel-policy-fixture';

test.use({ deviceScaleFactor: 2 });

for (const theme of [
  { name: 'soft-light', colorScheme: 'light', rail: 'soft' },
  { name: 'blue-contrast', colorScheme: 'light', rail: 'contrast' },
  { name: 'obsidian', colorScheme: 'dark', rail: 'soft' },
] as const) {
  test.describe(theme.name, () => {
    test.use({
      deviceScaleFactor: 2,
      colorScheme: theme.colorScheme,
      viewport: { width: 1280, height: 900 },
      reducedMotion: 'reduce',
    });

    test('资源库按生效比例绘制选片条，时长独立且不挤占操作区', async ({ page }, info) => {
      await page.addInitScript(
        (rail) => localStorage.setItem('vb-desktop-rail-tone', rail),
        theme.rail,
      );
      await open(page);
      await page.getByRole('spinbutton', { name: '最短时长（分钟）' }).fill('40');
      await page.getByRole('spinbutton', { name: '最长时长（分钟）' }).fill('80');
      const save = page.getByRole('button', { name: '保存频道配置' });
      await save.click();
      await expect(save).toBeDisabled();
      await page.getByRole('button', { name: '资源库', exact: true }).click();
      const automatic = page.getByRole('button', { name: '自动处理', exact: true });
      await automatic.click();
      const summary = page.getByLabel('当前频道生效规则');
      const mix = summary.locator('.selection-mix');
      await expect(mix).toHaveText('热度 60% / 新片 40% · 40～80分钟');
      await expect(mix.locator('.selection-duration')).toBeVisible();
      await page.evaluate(() => document.fonts.ready);
      for (const size of [
        { width: 1280, height: 900 },
        { width: 760, height: 560 },
        { width: 1640, height: 960 },
      ]) {
        await page.setViewportSize(size);
        await expect(mix).toBeInViewport({ ratio: 1 });
        await expect(automatic).toBeInViewport({ ratio: 1 });
        const groups = await summary.locator('.automation-rule-set').evaluateAll((nodes) =>
          nodes.map((node) => {
            const { x, y, right, bottom } = node.getBoundingClientRect();
            return { x, y, right, bottom };
          }),
        );
        expect(groups).toHaveLength(4);
        const columns = size.width === 760 ? 2 : 4;
        for (const [i, group] of groups.entries()) {
          expect(group.y).toBe(groups[i - (i % columns)].y);
          if (i % columns) expect(group.x).toBeGreaterThan(groups[i - 1].right);
          if (i >= columns) expect(group.y).toBeGreaterThan(groups[i - columns].bottom);
        }
        const [hot, fresh] = await mix
          .locator('.selection-mix-bar > span')
          .evaluateAll((segments) => segments.map((el) => el.getBoundingClientRect().width));
        expect(hot / (hot + fresh)).toBeCloseTo(0.6, 2);
        const bounds = await mix.boundingBox();
        const controls = await page.locator('.automation-mode-trailing').boundingBox();
        expect(bounds!.x + bounds!.width).toBeLessThanOrEqual(controls!.x);
        await page.locator('.automation-mode-row').screenshot({
          path: info.outputPath(`mix-${theme.name}-${size.width}@2x.png`),
        });
      }
    });

    test('频道身份与双策略卡对齐，菜单可用键盘进入并关闭', async ({ page }, info) => {
      const errors: string[] = [];
      page.on('pageerror', (error) => errors.push(error.message));
      await page.addInitScript(
        (rail) => localStorage.setItem('vb-desktop-rail-tone', rail),
        theme.rail,
      );
      await open(page);
      await expect(page.getByRole('navigation', { name: '发布频道分区' })).toHaveCount(0);
      await expect(page.getByRole('heading', { name: channel.name })).toBeVisible();
      await expect(page.getByText(channel.id, { exact: true })).toBeVisible();
      await expect(page.getByLabel('内容剧场', { exact: true })).toBeEnabled();
      const menuButton = page.getByRole('button', { name: `管理账号：${channel.account_label}` });
      await menuButton.focus();
      await page.keyboard.press('Enter');
      await expect(page.getByRole('button', { name: '修改账号备注', exact: true })).toBeFocused();
      await page.keyboard.press('Escape');
      await expect(menuButton).toBeFocused();
      const cards = page.locator('.channel-rule-card');
      for (const size of [
        { width: 2560, height: 1392 },
        { width: 1280, height: 900 },
        { width: 1024, height: 720 },
        { width: 760, height: 560 },
      ]) {
        await page.setViewportSize(size);
        await page.locator('main').evaluate((node) => {
          node.scrollTop = 0;
        });
        await page.evaluate(() => document.fonts.ready);
        const geometry = await cards.evaluateAll((elements) =>
          elements.map((node) => {
            const { x, y, width, height, right } = node.getBoundingClientRect();
            return { x, y, width, height, right, border: getComputedStyle(node).borderRadius };
          }),
        );
        expect(geometry).toHaveLength(2);
        expect(geometry.every((card) => card.right <= size.width && card.border === '12px')).toBe(
          true,
        );
        if (size.width >= 1024) {
          expect(geometry[0].y).toBe(geometry[1].y);
          expect(geometry[0].width).toBeCloseTo(geometry[1].width, 0);
        }
        expect(
          await page.evaluate(() => ({
            dpr: devicePixelRatio,
            fits: document.documentElement.scrollWidth <= innerWidth,
          })),
        ).toEqual({ dpr: 2, fits: true });
        await page.screenshot({
          path: info.outputPath(`channel-${theme.name}-${size.width}@2x.png`),
        });
        if (size.width === 760) {
          await page.getByRole('button', { name: '保存频道配置' }).scrollIntoViewIfNeeded();
          await page.screenshot({
            path: info.outputPath(`channel-${theme.name}-760-rules@2x.png`),
          });
        }
      }
      expect(errors).toEqual([]);
    });
  });
}

for (const hot of [0, 100]) {
  test(`热度 ${hot}% 时仅显示有份额的色段，并保留单侧时长`, async ({ page }) => {
    await open(page);
    await page.getByRole('spinbutton', { name: '热度比例' }).fill(String(hot));
    await page
      .getByRole('spinbutton', { name: hot ? '最短时长（分钟）' : '最长时长（分钟）' })
      .fill('60');
    const save = page.getByRole('button', { name: '保存频道配置' });
    await save.click();
    await expect(save).toBeDisabled();
    await page.getByRole('button', { name: '资源库', exact: true }).click();
    await page.getByRole('button', { name: '自动处理', exact: true }).click();
    const mix = page.getByLabel('当前频道生效规则').locator('.selection-mix');
    await expect(mix).toHaveText(
      hot ? '热度 100% / 新片 0% · 至少60分钟' : '热度 0% / 新片 100% · 不超过60分钟',
    );
    const segments = mix.locator('.selection-mix-bar > span');
    await expect(segments.nth(hot ? 0 : 1)).toBeVisible();
    await expect(segments.nth(hot ? 1 : 0)).toHaveCSS('width', '0px');
  });
}

test('未绑定预览并保留 Google 官方授权入口', async ({ page }, info) => {
  await open(page, false);
  await expect(page.getByRole('heading', { name: '绑定唯一 YouTube 发布频道' })).toBeVisible();
  await expect(page.getByText('请先完成上方频道绑定')).toBeVisible();
  await expect(page.getByRole('button', { name: '保存频道配置' })).toBeDisabled();
  await page.screenshot({ path: info.outputPath('channel-unbound@2x.png') });
  await page.getByRole('button', { name: '绑定 Google 发布账号' }).click();
  const wizard = page.getByRole('dialog', { name: '添加 Google 账号' });
  await expectChoice(wizard.getByLabel('本机保存的 Google 应用'), '');
  await expect(wizard.getByRole('button', { name: '使用所选应用授权' })).toBeDisabled();
  await page.keyboard.press('Escape');
  await expect(wizard).toHaveCount(0);
});

test('在发布频道保存完整双卡配置，资源库显示同一规则并返回原入口', async ({ page }, info) => {
  await open(page);
  await expect(page.getByRole('button', { name: '创建频道', exact: true })).toBeVisible();
  await expect(page.getByRole('button', { name: '频道参考', exact: true })).toBeVisible();
  const prefix = page.getByLabel('标题前缀', { exact: true });
  await expectChoice(prefix, '【全集搶先看】');
  await chooseOption(prefix, 'custom');
  const custom = page.getByLabel('自定义前缀', { exact: true });
  await custom.fill('精'.repeat(16));
  const save = page.getByRole('button', { name: '保存频道配置' });
  await expect(save).toBeDisabled();
  await custom.fill('精選劇集');
  await page.getByRole('spinbutton', { name: '每日目标', exact: true }).fill('12');
  await chooseOption(page.getByLabel('默认可见性', { exact: true }), 'unlisted');
  await chooseOption(page.getByLabel('儿童内容', { exact: true }), 'kids');
  await chooseOption(page.getByLabel('内容类型', { exact: true }), 'animation');
  await page.getByRole('button', { name: '增加热度比例' }).click();
  const min = page.getByRole('spinbutton', { name: '最短时长（分钟）', exact: true });
  const max = page.getByRole('spinbutton', { name: '最长时长（分钟）', exact: true });
  await expect(min).toHaveAttribute('placeholder', '继承资源库底线');
  await min.fill('20');
  await max.fill('10');
  await expect(page.getByText('最长时长不能小于最短时长。')).toBeVisible();
  await expect(save).toBeDisabled();
  await max.fill('40');
  await expect(page.getByText('最长时长必须大于 40 分钟，或留空。')).toBeVisible();
  await expect(save).toBeDisabled();
  await max.fill('45');
  await expect(page.getByText('资源库仅收录大于 40 分钟的视频。', { exact: false })).toBeVisible();
  await page.getByRole('button', { name: '资源库', exact: true }).click();
  const unsaved = page.getByRole('dialog', { name: '保存当前修改？' });
  await unsaved.getByRole('button', { name: '保存并继续' }).click();
  await page.getByRole('button', { name: '自动处理', exact: true }).click();
  const summary = page.getByLabel('当前频道生效规则');
  await expect(summary).toContainText('每日 12 条');
  await expect(summary).toContainText('不公开 · 为儿童制作');
  await expect(summary).toContainText('漫剧 / 动画');
  await expect(summary).toContainText('热度 65% / 新片 35% · 20～45分钟');
  await page.screenshot({ path: info.outputPath('resource-channel-rules@2x.png') });
  await expect(page.getByRole('button', { name: '保存频道配置' })).toHaveCount(0);
  await page.getByRole('button', { name: '修改频道规则' }).click();
  await expect(custom).toHaveValue('精選劇集');
  await expect(page.getByRole('spinbutton', { name: '热度比例', exact: true })).toHaveValue('65');
  await expect(save).toBeDisabled();
  expect(
    await page.evaluate(() =>
      window
        .__publisherTest!.calls.filter((call) => call.command === 'publisher_automation')
        .map((call) => Reflect.get(Object(call.args), 'command'))
        .filter((command) => command.kind === 'save_strategy'),
    ),
  ).toEqual([
    expect.objectContaining({
      config: expect.objectContaining({
        channels: [expect.objectContaining({ channel_id: channel.id })],
      }),
      profile: expect.objectContaining({
        title_prefix: '精選劇集',
        append_template: false,
        template: '',
        fixed_tags: [],
      }),
    }),
  ]);
});

test('切换剧场先提示原任务，任务工作台保留纯资源库入口与简介预算', async ({ page }, info) => {
  await open(page, true, true);
  await chooseOption(page.getByLabel('内容剧场', { exact: true }), 'en');
  await page.getByRole('button', { name: '保存频道配置' }).click();
  const change = page.getByRole('dialog', { name: '切换内容剧场？' });
  await expect(change).toContainText('1 条未发布的原剧场任务');
  await page.keyboard.press('Escape');
  await expect(change).toHaveCount(0);
  await page.getByRole('button', { name: '保存频道配置' }).click();
  await change.getByRole('button', { name: '继续切换' }).click();
  await expect(page.getByText('频道配置已保存。')).toBeVisible();
  await page.getByRole('button', { name: '任务工作台', exact: true }).click();
  await expect(page.getByRole('button', { name: '自动批次准备' })).toBeVisible();
  await expect(page.getByRole('button', { name: '去资源库选片' })).toBeVisible();
  for (const text of ['导入本地视频', '添加视频链接', '任务来源']) {
    await expect(page.getByText(text, { exact: true })).toHaveCount(0);
  }
  await page.screenshot({ path: info.outputPath('resource-only-workbench@2x.png') });
  await page.getByRole('button', { name: /^(编辑|详情)$/ }).click();
  await expect(page.getByLabel('视频简介')).toHaveAttribute('rows', '6');
  const expected = Buffer.byteLength('她看見了那封信。\n\n#劇情反轉');
  await expect(page.locator('#job-description-count')).toHaveText(`${expected} / 5000 字节`);
  await expect(page.getByRole('region', { name: '原片信息' })).toBeVisible();
  await expect(page.getByRole('region', { name: 'AI 爆款成品' })).toContainText('已生成');
  await expect(page.getByRole('button', { name: '重新 AI 生成素材', exact: true })).toHaveCount(0);
  await expect(
    page
      .locator('.quick-sheet-footer')
      .getByRole('button', { name: /一键处理并发布|发布到 YouTube/ }),
  ).toBeVisible();
  await page.screenshot({ path: info.outputPath('task-publication-detail@2x.png') });
  for (const text of ['沿用原素材', '视频取帧', '频道文案模板', '预览拼接文案']) {
    await expect(page.getByText(text, { exact: true })).toHaveCount(0);
  }
});

test('整组保存失败时剧场、受众、前缀和自动规则均不生效，原草稿可重试', async ({ page }) => {
  await open(page);
  await chooseOption(page.getByLabel('内容剧场', { exact: true }), 'en');
  await chooseOption(page.getByLabel('儿童内容', { exact: true }), 'kids');
  await chooseOption(page.getByLabel('标题前缀', { exact: true }), '[FULL DRAMA]');
  const target = page.getByRole('spinbutton', { name: '每日目标', exact: true });
  await target.fill('23');
  const save = page.getByRole('button', { name: '保存频道配置' });
  await page.evaluate(() => Reflect.set(window, '__failChannelPolicySave', true));
  await save.click();
  await expect(page.getByRole('alert')).toContainText('合成频道配置保存失败');
  const persisted = () =>
    page.evaluate(() => {
      const s = window.__publisherTest!.snapshot;
      return [
        s.settings?.channel_theater?.theater,
        s.settings?.channel_audience?.audience,
        s.automation?.config.channels[0]?.target ?? null,
        sessionStorage.getItem('channel-policy-test-profiles'),
      ];
    });
  expect(await persisted()).toEqual(['zh', 'general', null, null]);
  await expect(target).toHaveValue('23');
  await expectChoice(page.getByLabel('标题前缀', { exact: true }), '[FULL DRAMA]');
  await page.evaluate(() => Reflect.set(window, '__failChannelPolicySave', false));
  await save.click();
  await expect(save).toBeDisabled();
  expect(await persisted()).toEqual(['en', 'kids', 23, expect.stringContaining('[FULL DRAMA]')]);
});
