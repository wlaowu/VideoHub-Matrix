import assert from 'node:assert/strict';
import test from 'node:test';
import { expect } from '@playwright/test';
import { randomBytes } from 'node:crypto';
import { financeFixture } from './finance-support.mjs';
import { openPowerRelay } from './power-support.mjs';
import { login, openFrontend } from './web-support.mjs';

const createdAt = '2026-06-01T12:00:00Z';

test('admin registers PowerTokens points, retries the original draft, and processes a refund from the receipt', async (t) => {
  const fixture = await financeFixture(t);
  const { context, pool, member, credits, refunds } = fixture;
  fixture.state.license_expires_at = new Date(Date.now() + 86400000).toISOString();
  const { page } = await openFrontend(t, {
    database: { db: context.db, pool },
    pointsPerYuan: '10',
    power: {
      ...context.power,
      async wallet() {
        return { points: '23.4', available_cny: '2.34', rate: '10', key_active: true };
      },
      async entries(_member, _key, before) {
        return {
          entries: [
            {
              id: before === 'previous+page' ? 'usage-1' : 'receipt-1',
              kind: before ? 'usage' : 'receipt',
              amount_cny: before ? '-0.1' : '2.34',
              points: before ? '-1' : '23.4',
              rate: '10',
              created_at: createdAt,
            },
          ],
          next_cursor: before ? '' : 'previous+page',
        };
      },
    },
  });
  const attempts = [];
  await page.route('**/admin-api/orders', async (route) => {
    if (route.request().method() !== 'POST') return route.continue();
    attempts.push(route.request().postDataJSON());
    if (attempts.length !== 1) return route.continue();
    const committed = await route.fetch();
    assert.equal(committed.status(), 200);
    await route.abort('failed');
  });

  await login(page, '/admin/members/' + member);
  await expect(page.getByRole('link', { name: '积分与计价' })).toHaveCount(0);
  await expect(page.getByRole('link', { name: '积分充值单' })).toBeVisible();
  await expect(page.getByText('Key 可用', { exact: true })).toBeVisible();
  await expect(page.getByText('¥ 2.34', { exact: true })).toBeVisible();
  const ledger = page.getByRole('table', { name: '结算流水' });
  await expect(ledger.getByText('receipt-1')).toBeVisible();
  await page.getByRole('button', { name: '下一页' }).click();
  await expect(ledger.getByText('usage-1')).toBeVisible();

  await page.getByRole('button', { name: '登记积分' }).click();
  const recharge = page.getByRole('dialog', { name: '新建充值单' });
  await recharge.getByLabel('充值积分').fill('12.3456');
  await expect(recharge.getByText('¥ 1.23456', { exact: true })).toBeVisible();
  await recharge.getByRole('button', { name: '保存充值单' }).click();
  await recharge.getByRole('button', { name: '核对或重试原单' }).click();
  await page.getByRole('heading', { name: '积分充值单', exact: true }).waitFor();
  assert.equal(attempts.length, 2);
  assert.deepEqual(attempts[0], {
    id: attempts[0].id,
    member_id: member,
    rate: '10',
    points: '12.3456',
  });
  assert.deepEqual(attempts[1], attempts[0]);

  await page.getByRole('button', { name: '详情', exact: true }).click();
  const detail = page.getByRole('dialog', { name: '充值单详情' });
  await detail.getByRole('button', { name: '确认入账' }).click();
  await expect(detail.getByText('已入账', { exact: true })).toBeVisible();
  const credit = credits.get(attempts[0].id);
  assert.ok(credit);
  assert.equal(credit.amount, '1.23456');
  await expect(detail.getByText(credit.receipt_id)).toBeVisible();
  await detail.getByRole('button', { name: '发起退款' }).click();
  await detail.getByLabel('退回的原充值积分').fill('3.456');
  await detail.getByLabel('退款原因').fill('部分退还');
  await expect(detail.getByText('¥ 0.3456', { exact: true })).toBeVisible();
  await detail.getByRole('button', { name: '确认冻结额度' }).click();
  await detail.getByRole('button', { name: '登记线下退款' }).click();
  await detail.getByLabel('线下转账凭据').fill('transfer-1');
  await detail.getByRole('button', { name: '确认已退还充值款' }).click();
  await expect(detail.getByText('已退款', { exact: true })).toBeVisible();
  assert.equal(refunds.size, 1);
  assert.equal([...refunds.values()][0].state, 'transferred');
  await detail.getByRole('button', { name: '关闭', exact: true }).last().click();
  const overview = page.getByRole('region', { name: '本页数据概览' });
  await expect(overview).toContainText('已退款 ¥0.3456');
  await expect(overview).toContainText('¥0.88896');
  await expect(overview).not.toContainText('账实核对零差错');
});

