import { test, expect, type Page } from '@playwright/test';
import { createHash } from 'node:crypto';
import { fileURLToPath } from 'node:url';
import { installBridge } from './bridge';
const origin = 'https://platform.example.test';
const account = 'synthetic-owner';
const profile = createHash('sha256')
  .update(JSON.stringify([origin, 'publisher', account]))
  .digest('hex');
declare global {
  interface Window {
    __v060Release?: () => void;
  }
}
async function install(page: Page, branding = false) {
  await installBridge(page, true, (s) => {
    s.account.profile_key = profile;
    s.workspace_features.push('account_services_v060');
    if (branding && s.settings)
      s.settings.channel_branding = {
        id: 'a'.repeat(32),
        name: '原频道',
        style: '原风格',
        output_dir: s.settings.output_dir,
        requests: {},
        state: 'ready',
        asset: 'both',
        active_asset: '',
        started_at: 0,
        message: '',
        avatar_path: 'avatar.jpg',
        banner_path: 'banner.jpg',
        banner_needs_refresh: false,
        banner_local_revision: 'old',
      };
  });
  const fixture =
    '/@fs/' +
    fileURLToPath(new URL('./legacy-records.fixture.html', import.meta.url)).replaceAll('\\', '/');
  await page.goto(branding ? '/' : fixture);
  await page.evaluate(
    ({ origin, account }) => {
      const bridge: unknown = Reflect.get(window, '__TAURI_INTERNALS__');
      if (!bridge || typeof bridge !== 'object') throw new Error('Missing bridge');
      const invoke: unknown = Reflect.get(bridge, 'invoke');
      if (typeof invoke !== 'function') throw new Error('Missing invoke');
      const owner = { origin, product_id: 'publisher', account_id: account };
      let ledgerPage = 0;
      Reflect.set(
        bridge,
        'invoke',
        async (command: string, args: Record<string, unknown> = {}): Promise<unknown> => {
          if (!['platform_billing', 'platform_commerce'].includes(command)) {
            return Reflect.apply(invoke, bridge, [command, args]);
          }
          const state = window.__publisherTest!;
          state.calls.push({ command, args });
          if (command === 'platform_billing') {
            const kind = args.kind;
            if (kind === 'summary')
              return {
                owner,
                kind,
                data: {
                  billingVersion: 1,
                  productId: 'publisher',
                  availableCredits: 10,
                  heldCredits: 0,
                  spentCredits: 0,
                  version: 1,
                  billingMode: 'trial',
                  operatorExempt: false,
                  canRecharge: false,
                },
              };
            if (kind === 'ledger') {
              ledgerPage++;
              return {
                owner,
                kind,
                data: {
                  billingVersion: 1,
                  productId: 'publisher',
                  entries: [
                    {
                      createdAt: '2026-10-30T00:00:00Z',
                      kind: 'adjustment',
                      availableDelta: 1,
                      heldDelta: 0,
                      spentDelta: 0,
                      availableAfter: 10,
                      heldAfter: 0,
                      spentAfter: 0,
                      version: ledgerPage === 1 ? 10 : 9,
                    },
                  ],
                  nextBeforeVersion: ledgerPage === 1 ? 10 : null,
                },
              };
            }
            return {
              owner,
              kind: 'history',
              data: {
                billingVersion: 1,
                productId: 'publisher',
                requests: [
                  {
                    createdAt: '2026-10-30T00:00:00Z',
                    requestId: 'original-request',
                    operation: 'cover',
                    state: 'unknown',
                    mode: 'unpriced',
                    chargedCredits: 0,
                    quotedCredits: null,
                    usage: { totalTokens: null },
                  },
                ],
                nextBeforeRequestId: null,
              },
            };
          }
          const row = {
            id: 'owned-order',
            source: 'business',
            productId: 'publisher',
            priceVersionId: 'v1',
            catalogVersionId: 'v1',
            optionId: 'small',
            credits: 17,
            amountMinor: 2345,
            currency: 'CNY',
            paymentState: 'paid',
            creditState: 'applied',
            createdAt: '2026-10-30T00:00:00Z',
            expiresAt: '2026-10-30T00:30:00Z',
            paidAt: '2026-10-30T00:01:00Z',
            ledgerId: 'original-ledger',
            diagnosticCode: null,
            canPay: false,
          };
          return args.kind === 'orders'
            ? {
                owner,
                kind: 'orders',
                data: {
                  productId: 'publisher',
                  accountId: account,
                  orders: [row],
                  nextBefore: null,
                },
              }
            : {
                owner,
                kind: 'order',
                data: {
                  productId: 'publisher',
                  accountId: account,
                  order: row,
                  refunds: [],
                  legacyRefundRecordsAvailable: false,
                },
              };
        },
      );
    },
    { origin, account },
  );
}
test('retained V0.6 compatibility view uses current identity bounded pagination unknown usage and common detail dialog', async ({
  page,
}, info) => {
  const errors: string[] = [];
  page.on('pageerror', (e) => errors.push(e.message));
  await install(page);
  const records = page.getByRole('region', { name: '积分与业务记录' });
  await expect(records).toContainText('当前软件账号的平台业务记录');
  await expect(records).toContainText('外部 API 的调用与用量请到对应服务查看');
  await records.getByRole('button', { name: '刷新业务记录' }).click();
  await expect(records).toContainText('总用量 未提供');
  await expect(records).toContainText('结果待确认');
  await expect(records).toContainText('积分试算');
  await records.getByRole('button', { name: '积分流水', exact: true }).click();
  await records.getByRole('button', { name: '加载更多记录' }).click();
  await expect(records.locator('article')).toHaveCount(2);
  await expect(records.getByRole('button', { name: '加载更多记录' })).toBeDisabled();
  expect(
    await page.evaluate(() =>
      window.__publisherTest?.calls.find(
        (c) => c.command === 'platform_billing' && JSON.stringify(c.args).includes('"cursor":10'),
      ),
    ),
  ).toBeTruthy();
  await records.getByRole('button', { name: '业务订单', exact: true }).click();
  await records.getByRole('button', { name: '查看订单与退款' }).click();
  const dialog = page.getByRole('dialog', { name: '订单与退款' });
  await expect(dialog).toContainText('¥23.45');
  await expect(dialog).toContainText('暂无原单退款记录');
  await page.keyboard.press('Escape');
  await expect(dialog).toHaveCount(0);
  await expect(records.getByRole('button', { name: '查看订单与退款' })).toBeFocused();
  for (const theme of ['light', 'dark'] as const) {
    await page.emulateMedia({ colorScheme: theme, reducedMotion: 'reduce' });
    for (const width of [960, 1440]) {
      await page.setViewportSize({ width, height: 900 });
      expect(
        await page
          .locator('.legacy-records-fixture')
          .evaluate((e) => e.scrollWidth <= e.clientWidth + 1),
      ).toBe(true);
      await page.screenshot({ path: info.outputPath(`records-${theme}-${width}.png`) });
    }
  }
  expect(errors).toEqual([]);
});
test('V0.6 AI keeps the Key plus License contract', async ({ page }) => {
  await install(page, true);
  await page.getByRole('button', { name: '服务连接', exact: true }).click();
  await expect(page.getByLabel('访问密钥', { exact: true })).toBeVisible();
  await expect(page.getByRole('region', { name: 'AI 服务配置与诊断' })).toContainText(
    '同时需要有效的软件发布授权',
  );
  await expect(page.getByRole('button', { name: '连接软件账号 AI', exact: true })).toHaveCount(0);
  await expect(page.getByLabel('接入方式').locator('option[value="platform"]')).toHaveCount(0);
  expect(
    await page.evaluate(() =>
      window.__publisherTest!.calls.filter((c) =>
        ['generate_branding', 'run_job'].includes(c.command),
      ),
    ),
  ).toEqual([]);
});
test('V0.6 unknown owner is rejected and unavailable commerce remains an explicit error', async ({
  page,
}) => {
  await install(page);
  await page.evaluate(() => {
    const bridge: unknown = Reflect.get(window, '__TAURI_INTERNALS__');
    if (!bridge || typeof bridge !== 'object') throw new Error('Missing bridge');
    const invoke: unknown = Reflect.get(bridge, 'invoke');
    if (typeof invoke !== 'function') throw new Error('Missing invoke');
    let foreign = true;
    Reflect.set(
      bridge,
      'invoke',
      async (command: string, args: Record<string, unknown> = {}): Promise<unknown> => {
        if (command === 'platform_commerce') {
          foreign = false;
          throw { code: 'PRODUCT_COMMERCE_DISABLED', message: '平台尚未开启业务订单查询。' };
        }
        const value: unknown = structuredClone(
          await Reflect.apply(invoke, bridge, [command, args]),
        );
        if (
          foreign &&
          command === 'platform_billing' &&
          typeof value === 'object' &&
          value !== null &&
          'owner' in value &&
          typeof value.owner === 'object' &&
          value.owner !== null
        )
          Object.assign(value.owner, { account_id: 'foreign-owner' });
        return value;
      },
    );
  });
  const records = page.getByRole('region', { name: '积分与业务记录' });
  await records.getByRole('button', { name: '刷新业务记录' }).click();
  await expect(records.getByRole('alert')).toContainText('记录与当前账号不匹配');
  await expect(records.locator('article')).toHaveCount(0);
  await records.getByRole('button', { name: '业务订单', exact: true }).click();
  await expect(records.getByRole('alert')).toContainText('平台尚未开启业务订单查询');
  await records.getByRole('button', { name: 'AI 生成记录', exact: true }).click();
  await records.getByRole('button', { name: '刷新业务记录' }).click();
  await expect(records).toContainText('original-request');
  await expect(records.getByRole('alert')).toHaveCount(0);
});
test('V0.6 closing a waiting order ignores its late result and keeps keyboard focus', async ({
  page,
}) => {
  await install(page);
  await page.getByRole('button', { name: '业务订单', exact: true }).click();
  await page.evaluate(() => {
    const bridge: unknown = Reflect.get(window, '__TAURI_INTERNALS__');
    if (!bridge || typeof bridge !== 'object') throw new Error('Missing bridge');
    const invoke: unknown = Reflect.get(bridge, 'invoke');
    if (typeof invoke !== 'function') throw new Error('Missing invoke');
    Reflect.set(
      bridge,
      'invoke',
      async (command: string, args: Record<string, unknown> = {}): Promise<unknown> => {
        const result: unknown = await Reflect.apply(invoke, bridge, [command, args]);
        if (command === 'platform_commerce' && args.kind === 'order')
          await new Promise<void>((resolve) => {
            window.__v060Release = resolve;
          });
        return result;
      },
    );
  });
  const trigger = page.getByRole('button', { name: '查看订单与退款' });
  await trigger.click();
  const dialog = page.getByRole('dialog', { name: '订单与退款' });
  await expect(dialog).toContainText('正在读取当前账号');
  await expect.poll(() => page.evaluate(() => typeof window.__v060Release)).toBe('function');
  await page.keyboard.press('Escape');
  await expect(dialog).toHaveCount(0);
  await expect(trigger).toBeFocused();
  await page.evaluate(() => window.__v060Release?.());
  await expect(dialog).toHaveCount(0);
  await expect(trigger).toBeFocused();
  await page.evaluate(() => {
    delete window.__v060Release;
  });
  await trigger.click();
  await expect(dialog).toContainText('正在读取当前账号');
  await expect.poll(() => page.evaluate(() => typeof window.__v060Release)).toBe('function');
  await page.evaluate(() => {
    const account = window.__publisherTest!.snapshot.account;
    account.profile_key = 'new-profile';
    account.account = { id: 'second-owner', email: 'second@example.test' };
  });
  await expect(page.getByLabel('当前测试账号')).toContainText('second@example.test');
  await expect(dialog).toHaveCount(0);
  await page.evaluate(() => window.__v060Release?.());
  await expect(page.locator('.account-record-list article')).toHaveCount(0);
  await expect(dialog).toHaveCount(0);
});
test('V0.6 changing the software profile discards in-memory records and late billing', async ({
  page,
}) => {
  await install(page);
  await page.evaluate(() => {
    const bridge: unknown = Reflect.get(window, '__TAURI_INTERNALS__');
    if (!bridge || typeof bridge !== 'object') throw new Error('Missing bridge');
    const invoke: unknown = Reflect.get(bridge, 'invoke');
    if (typeof invoke !== 'function') throw new Error('Missing invoke');
    Reflect.set(
      bridge,
      'invoke',
      async (command: string, args: Record<string, unknown> = {}): Promise<unknown> => {
        const result: unknown = await Reflect.apply(invoke, bridge, [command, args]);
        if (command === 'platform_billing' && args.kind === 'summary')
          await new Promise<void>((resolve) => {
            window.__v060Release = resolve;
          });
        return result;
      },
    );
  });
  await page.getByRole('button', { name: '刷新业务记录' }).click();
  await expect.poll(() => page.evaluate(() => typeof window.__v060Release)).toBe('function');
  await page.evaluate(() => {
    const account = window.__publisherTest!.snapshot.account;
    account.profile_key = 'new-profile';
    account.account = { id: 'second-owner', email: 'second@example.test' };
  });
  await expect(page.getByLabel('当前测试账号')).toContainText('second@example.test');
  await expect(page.getByRole('region', { name: '积分与业务记录' })).toBeVisible();
  await page.evaluate(() => window.__v060Release?.());
  await expect(page.locator('.account-record-list article')).toHaveCount(0);
  await expect(page.locator('.account-metrics')).toHaveCount(0);
});
