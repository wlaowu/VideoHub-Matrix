import { randomBytes } from 'node:crypto';
import { recoveryCode } from '../../src/modules/account/device-recovery.ts';
import assert from 'node:assert/strict';
import test from 'node:test';
import { expect } from '@playwright/test';
import { login, openFrontend } from './web-support.mjs';

test('admin filters and searches registrations, reviews a cardless member, and archives a pending member', async (t) => {
  const { page, pool } = await openFrontend(t);
  await login(page, '/admin/members');
  const filter = page.getByLabel('审核状态', { exact: true });
  await expect(filter).toBeVisible();
  const { rows } = await pool.query(`insert into members(email,review_state) values
    ('review-one@example.test','pending'), ('review-two@example.test','pending'),
    ('review-approved@example.test','approved') returning id,email`);
  const first = rows.find((row) => row.email === 'review-one@example.test');
  const second = rows.find((row) => row.email === 'review-two@example.test');
  const users = page.getByRole('table', { name: '用户列表' });
  const firstRow = users.getByRole('row').filter({ hasText: first.email });
  const secondRow = users.getByRole('row').filter({ hasText: second.email });

  await filter.click();
  await page.getByRole('option', { name: '待审核', exact: true }).click();
  await expect(page).toHaveURL(/review=pending/);
  await expect(firstRow.getByText('待审核', { exact: true })).toBeVisible();
  await expect(firstRow.getByText('未绑卡', { exact: true })).toBeVisible();
  await expect(secondRow).toBeVisible();
  await expect(users.getByText('review-approved@example.test')).toHaveCount(0);
  await page.setViewportSize({ width: 390, height: 790 });
  await firstRow.getByRole('cell', { name: first.email, exact: true }).click({ trial: true });
  await page.setViewportSize({ width: 1280, height: 800 });
  await page.getByLabel('搜索', { exact: true }).fill(first.email);
  await page.getByRole('button', { name: '查询', exact: true }).click();
  await expect(firstRow).toBeVisible();
  await expect(secondRow).toHaveCount(0);
  await firstRow.getByRole('link', { name: '详情', exact: true }).click();
  await expect(page.getByRole('heading', { name: '注册审核', exact: true })).toBeVisible();
  await expect(page.getByRole('link', { name: '返回用户管理' })).toHaveAttribute(
    'href',
    /review=pending/,
  );
  await expect(page.getByRole('button', { name: '解绑设备' })).toHaveCount(0);
  await page.getByRole('button', { name: '拒绝申请', exact: true }).click();
  await expect(page.getByText('未通过', { exact: true })).toBeVisible();
  await page.getByRole('link', { name: '返回用户管理' }).click();
  await expect(page.getByText('没有匹配当前搜索条件的记录。')).toBeVisible();
  await filter.click();
  await page.getByRole('option', { name: '未通过', exact: true }).click();
  await expect(firstRow.getByText('未通过', { exact: true })).toBeVisible();
  await firstRow.getByRole('link', { name: '详情', exact: true }).click();
  await page.getByRole('button', { name: '通过审核', exact: true }).click();
  await expect(page.getByText('已通过', { exact: true })).toBeVisible();
  assert.deepEqual(
    (await pool.query('select review_state,card_id from members where id=$1', [first.id])).rows[0],
    {
      review_state: 'approved',
      card_id: null,
    },
  );

  await page.goto('/admin/members?review=pending');
  await secondRow.getByRole('button', { name: '归档会员' }).click();
  await page.getByRole('button', { name: '确认归档' }).click();
  await expect(page.getByText('会员已归档。')).toBeVisible();
  await page.getByRole('button', { name: '已归档用户' }).click();
  await page
    .getByRole('row')
    .filter({ hasText: second.email })
    .getByRole('link', { name: '查看详情' })
    .click();
  await expect(page.getByText('已归档', { exact: true })).toBeVisible();
  await expect(page.getByRole('heading', { name: '历史结算流水' })).toBeVisible();
  await expect(page.getByRole('button', { name: '登记积分' })).toHaveCount(0);
  await expect(page.getByRole('button', { name: '通过审核' })).toHaveCount(0);
});