test('cardless approved users can open PowerTokens and complete closure after settling the balance', async (t) => {
  const relay = await openPowerRelay(t);
  const { page, pool } = await openFrontend(t, {
    power: relay.power,
    pointsPerYuan: '10',
    memberVault: randomBytes(32),
    expectedKeyPrefix: 'fixture_',
  });
  relay.unavailable.add('provision');
  await login(page, '/admin/members');
  await page.getByRole('button', { name: '新增用户' }).click();
  const create = page.getByRole('dialog', { name: '新增用户' });
  await create.getByLabel('用户邮箱').fill('finance@example.test');
  await create.getByRole('button', { name: '创建会员' }).click();
  await expect(page.getByRole('heading', { name: '用户详情' })).toBeVisible();
  const {
    rows: [member],
  } = await pool.query('select id,email,review_state,card_id from members where email=$1', [
    'finance@example.test',
  ]);
  assert.equal(member.review_state, 'approved');
  assert.equal(member.card_id, null);
  await expect(page.getByText('开户待确认', { exact: true })).toBeVisible();
  relay.unavailable.delete('provision');
  await page.getByRole('button', { name: '确认中转开户' }).click();
  const opening = page.getByRole('dialog', { name: '确认中转开户' });
  await expect(opening).toContainText('中转已开户');
  await opening.getByRole('button', { name: '关闭', exact: true }).click();
  await expect(page.getByText('123.45678', { exact: true })).toBeVisible();
  const ledger = page.getByRole('table', { name: '结算流水' });
  await expect(ledger.getByText('-90071992547.40993')).toBeVisible();

  await page.getByRole('button', { name: '管理用户', exact: true }).click();
  const manage = page.getByRole('dialog', { name: '管理用户' });
  await manage.getByRole('button', { name: '归档会员' }).click();
  await page.getByRole('button', { name: '确认归档' }).click();
  await expect(manage.getByText(/等待关户核对/)).toBeVisible();
  await expect(page).toHaveURL('/admin/members/' + member.id);
  relay.accounts.get(member.id).state.available = '0';
  await manage.getByRole('button', { name: '重试关户核对' }).click();
  await page.getByRole('button', { name: '确认重试' }).click();
  await expect(page).toHaveURL('/admin/members?view=archives');
  const row = page.getByRole('row').filter({ hasText: member.email });
  await expect(row).toContainText('中转账户已关闭');
  await row.getByRole('link', { name: '查看详情' }).click();
  await expect(page.getByRole('table', { name: '历史结算流水' })).toContainText('usage-1');
});

test('card management confirms a pending PowerTokens license revision', async (t) => {
  const fixture = await financeFixture(t);
  const { context, card, pool } = fixture;
  const { page } = await openFrontend(t, {
    database: { db: context.db, pool },
    power: context.power,
  });
  await login(page, '/admin/cards');
  const row = page.getByRole('row').filter({ hasText: card });
  await expect(row.getByText('待同步', { exact: true })).toBeVisible();
  await row.getByRole('button', { name: '管理卡密 ' + card }).click();
  await page.getByRole('dialog').getByRole('button', { name: '重试同步' }).click();
  await expect(row.getByText('已确认', { exact: true })).toBeVisible();
  const {
    rows: [saved],
  } = await pool.query('select revision,confirmed_revision from cards where id=$1', [card]);
  assert.equal(saved.confirmed_revision, saved.revision);
});

