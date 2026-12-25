import { test, expect, type Page } from '@playwright/test';
import { createHash } from 'node:crypto';
import { installBridge } from './bridge';
import { chooseOption } from '../controls';
test.use({ timezoneId: 'Asia/Shanghai' });
test('生成页已卸载且忙态未被采样时，最终生成记录仍刷新积分', async ({ page }) => {
  await install(page);
  await expect(page.getByRole('region', { name: '积分概览' })).toContainText('120');
  await mode(page, 'wallet-777');
  await page.evaluate(() => {
    const snapshot = window.__publisherTest?.snapshot;
    if (!snapshot?.settings) throw Error('snapshot settings');
    // The terminal diagnostic survives a missed busy transition and an unmounted initiator.
    snapshot.settings.ai_last_generation = {
      step: 'channel_text',
      state: 'succeeded',
      code: '',
      at: Date.now(),
    };
  });
  await expect(page.getByRole('region', { name: '积分概览' })).toContainText('777');
});
const origin = 'https://platform.example.test',
  account = 'synthetic-owner';
const profile = createHash('sha256')
  .update(JSON.stringify([origin, 'publisher', account]))
  .digest('hex');
async function install(page: Page, ready = false, workspaceReady = true) {
  await installBridge(page, true, (s) => {
    s.account.profile_key = profile;
    s.workspace_ready = workspaceReady;
    if (!workspaceReady) {
      s.settings = null;
      if (s.account.access) {
        s.account.access.canStart = false;
        s.account.access.state = 'active';
        s.account.access.expiresAt = '2000-01-01T00:00:00Z';
      }
    }
    s.workspace_features.push('account_services_v060', 'publisher_billing_center_v1');
  });
  await page.goto('/');
  await page.evaluate(
    ({ origin, account, ready, workspaceReady }) => {
      const bridge: unknown = Reflect.get(window, '__TAURI_INTERNALS__');
      if (!bridge || typeof bridge !== 'object') throw new Error('bridge absent');
      const invoke: unknown = Reflect.get(bridge, 'invoke');
      if (typeof invoke !== 'function') throw new Error('invoke absent');
      const owner = { origin, product_id: 'publisher', account_id: account },
        at = '2026-11-04T08:00:00Z';
      let confirmed: string | null = null;
      const tariff = {
        version: 'prices-one',
        mode: 'trial',
        prices: { title: 5, cover: 0, avatar: null, banner: 10 },
        quoteTtlSeconds: 120,
        managedAiBase: origin + '/ai/v1',
        billingBase: '/api/v5/products/publisher/billing',
        requiresDedicatedKey: false,
        giftFirst: true,
      };
      const wallet = {
        availableCredits: 120,
        heldCredits: 0,
        spentCredits: 0,
        version: 2,
        giftCredits: 20,
        paidCredits: 100,
        legacyCredits: 0,
        fetchedAt: at,
      };
      const empty = { items: [], nextCursor: null };
      const packages = {
        available: ready,
        reason: ready ? '' : '付款暂未开放。',
        priceVersion: tariff.version,
        items: [
          {
            id: 'basic',
            name: '基础套餐',
            amountMinor: 1000,
            baseCredits: 100,
            bonusCredits: 20,
            totalCredits: 120,
            enabled: true,
            currency: 'CNY',
          },
        ],
      };
      const ledger = {
        items: [
          {
            id: 'gift-one',
            category: 'manual_gift',
            kind: 'adjustment',
            delta: 20,
            balanceBefore: 100,
            balanceAfter: 120,
            availableDelta: 20,
            availableAfter: 120,
            heldDelta: 0,
            heldAfter: 0,
            spentDelta: 0,
            spentAfter: 0,
            walletVersion: 2,
            description: '管理员赠送，用于试用',
            createdAt: at,
            taskId: null,
            operation: null,
            orderId: null,
            reversalOf: null,
          },
        ],
        nextCursor: null,
      };
      Reflect.set(bridge, 'invoke', async (command: string, args: Record<string, unknown> = {}) => {
        if (command !== 'publisher_billing') return Reflect.apply(invoke, bridge, [command, args]);
        window.__publisherTest?.calls.push({ command, args });
        const c = args.command;
        if (!c || typeof c !== 'object') throw new Error('bad command');
        const action = Reflect.get(c, 'action');
        const mode: unknown = Reflect.get(window, '__billingMode');
        if (mode === 'balance-one' || mode === 'balance-six') {
          const spent = mode === 'balance-one' ? 1 : 6;
          if (action === 'wallet')
            return {
              owner,
              kind: 'wallet',
              data: {
                ...wallet,
                availableCredits: 1000 - spent,
                giftCredits: 1000 - spent,
                paidCredits: 0,
                spentCredits: spent,
                version: spent,
              },
            };
          if (action === 'ledger')
            return {
              owner,
              kind: 'ledger',
              data: {
                items: (spent === 1 ? [1] : [1, 5]).map((value, index) => ({
                  ...ledger.items[0],
                  id: 'settled-' + index,
                  category: 'ai_charge',
                  kind: 'settlement',
                  delta: -value,
                  balanceBefore: index === 0 ? 1000 : 999,
                  balanceAfter: index === 0 ? 999 : 994,
                  availableDelta: 0,
                  availableAfter: index === 0 ? 999 : 994,
                  spentDelta: value,
                  spentAfter: index === 0 ? 1 : 6,
                  walletVersion: index === 0 ? 1 : 6,
                  createdAt: typeof Reflect.get(c, 'to') === 'string' ? Reflect.get(c, 'to') : at,
                })),
                nextCursor: null,
              },
            };
        }
        if (
          ['paged-records', 'paged-failure', 'paged-short'].includes(mode) &&
          ['ledger', 'history', 'orders'].includes(String(action)) &&
          !Reflect.get(c, 'from')
        ) {
          const cursorValue = Reflect.get(c, 'cursor');
          const offset =
            mode === 'paged-short'
              ? Number(String(cursorValue ?? 'page-0').slice(5))
              : cursorValue === 'page-20'
                ? 20
                : 0;
          if (offset && mode === 'paged-failure')
            throw { code: 'offline', message: '下一页读取失败，请重试。' };
          const length = mode === 'paged-short' ? Math.min(3, 26 - offset) : offset ? 6 : 20;
          const items = Array.from({ length }, (_, i) => {
            const number = String(offset + i + 1).padStart(2, '0');
            if (action === 'ledger')
              return {
                ...ledger.items[0],
                id: 'entry-' + number,
                description: '合成流水 ' + number,
              };
            if (action === 'history')
              return {
                requestId: 'request-' + number,
                taskId: 'task-' + number,
                operation: 'title',
                phase: 'asset',
                priceVersion: 'prices-one',
                state: 'succeeded',
                mode: 'live',
                quotedCredits: 1,
                chargedCredits: 1,
                resultAvailable: true,
                errorCode: null,
                usage: { inputTokens: 10, outputTokens: 10, totalTokens: 20 },
                createdAt: at,
              };
            return {
              id: 'order-' + number,
              optionId: 'basic',
              priceVersion: 'prices-one',
              currency: 'CNY',
              amountMinor: 1000,
              baseCredits: 100,
              bonusCredits: 20,
              totalCredits: 120,
              paymentState: 'paid',
              creditState: 'applied',
              createdAt: at,
              expiresAt: '2099-01-01T00:00:00Z',
              paidAt: at,
              ledgerId: null,
              diagnosticCode: null,
              canPay: false,
            };
          });
          return {
            owner,
            kind: action,
            data: {
              items,
              nextCursor:
                mode === 'paged-short'
                  ? offset + length < 26
                    ? 'page-' + (offset + length)
                    : null
                  : offset
                    ? null
                    : 'page-20',
            },
          };
        }
        if (action === 'wallet' && mode === 'wallet-error')
          throw { code: 'offline', message: '钱包连接失败，请重试。' };
        if (action === 'refresh' && mode === 'refresh-error')
          throw { code: 'offline', message: '原订单核对失败，请重试。' };
        if (action === 'ledger' && mode === 'ledger-delay')
          await new Promise<void>((resolve) => Reflect.set(window, '__billingRelease', resolve));
        if (action === 'ledger' && mode === 'chart' && Reflect.get(c, 'from'))
          return {
            owner,
            kind: 'ledger',
            data: {
              items: [
                {
                  ...ledger.items[0],
                  id: 'settled-one',
                  category: 'ai_charge',
                  spentDelta: 25,
                  availableDelta: 0,
                  createdAt: typeof Reflect.get(c, 'to') === 'string' ? Reflect.get(c, 'to') : at,
                },
                {
                  ...ledger.items[0],
                  id: 'topup-one',
                  category: 'recharge',
                  spentDelta: 0,
                  availableDelta: 120,
                  createdAt: typeof Reflect.get(c, 'to') === 'string' ? Reflect.get(c, 'to') : at,
                },
              ],
              nextCursor: null,
            },
          };
        if (action === 'ledger' && mode === 'pages')
          return { owner, kind: 'ledger', data: { items: ledger.items, nextCursor: 'cursor-one' } };
        if (action === 'create' && mode === 'changed')
          throw { code: 'PRODUCT_VERSION_CHANGED', message: '价格已更新，请重新核对并确认。' };
        if (
          action === 'orders' ||
          action === 'get' ||
          action === 'by_key' ||
          action === 'refresh' ||
          (action === 'create' && mode === 'created')
        ) {
          const order = {
            id: 'order-one',
            optionId: 'basic',
            priceVersion: 'prices-one',
            currency: 'CNY',
            amountMinor: 1000,
            baseCredits: 100,
            bonusCredits: 20,
            totalCredits: 120,
            paymentState: 'paid',
            creditState: 'pending',
            createdAt: at,
            expiresAt: '2099-01-01T00:00:00Z',
            paidAt: at,
            ledgerId: null,
            diagnosticCode: null,
            canPay: false,
          };
          if (action === 'get' && mode === 'order-delay')
            await new Promise<void>((resolve) => Reflect.set(window, '__billingRelease', resolve));
          if (mode === 'orders' || mode === 'order-delay' || mode === 'created')
            return {
              owner,
              kind: action === 'orders' ? 'orders' : 'order',
              data: action === 'orders' ? { items: [order], nextCursor: null } : order,
            };
        }
        if (action === 'config')
          return {
            owner,
            kind: 'config',
            data:
              mode === 'price-v2'
                ? { ...tariff, version: 'prices-two', prices: { ...tariff.prices, title: 9 } }
                : tariff,
          };
        if (action === 'wallet')
          return {
            owner,
            kind: 'wallet',
            data:
              mode === 'wallet-777'
                ? { ...wallet, availableCredits: 777, giftCredits: 677 }
                : wallet,
          };
        if (action === 'packages')
          return {
            owner,
            kind: 'packages',
            data:
              mode === 'paged-packages'
                ? {
                    ...packages,
                    items: Array.from({ length: 14 }, (_, i) => ({
                      ...packages.items[0],
                      id: 'pack-' + i,
                      name: '合成套餐 ' + (i + 1),
                    })),
                  }
                : packages,
          };
        if (action === 'consent')
          return {
            owner,
            kind: 'consent',
            data: { available: workspaceReady, confirmedVersion: confirmed },
          };
        if (action === 'orders' || action === 'history')
          return { owner, kind: action, data: empty };
        if (action === 'tariff')
          return { owner, kind: 'tariff', data: { tariff, confirmedVersion: confirmed } };
        if (action === 'view')
          return {
            owner,
            kind: 'view',
            data: {
              tariff,
              wallet,
              ledger,
              packages,
              orders: empty,
              history: empty,
              confirmedVersion: confirmed,
            },
          };
        if (action === 'confirm') {
          confirmed = tariff.version;
          return { owner, kind: 'confirmed', data: { version: confirmed } };
        }
        if (action === 'ledger') return { owner, kind: 'ledger', data: ledger };
        if (action === 'create')
          throw { code: 'timeout', message: '创建结果待核对，请沿原编号查询。' };
        throw new Error('unexpected action ' + action);
      });
    },
    { origin, account, ready, workspaceReady },
  );
  await page.getByRole('button', { name: '积分中心', exact: true }).click();
  await expect(page.getByRole('heading', { name: '积分中心', exact: true })).toBeVisible();
}
test('wallet clearly separates gifted, paid, frozen and unconfigured/free prices without enabling payment', async ({
  page,
}) => {
  await install(page);
  const panel = page.getByRole('region', { name: '发布积分与充值' });
  await expect(panel).toContainText('赠送 · 优先使用');
  await expect(panel).toContainText('充值积分');
  await expect(panel.getByLabel('当前生成价格')).toContainText('免费');
  await expect(panel.getByLabel('当前生成价格')).toContainText('未配置');
  await expect(panel).toContainText('管理员赠送，用于试用');
  await expect(panel.getByRole('button', { name: /核对并确认价格|已确认此版本/ })).toHaveCount(0);
  await panel.getByRole('button', { name: '充值套餐', exact: true }).click();
  await expect(panel).toContainText('基础 100 + 赠送 20');
  await expect(panel.getByRole('button', { name: '付款暂未开放' })).toBeDisabled();
});
test('unknown order creation retains the confirmation and the original request across retry', async ({
  page,
}) => {
  await install(page, true);
  const panel = page.getByRole('region', { name: '发布积分与充值' });
  await panel.getByRole('button', { name: '充值套餐', exact: true }).click();
  await panel.getByRole('button', { name: '选择此套餐' }).click();
  const dialog = page.getByRole('dialog', { name: '确认充值套餐' });
  await dialog.getByRole('button', { name: '创建充值订单' }).click();
  await expect(dialog).toContainText('创建结果待核对');
  await dialog.getByRole('button', { name: '创建充值订单' }).click();
  const ids = await page.evaluate(() =>
    window.__publisherTest?.calls
      .filter((r) => r.command === 'publisher_billing')
      .flatMap((r) => {
        if (!r.args || typeof r.args !== 'object') return [];
        const c = Reflect.get(r.args, 'command');
        return c && typeof c === 'object' && Reflect.get(c, 'action') === 'create'
          ? [Reflect.get(c, 'request_id')]
          : [];
      }),
  );
  expect(ids).toHaveLength(2);
  expect(ids?.[0]).toBe(ids?.[1]);
  await expect(dialog).toBeVisible();
});
test('corrupt pending checkout blocks new purchasing while keeping the wallet readable', async ({
  page,
}) => {
  await page.addInitScript(
    (key) => localStorage.setItem(key, '{broken'),
    'publisher-checkout-v1:' + profile,
  );
  await install(page, true);
  const panel = page.getByRole('region', { name: '发布积分与充值' });
  await expect(panel).toContainText('已暂停新建充值');
  await panel.getByRole('button', { name: '充值套餐', exact: true }).click();
  await expect(panel.getByRole('button', { name: '选择此套餐' })).toBeDisabled();
});
async function countCalls(page: Page, action: string) {
  return page.evaluate(
    (action) =>
      window.__publisherTest?.calls.filter((row) => {
        const command: unknown =
          row.args && typeof row.args === 'object' ? Reflect.get(row.args, 'command') : null;
        return (
          row.command === 'publisher_billing' &&
          command &&
          typeof command === 'object' &&
          Reflect.get(command, 'action') === action
        );
      }).length ?? 0,
    action,
  );
}
test('points center keeps four current sections and never mounts or queries the old panel', async ({
  page,
}, info) => {
  const errors: string[] = [];
  page.on('pageerror', (error) => errors.push(error.message));
  await install(page);
  for (const name of ['积分明细', 'AI 生成记录', '充值套餐', '订单记录']) {
    await page.getByRole('button', { name, exact: true }).click();
    await expect(page.getByRole('button', { name, exact: true })).toHaveAttribute(
      'aria-pressed',
      'true',
    );
    await expect(page.getByRole('region', { name: '积分与业务记录' })).toHaveCount(0);
    await expect(page.getByText('历史记录', { exact: true })).toHaveCount(0);
    await expect(page.getByText(/较早记录可从历史入口/)).toHaveCount(0);
    await expect(page.locator('.publisher-billing-legacy')).toHaveCount(0);
  }
  await page.getByRole('button', { name: '刷新积分', exact: true }).click();
  await expect(page.getByText('暂无发布业务充值订单。')).toBeVisible();
  const legacy = await page.evaluate(() =>
    window.__publisherTest?.calls.filter((call) =>
      ['platform_billing', 'platform_commerce'].includes(call.command),
    ),
  );
  expect(legacy).toEqual([]);
  expect(errors).toEqual([]);
  await page.getByRole('region', { name: '发布业务记录' }).scrollIntoViewIfNeeded();
  await page.screenshot({ path: info.outputPath('points-without-legacy.png') });
});
async function mode(page: Page, value: string) {
  await page.evaluate((value) => Reflect.set(window, '__billingMode', value), value);
}
async function release(page: Page) {
  await page.evaluate(() => {
    const release: unknown = Reflect.get(window, '__billingRelease');
    if (typeof release !== 'function') throw new Error('No waiting billing request');
    release();
    Reflect.deleteProperty(window, '__billingRelease');
  });
}
test('expired publishing access and missing workspace still allow session-scoped accounting reads', async ({
  page,
}) => {
  await install(page, true, false);
  const panel = page.getByRole('region', { name: '发布积分与充值' });
  await expect(panel).toContainText('120');
  await expect(panel).toContainText('管理员赠送，用于试用');
  await expect(panel.getByLabel('当前生成价格')).toContainText('价格自动更新');
  await expect(panel.getByRole('button', { name: '核对并确认价格' })).toHaveCount(0);
  await panel.getByRole('button', { name: '充值套餐', exact: true }).click();
  await expect(panel.getByRole('button', { name: '选择此套餐' })).toBeDisabled();
  await page.getByRole('button', { name: '账号与授权', exact: true }).click();
  await expect(page.getByRole('region', { name: '发布积分与充值' })).toHaveCount(0);
});
test('wallet failure is local and retry retains the readable ledger and pricing', async ({
  page,
}) => {
  await install(page);
  await mode(page, 'wallet-error');
  await page.getByRole('button', { name: '刷新积分', exact: true }).click();
  const overview = page.getByRole('region', { name: '积分概览' });
  await expect(overview).toContainText('钱包连接失败');
  await expect(page.getByRole('region', { name: '发布业务记录' })).toContainText(
    '管理员赠送，用于试用',
  );
  await expect(page.getByRole('region', { name: '当前生成价格' })).toContainText('prices-one');
  await mode(page, '');
  await overview.getByRole('button', { name: '重试读取' }).click();
  await expect(overview).not.toContainText('钱包连接失败');
  await expect(overview).toContainText('120');
});
test('suspended business clears the previously readable center and gives an explicit reason', async ({
  page,
}) => {
  await install(page);
  await expect(page.getByRole('region', { name: '积分概览' })).toContainText('120');
  await page.evaluate(() => {
    const s = window.__publisherTest?.snapshot;
    if (s?.account.access) {
      s.account.access.state = 'suspended';
      s.account.access.canStart = false;
      s.workspace_ready = false;
    }
  });
  await expect(
    page.getByText('当前视频发布业务账号已停用，请联系管理员后重新同步账号状态。'),
  ).toBeVisible();
  await expect(page.getByRole('region', { name: '积分概览' })).toHaveCount(0);
  await expect(page.getByRole('button', { name: '刷新积分', exact: true })).toBeDisabled();
});
test('tabs load on demand and keep their records and scroll when returning from another page', async ({
  page,
}) => {
  await install(page);
  await expect(page.getByText('管理员赠送，用于试用')).toBeVisible();
  expect(await countCalls(page, 'packages')).toBe(0);
  expect(await countCalls(page, 'history')).toBe(0);
  await page.getByRole('button', { name: 'AI 生成记录', exact: true }).click();
  await expect.poll(() => countCalls(page, 'history')).toBe(1);
  await page.getByRole('button', { name: '积分明细', exact: true }).click();
  const before = await countCalls(page, 'ledger');
  const main = page.locator('main');
  await main.evaluate((el) => el.scrollTo({ top: 150 }));
  await expect.poll(() => main.evaluate((el) => el.scrollTop)).toBeGreaterThan(100);
  const top = await main.evaluate((el) => el.scrollTop);
  await page.getByRole('button', { name: '任务工作台', exact: true }).click();
  await page.getByRole('button', { name: '积分中心', exact: true }).click();
  await expect(page.getByRole('button', { name: '积分明细', exact: true })).toHaveAttribute(
    'aria-pressed',
    'true',
  );
  await expect.poll(() => main.evaluate((el) => el.scrollTop)).toBe(top);
  expect(await countCalls(page, 'ledger')).toBe(before);
});
test('cursor pages deduplicate records and stop a repeated cursor with a recovery action', async ({
  page,
}) => {
  await install(page);
  await mode(page, 'pages');
  await page.getByRole('button', { name: '刷新积分', exact: true }).click();
  const more = page.getByRole('button', { name: '下一页积分明细' });
  // Filling a short first page encounters the repeated cursor before navigation.
  await expect(page.getByText('分页位置重复，已保留记录，请刷新后继续。')).toBeVisible();
  await expect(page.locator('.account-record-list article')).toHaveCount(1);
  await expect(more).toBeDisabled();
});
test('latest ledger filter wins while an older request is waiting', async ({ page }) => {
  await install(page);
  const classification = page.getByRole('button', { name: '流水分类', exact: true });
  await mode(page, 'ledger-delay');
  await chooseOption(classification, 'manual_gift');
  await expect
    .poll(() => page.evaluate(() => typeof Reflect.get(window, '__billingRelease')))
    .toBe('function');
  await chooseOption(classification, 'compensation');
  await mode(page, '');
  await release(page);
  await expect(page.getByText('管理员赠送，用于试用')).toBeVisible();
  const categories = await page.evaluate(() =>
    window.__publisherTest?.calls
      .filter((c) => c.command === 'publisher_billing')
      .flatMap((c) => {
        const command: unknown =
          c.args && typeof c.args === 'object' ? Reflect.get(c.args, 'command') : null;
        return command && typeof command === 'object' && Reflect.get(command, 'action') === 'ledger'
          ? [Reflect.get(command, 'category')]
          : [];
      }),
  );
  expect(categories?.slice(-2)).toEqual(['manual_gift', 'compensation']);
});
test('civil date filters include both full local days and invalid ranges never start another read', async ({
  page,
}) => {
  await install(page);
  const fillDate = async (label: string, year: string, month: string, day: string) => {
    const group = page.getByRole('group', { name: label, exact: true });
    await group.getByRole('spinbutton', { name: /^年,/ }).fill(year);
    await group.getByRole('spinbutton', { name: /^月,/ }).fill(month);
    await group.getByRole('spinbutton', { name: /^日,/ }).fill(day);
    await group.getByRole('spinbutton', { name: /^日,/ }).press('Tab');
  };
  await fillDate('开始日期', '2026', '11', '4');
  await fillDate('结束日期', '2026', '11', '5');
  await expect
    .poll(() =>
      page.evaluate(() =>
        window.__publisherTest?.calls
          .filter((c) => c.command === 'publisher_billing')
          .flatMap((c) => {
            const command: unknown =
              c.args && typeof c.args === 'object' ? Reflect.get(c.args, 'command') : null;
            return command &&
              typeof command === 'object' &&
              Reflect.get(command, 'action') === 'ledger'
              ? [Reflect.get(command, 'to')]
              : [];
          })
          .at(-1),
      ),
    )
    .toBe('2026-11-05T15:59:59.999Z');
  const last = await page.evaluate(() =>
    window.__publisherTest?.calls
      .filter((c) => c.command === 'publisher_billing')
      .flatMap((c) => {
        const command: unknown =
          c.args && typeof c.args === 'object' ? Reflect.get(c.args, 'command') : null;
        return command && typeof command === 'object' && Reflect.get(command, 'action') === 'ledger'
          ? [command]
          : [];
      })
      .at(-1),
  );
  expect(last).toMatchObject({
    from: '2026-11-03T16:00:00.000Z',
    to: '2026-11-05T15:59:59.999Z',
    cursor: null,
  });
  const count = await countCalls(page, 'ledger');
  await fillDate('结束日期', '2026', '11', '3');
  await expect(page.getByText('开始日期不能晚于结束日期。').first()).toBeVisible();
  expect(await countCalls(page, 'ledger')).toBe(count);
});
test('same-account new session discards replies already inside asynchronous fingerprint validation', async ({
  page,
}) => {
  await install(page);
  await expect(page.getByRole('region', { name: '积分概览' })).toContainText('120');
  await page.evaluate(() => {
    const original = crypto.subtle.digest.bind(crypto.subtle);
    const waiters: (() => void)[] = [];
    let paused = true;
    crypto.subtle.digest = async (...args) => {
      const value = await original(...args);
      if (paused)
        await new Promise<void>((resolve) => {
          waiters.push(resolve);
          Reflect.set(window, '__billingHashCount', waiters.length);
        });
      return value;
    };
    Reflect.set(window, '__billingHashRelease', () => {
      paused = false;
      crypto.subtle.digest = original;
      waiters.forEach((resolve) => resolve());
    });
  });
  const before = await countCalls(page, 'wallet');
  await page.getByRole('button', { name: '刷新积分', exact: true }).click();
  await expect
    .poll(() => page.evaluate(() => Number(Reflect.get(window, '__billingHashCount'))))
    .toBeGreaterThan(0);
  await mode(page, 'wallet-777');
  await page.evaluate(() => {
    if (window.__publisherTest)
      window.__publisherTest.snapshot.account.session_scope = 'session-two';
  });
  await expect.poll(() => countCalls(page, 'wallet')).toBeGreaterThan(before + 1);
  await page.evaluate(() => {
    const release: unknown = Reflect.get(window, '__billingHashRelease');
    if (typeof release === 'function') release();
  });
  await expect(page.getByRole('region', { name: '积分概览' })).toContainText('777');
  await expect(page.getByRole('region', { name: '积分概览' })).not.toContainText('120');
});
test('checkout persistence failure never sends create and a definite refusal releases the original intent', async ({
  page,
}) => {
  await install(page, true);
  await page.getByRole('button', { name: '充值套餐', exact: true }).click();
  await page.getByRole('button', { name: '选择此套餐' }).click();
  await page.evaluate(() => {
    const original = Storage.prototype.setItem;
    Reflect.set(window, '__restoreBillingStorage', () => {
      Storage.prototype.setItem = original;
    });
    Storage.prototype.setItem = function (key, value) {
      if (key.startsWith('publisher-checkout')) throw new Error('synthetic storage failure');
      original.call(this, key, value);
    };
  });
  const dialog = page.getByRole('dialog', { name: '确认充值套餐' });
  await dialog.getByRole('button', { name: '创建充值订单' }).click();
  await expect(dialog).toContainText('尚未创建订单');
  expect(await countCalls(page, 'create')).toBe(0);
  await page.evaluate(() => {
    const restore: unknown = Reflect.get(window, '__restoreBillingStorage');
    if (typeof restore === 'function') restore();
  });
  await dialog.getByRole('button', { name: '取消' }).click();
  await page.getByRole('button', { name: '重试读取本机充值记录' }).click();
  await mode(page, 'changed');
  await page.getByRole('button', { name: '选择此套餐' }).click();
  await dialog.getByRole('button', { name: '创建充值订单' }).click();
  await expect(dialog).toContainText('价格已更新');
  expect(
    await page.evaluate((key) => localStorage.getItem(key), 'publisher-checkout-v1:' + profile),
  ).toBeNull();
  await dialog.getByRole('button', { name: '取消' }).click();
  await expect(page.getByRole('button', { name: '选择此套餐' })).toBeEnabled();
});
test('paid but uncredited order stays explicit and closing a delayed query ignores its result', async ({
  page,
}) => {
  await install(page, true);
  await mode(page, 'orders');
  await page.getByRole('button', { name: '订单记录', exact: true }).click();
  await expect(page.getByText('已付款 · 待到账')).toBeVisible();
  await page.getByRole('button', { name: '核对原订单', exact: true }).click();
  const dialog = page.getByRole('dialog', { name: '发布充值订单' });
  await expect(dialog).toContainText('付款已确认，积分仍在核对到账');
  await mode(page, 'refresh-error');
  await dialog.getByRole('button', { name: '查询付款与到账' }).click();
  await expect(dialog).toContainText('原订单核对失败');
  await expect(dialog).toContainText('order-one');
  await expect(dialog.getByRole('button', { name: '查询付款与到账' })).toBeEnabled();
  await page.keyboard.press('Escape');
  await expect(dialog).toHaveCount(0);
  await mode(page, 'order-delay');
  await page.getByRole('button', { name: '核对原订单', exact: true }).click();
  await expect
    .poll(() => page.evaluate(() => typeof Reflect.get(window, '__billingRelease')))
    .toBe('function');
  await page.keyboard.press('Escape');
  await expect(page.getByRole('button', { name: '核对原订单', exact: true })).toBeFocused();
  await release(page);
  await expect(dialog).toHaveCount(0);
});
test('failure clearing an accepted checkout keeps one recoverable dialog and the original intent', async ({
  page,
}) => {
  await install(page, true);
  await mode(page, 'created');
  await page.getByRole('button', { name: '充值套餐', exact: true }).click();
  await page.getByRole('button', { name: '选择此套餐' }).click();
  await page.evaluate(() => {
    const original = Storage.prototype.removeItem;
    Reflect.set(window, '__restoreBillingRemoval', () => {
      Storage.prototype.removeItem = original;
    });
    Storage.prototype.removeItem = function (key) {
      if (key.startsWith('publisher-checkout')) throw new Error('synthetic cleanup failure');
      original.call(this, key);
    };
  });
  const dialog = page.getByRole('dialog', { name: '确认充值套餐' });
  await dialog.getByRole('button', { name: '创建充值订单' }).click();
  await expect(dialog).toContainText('本机充值记录未能更新');
  await expect(page.getByRole('dialog')).toHaveCount(1);
  expect(
    await page.evaluate((key) => localStorage.getItem(key), 'publisher-checkout-v1:' + profile),
  ).not.toBeNull();
  await dialog.getByRole('button', { name: '取消', exact: true }).click();
  await page.evaluate(() => {
    const restore: unknown = Reflect.get(window, '__restoreBillingRemoval');
    if (typeof restore === 'function') restore();
  });
  await page.getByRole('button', { name: '重试读取本机充值记录' }).click();
  await page.getByRole('button', { name: '按原编号查询', exact: true }).click();
  await expect(page.getByRole('dialog', { name: '发布充值订单' })).toContainText('order-one');
  await expect(page.getByRole('dialog')).toHaveCount(1);
  expect(
    await page.evaluate((key) => localStorage.getItem(key), 'publisher-checkout-v1:' + profile),
  ).toBeNull();
});
test('credit chart shows true totals, keyboard date details and the accessible daily table', async ({
  page,
}, info) => {
  await install(page);
  await mode(page, 'chart');
  const chart = page.getByRole('region', { name: '积分使用趋势' });
  await chart.getByRole('button', { name: '最近 7 天', exact: true }).click();
  await expect(chart.getByLabel('所选范围消费积分')).toHaveText('25积分');
  await expect(chart).toContainText('结算 1 笔 · 活跃 1 天');
  const plot = chart.getByRole('group', { name: '每日消费积分趋势，左右方向键切换日期' });
  await plot.focus();
  await page.keyboard.press('Home');
  await expect(chart.locator('.billing-trend-selected')).toContainText('消费 0 积分');
  await page.keyboard.press('End');
  await expect(chart.locator('.billing-trend-selected')).toContainText('消费 25 积分');
  await chart.getByRole('button', { name: '结算笔数', exact: true }).click();
  await expect(
    chart.getByRole('group', { name: '每日结算笔数趋势，左右方向键切换日期' }),
  ).toBeVisible();
  await chart.getByText('查看每日数据', { exact: true }).click();
  await expect(chart.getByRole('row')).toHaveCount(8);
  await expect(chart.getByRole('table')).toContainText('120');
  await page.screenshot({ path: info.outputPath('credit-trend-keyboard.png') });
});
test('incomplete chart pagination never displays a partial total and latest range wins delayed reads', async ({
  page,
}) => {
  await install(page);
  const chart = page.getByRole('region', { name: '积分使用趋势' });
  await mode(page, 'pages');
  await chart.getByRole('button', { name: '最近 7 天', exact: true }).click();
  await expect(chart).toContainText('趋势分页位置重复');
  await expect(chart.getByLabel('所选范围消费积分')).toHaveText('—积分');
  await expect(chart.locator('.billing-trend-plot')).toHaveCount(0);
  await mode(page, 'ledger-delay');
  await chart.getByRole('button', { name: '重试趋势查询' }).click();
  await expect
    .poll(() => page.evaluate(() => typeof Reflect.get(window, '__billingRelease')))
    .toBe('function');
  await chart.getByRole('button', { name: '最近 90 天', exact: true }).click();
  await mode(page, 'chart');
  await release(page);
  await expect(chart.getByLabel('所选范围消费积分')).toHaveText('25积分');
  await expect(chart.getByRole('button', { name: '最近 90 天', exact: true })).toHaveAttribute(
    'aria-pressed',
    'true',
  );
});
for (const theme of ['light', 'dark'])
  for (const width of [760, 1024, 1280, 1440, 1600, 1920, 2560])
    test(`publisher points center ${theme} ${width}`, async ({ page }, info) => {
      await page.setViewportSize({ width, height: width === 760 ? 560 : 900 });
      await install(page);
      await page.evaluate((v) => {
        document.documentElement.dataset.theme = v;
      }, theme);
      const panel = page.getByRole('region', { name: '发布积分与充值' });
      expect(await panel.evaluate((e) => e.scrollWidth <= e.clientWidth + 1)).toBe(true);
      await page.screenshot({ path: info.outputPath('publisher-billing.png') });
    });