test('admin precreates an approved member with a card, confirms device release, and retains card controls', async (t) => {
  const secret = randomBytes(32);
  const { page, pool } = await openFrontend(t, { csrfSecret: secret });
  await login(page, '/admin/cards');
  await page.getByRole('button', { name: '创建卡密' }).click();
  await expect(page.getByLabel('随卡赠分')).toHaveCount(0);
  await page.getByRole('button', { name: '保存', exact: true }).click();
  await page
    .getByRole('dialog', { name: '复制卡密' })
    .getByRole('button', { name: '完成' })
    .click();
  const [{ id: cardId }] = (await pool.query('select id from cards')).rows;
  const {
    rows: [disabledCard],
  } = await pool.query(
    "insert into cards(digest,days,enabled) values('workflow-disabled',30,false) returning id",
  );
  await page.getByRole('link', { name: '用户管理', exact: true }).click();
  await page.getByRole('button', { name: '新增用户' }).click();
  await page.getByLabel('用户邮箱').fill('precreated-review@example.test');
  const cardSelect = page.getByLabel('关联卡密', { exact: true });
  await cardSelect.click();
  await expect(page.getByRole('option', { name: new RegExp(disabledCard.id) })).toHaveCount(0);
  await page.getByRole('option', { name: new RegExp(cardId) }).click();
  await page.getByRole('button', { name: '创建会员' }).click();
  await expect(page.getByText('已通过', { exact: true })).toBeVisible();
  await expect(page.getByRole('heading', { name: '积分账户' })).toBeVisible();
  const {
    rows: [member],
  } = await pool.query('select id from members where card_id=$1', [cardId]);
  const {
    rows: [initialCard],
  } = await pool.query('select activated::text,days,device from cards where id=$1', [cardId]);
  assert.ok(initialCard.activated);
  assert.equal(initialCard.device, null);

  const device = 'a'.repeat(64);
  await pool.query('update cards set device=$1 where id=$2', [device, cardId]);
  await pool.query(
    "insert into account_sessions(digest,member_id,device_public_key,expires) values($1,$2,$3,now()+interval '1 hour')",
    ['b'.repeat(64), member.id, device],
  );
  await page.reload();
  const recover = page.getByRole('button', { name: '恢复本机授权', exact: true });
  await recover.click();
  const dialog = page.getByRole('dialog', { name: '恢复本机授权' });
  const field = dialog.getByLabel('客户端恢复码');
  if (process.env.VH_RECOVERY_PICTURES) {
    for (const [width, height] of [
      [2560, 1392],
      [1280, 900],
      [720, 900],
    ]) {
      await page.setViewportSize({ width, height });
      for (const theme of ['light', 'dark']) {
        await page.evaluate(async (theme) => {
          document.documentElement.dataset.theme = theme;
          await document.fonts.ready;
        }, theme);
        await expect(field).toBeInViewport();
        await page.screenshot({
          path: process.env.VH_RECOVERY_PICTURES + '/admin-' + width + '-' + theme + '.png',
        });
      }
    }
  }
  await field.fill('1234');
  const approve = dialog.getByRole('button', { name: '确认恢复' });
  await expect(approve).toBeDisabled();
  await field.fill('abcd 1234 5678');
  await approve.click();
  await expect(dialog.getByText(/恢复码无效或已过期/)).toBeVisible();
  await dialog.getByRole('button', { name: '取消', exact: true }).click();
  await expect(recover).toBeFocused();
  const newKey = 'c'.repeat(64);
  const digest = 'd'.repeat(64);
  await pool.query(
    "insert into account_sessions(digest,member_id,device_public_key,expires) values($1,$2,$3,now()+interval '1 hour')",
    [digest, member.id, newKey],
  );
  const {
    rows: [bound],
  } = await pool.query('select revision from cards where id=$1', [cardId]);
  const code = recoveryCode(secret, member.id, cardId, BigInt(bound.revision), digest, newKey);
  await recover.click();
  await field.fill(code);
  await approve.click();
  await expect(page.getByText('本机授权已恢复。', { exact: true })).toBeVisible();
  assert.deepEqual(
    (await pool.query('select activated::text,days,device from cards where id=$1', [cardId]))
      .rows[0],
    { ...initialCard, device: newKey },
  );
  const release = page.getByRole('button', { name: '解绑设备', exact: true });
  await release.click();
  const confirmation = page.getByRole('dialog', { name: '解绑设备' });
  await confirmation.getByRole('button', { name: '取消', exact: true }).click();
  assert.equal(
    (await pool.query('select device from cards where id=$1', [cardId])).rows[0].device,
    newKey,
  );
  await release.click();
  await confirmation.getByRole('button', { name: '确认解绑' }).click();
  await expect(page.getByText('设备已解绑。', { exact: true })).toBeVisible();
  assert.deepEqual(
    (await pool.query('select activated::text,days,device from cards where id=$1', [cardId]))
      .rows[0],
    initialCard,
  );
  assert.equal(
    (
      await pool.query(
        'select count(*)::int as n from account_sessions where member_id=$1 and device_public_key is not null',
        [member.id],
      )
    ).rows[0].n,
    0,
  );

  await page.getByRole('button', { name: '管理用户', exact: true }).click();
  const manage = page.getByRole('dialog', { name: '管理用户' });
  await manage.getByRole('button', { name: '停用用户', exact: true }).click();
  await page.getByRole('button', { name: '确认停用', exact: true }).click();
  await expect(manage.getByText('已停用软件授权。', { exact: true })).toBeVisible();
  await manage.getByRole('button', { name: '恢复软件授权' }).click();
  await expect(manage.getByText('已恢复软件授权。', { exact: true })).toBeVisible();
  await manage.getByRole('button', { name: '关闭', exact: true }).click();
  await page.getByRole('link', { name: '卡密管理', exact: true }).click();
  await page.getByRole('button', { name: '管理卡密 ' + cardId }).click();
  await page.getByRole('button', { name: '删除卡密', exact: true }).click();
  await page.getByRole('button', { name: '确认永久删除' }).click();
  await expect(page.getByText('卡密已删除，设备授权已撤销。', { exact: true })).toBeVisible();
});