test('revocation warning survives refresh and retry does not reopen the rejected member', async (t) => {
  const { context, pool, member, state } = await financeFixture(t);
  const request = context.power.request.bind(context.power);
  let blocked = true;
  context.power.request = async (action, ...args) => {
    if (blocked && action === 'set-license') throw new Error('relay unavailable');
    return request(action, ...args);
  };
  const { page } = await openFrontend(t, {
    database: { db: context.db, pool },
    power: context.power,
  });
  await login(page, '/admin/members/' + member);
  await page.getByRole('button', { name: '撤销审核' }).click();
  await page.getByRole('button', { name: '确认撤销' }).click();
  await expect(page.getByText('中转撤权待核对', { exact: true })).toBeVisible();
  await page.reload();
  await expect(page.getByText('中转撤权待核对', { exact: true })).toBeVisible();
  blocked = false;
  await page.getByRole('button', { name: '重试撤权' }).click();
  await expect(page.getByRole('dialog')).toContainText('中转已确认当前授权状态');
  assert.equal(state.license_enabled, false);
  await expect(page.getByText('中转撤权待核对', { exact: true })).toHaveCount(0);
  assert.equal(
    (await pool.query('select review_state from members')).rows[0].review_state,
    'rejected',
  );
});

test('CSV warns only when more than 5000 matching rows exist', async (t) => {
  const { page, pool } = await openFrontend(t);
  await pool.query(
    "insert into cards(digest,days) select 'test-'||i,30 from generate_series(1,5000) i",
  );
  await page.setViewportSize({ width: 2560, height: 1392 });
  await login(page, '/admin/cards');
  const response = await page.request.get('/admin-api/export?kind=cards');
  assert.equal(response.status(), 200);
  assert.doesNotMatch(response.headers()['content-disposition'], /truncated/);
  assert.equal((await response.text()).trimEnd().split('\r\n').length, 5001);
  await pool.query("insert into cards(digest,days) values('extra',30)");
  const button = page.getByRole('button', { name: '导出审计 CSV' });
  await button.focus();
  await expect(button).toBeFocused();
  const downloading = page.waitForEvent('download');
  await button.press('Enter');
  const download = await downloading;
  assert.match(download.suggestedFilename(), /-truncated-5000\.csv$/);
  const chunks = [];
  for await (const chunk of await download.createReadStream()) chunks.push(chunk);
  assert.equal(Buffer.concat(chunks).toString().trimEnd().split('\r\n').length, 5001);
  const warning = page.getByText(/CSV 已截断，仅导出前 5000 条记录/);
  await expect(warning).toBeVisible();
  await page.getByRole('button', { name: '切换主题' }).click();
  await page.setViewportSize({ width: 390, height: 790 });
  await expect(warning).toBeVisible();
  const heading = page.getByRole('heading', { name: '卡密管理', exact: true });
  await expect(heading).toBeVisible();
  assert.ok((await heading.boundingBox()).height < 40);
});

test('冲突退款仅查询原单，管理员核对凭据后登记终态，不重发资金操作', async (t) => {
  const f = await financeFixture(t);
  const order = await f.draft();
  const path = '/orders/' + order.id;
  await f.api(path + '/submit', {});
  const id = crypto.randomUUID();
  await f.api(path + '/refunds', { id, points: '1', reason: 'fixture' });
  f.refunds.get(id).state = 'transferred';
  await f.api(path + '/refunds/' + id + '/retry', {});
  const { page } = await openFrontend(t, {
    database: { db: f.context.db, pool: f.pool },
    power: f.context.power,
    pointsPerYuan: '10',
    monitoring: { financeHealth: 'failed', finance: Date.now() },
  });
  await login(page, '/admin/operations');
  await expect(page.getByText('核对异常', { exact: true })).toBeVisible();
  const manual = page.locator('.operations-grid > div').filter({ hasText: '退款待人工处理' });
  await expect(manual).toContainText('1 项');
  await page.goto('/admin/orders');
  await page.getByRole('button', { name: '详情', exact: true }).click();
  const detail = page.getByRole('dialog', { name: '充值单详情' });
  await expect(detail.getByRole('button', { name: '仅查询中转状态' })).toBeVisible();
  await expect(detail.getByRole('button', { name: '取消退款' })).toHaveCount(0);
  const submit = detail.getByRole('button', { name: '已核实转账，登记已退款' });
  await expect(submit).toBeDisabled();
  await detail.getByLabel('人工核对凭据编号').fill('proof-1');
  await submit.click();
  await expect(detail.getByText('已退款', { exact: true })).toBeVisible();
  await expect(detail.getByText('proof-1', { exact: true })).toBeVisible();
  assert.deepEqual(
    f.calls.filter((x) => x.startsWith('refunds/')),
    ['refunds/freeze', 'refunds/status', 'refunds/status'],
  );
});