test('published pricing refreshes on focus without manual approval or payment requests', async ({
  page,
}) => {
  await install(page);
  const prices = page.getByLabel('当前生成价格');
  await expect(prices).toContainText('prices-one');
  await mode(page, 'price-v2');
  await page.evaluate(() => window.dispatchEvent(new Event('focus')));
  await expect(prices).toContainText('prices-two');
  await expect(prices).toContainText('9');
  await expect(prices).toContainText('价格自动更新');
  await expect(prices.getByRole('button', { name: /确认/ })).toHaveCount(0);
  const writes = await page.evaluate(() =>
    window.__publisherTest?.calls.filter(
      (call) =>
        call.command === 'publisher_billing' &&
        (() => {
          const command =
            call.args && typeof call.args === 'object' ? Reflect.get(call.args, 'command') : null;
          return (
            !!command &&
            typeof command === 'object' &&
            ['confirm', 'create', 'pay'].includes(String(Reflect.get(command, 'action')))
          );
        })(),
    ),
  );
  expect(writes).toEqual([]);
});

test('fresh six-credit trend refreshes the earlier 999 wallet to server balance 994', async ({
  page,
}) => {
  await install(page);
  await mode(page, 'balance-one');
  await page.getByRole('button', { name: '刷新积分', exact: true }).click();
  const overview = page.getByRole('region', { name: '积分概览' });
  await expect(overview.locator('.billing-available strong')).toHaveText('999');
  await expect(page.getByLabel('所选范围消费积分')).toContainText('1');
  await mode(page, 'balance-six');
  await page.getByRole('button', { name: '最近 7 天', exact: true }).click();
  await expect(page.getByLabel('所选范围消费积分')).toContainText('6');
  await expect(overview.locator('.billing-available strong')).toHaveText('994');
  await expect(
    overview.locator('dl > div').filter({ has: page.getByText('累计消费', { exact: true }) }),
  ).toContainText('6');
});

test('daily data shows newest first and pages long ranges without a vertical table scroll', async ({
  page,
}) => {
  await install(page);
  await mode(page, 'chart');
  await page.getByRole('button', { name: '最近 90 天', exact: true }).click();
  await expect(page.getByLabel('所选范围消费积分')).toContainText('25');
  await page.getByText('查看每日数据', { exact: true }).click();
  const today = await page.evaluate(() =>
    new Date(Date.now() + 28800000).toISOString().slice(0, 10),
  );
  const rows = page.locator('.billing-trend-table tbody tr');
  await expect(rows.first().locator('th')).toHaveText(today);
  await expect(rows).toHaveCount(10);
  await page.getByRole('button', { name: '下一页每日数据', exact: true }).click();
  await expect(page.getByRole('button', { name: '第 2 页每日数据', exact: true })).toHaveAttribute(
    'aria-current',
    'page',
  );
  await expect(rows).toHaveCount(10);
  expect(
    await page
      .locator('.billing-trend-table > div')
      .evaluate((el) => el.scrollHeight <= el.clientHeight),
  ).toBe(true);
});

for (const [tab, label] of [
  ['ledger', '积分明细'],
  ['history', 'AI 生成记录'],
  ['orders', '订单记录'],
] as const) {
  test(
    label + ' uses bounded pages and cached previous pages with real cursor fetching',
    async ({ page }) => {
      await install(page);
      await mode(page, 'paged-records');
      if (tab === 'ledger')
        await page.getByRole('button', { name: '刷新积分', exact: true }).click();
      else await page.getByRole('button', { name: label, exact: true }).click();
      const records = page.getByRole('region', { name: '发布业务记录' });
      const pagination = records.getByRole('navigation', { name: label + '分页', exact: true });
      await expect(pagination).toBeVisible();
      await expect(records.locator('.account-record-list article')).toHaveCount(10);
      await expect(pagination).not.toContainText('共 20 项');
      const calls = await countCalls(page, tab);
      await pagination.getByRole('button', { name: '下一页' + label, exact: true }).click();
      await expect(
        pagination.getByRole('button', { name: '第 2 页' + label, exact: true }),
      ).toHaveAttribute('aria-current', 'page');
      expect(await countCalls(page, tab)).toBe(calls);
      await pagination.getByRole('button', { name: '下一页' + label, exact: true }).click();
      await expect(records.locator('.account-record-list article')).toHaveCount(6);
      await expect(pagination).toContainText('共 26 项');
      await expect(
        pagination.getByRole('button', { name: '下一页' + label, exact: true }),
      ).toBeDisabled();
      expect(await countCalls(page, tab)).toBe(calls + 1);
      await pagination.getByRole('button', { name: '上一页' + label, exact: true }).click();
      await expect(records.locator('.account-record-list article')).toHaveCount(10);
      expect(await countCalls(page, tab)).toBe(calls + 1);
    },
  );
}

test('short cursor chunks fill each visible page without skipping unseen records', async ({
  page,
}) => {
  await install(page);
  await mode(page, 'paged-short');
  await page.getByRole('button', { name: '刷新积分', exact: true }).click();
  const records = page.getByRole('region', { name: '发布业务记录' });
  const rows = records.locator('.account-record-list article');
  await expect(rows).toHaveCount(10);
  await expect(rows.first()).toContainText('合成流水 01');
  await expect(rows.last()).toContainText('合成流水 10');
  const pager = records.getByRole('navigation', { name: '积分明细分页' });
  await pager.getByRole('button', { name: '下一页积分明细', exact: true }).click();
  await expect(rows).toHaveCount(10);
  await expect(rows.first()).toContainText('合成流水 11');
  await expect(rows.last()).toContainText('合成流水 20');
  await pager.getByRole('button', { name: '下一页积分明细', exact: true }).click();
  await expect(rows).toHaveCount(6);
  await expect(rows.first()).toContainText('合成流水 21');
  await expect(pager).toContainText('共 26 项');
});

test('failed cursor fetch retains current page and retries the failed next page', async ({
  page,
}) => {
  await install(page);
  await mode(page, 'paged-failure');
  await page.getByRole('button', { name: '刷新积分', exact: true }).click();
  const records = page.getByRole('region', { name: '发布业务记录' });
  const pager = records.getByRole('navigation', { name: '积分明细分页' });
  await pager.getByRole('button', { name: '下一页积分明细', exact: true }).click();
  await pager.getByRole('button', { name: '下一页积分明细', exact: true }).click();
  await expect(records.getByRole('alert')).toContainText('下一页读取失败');
  await expect(records.locator('.account-record-list article').first()).toContainText(
    '合成流水 11',
  );
  await mode(page, 'paged-records');
  await records.getByRole('button', { name: '重试读取', exact: true }).click();
  await expect(records.locator('.account-record-list article')).toHaveCount(6);
  await expect(records.locator('.account-record-list article').first()).toContainText(
    '合成流水 21',
  );
});

test('package catalogue uses bounded pages while retaining existing purchase availability', async ({
  page,
}) => {
  await install(page);
  await mode(page, 'paged-packages');
  await page.getByRole('button', { name: '充值套餐', exact: true }).click();
  await expect(page.locator('.publisher-packages article')).toHaveCount(10);
  const pager = page.getByRole('navigation', { name: '充值套餐分页' });
  await expect(pager).toContainText('共 14 项');
  await pager.getByRole('button', { name: '下一页充值套餐', exact: true }).click();
  await expect(page.locator('.publisher-packages article')).toHaveCount(4);
  await expect(page.locator('.publisher-packages article').first()).toContainText('合成套餐 11');
  await expect(pager.getByRole('button', { name: '下一页充值套餐', exact: true })).toBeDisabled();
  await pager.getByRole('button', { name: '上一页充值套餐', exact: true }).click();
  await expect(page.locator('.publisher-packages article')).toHaveCount(10);
});
