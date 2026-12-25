import assert from 'node:assert/strict';
import { createHash, randomUUID } from 'node:crypto';
import test from 'node:test';
import { expect } from '@playwright/test';
import { login, openFrontend } from './web-support.mjs';

test('Plan B summary, audit CSV export, inline member approval, batch card shortcut, rail toggle, and SMTP probe', async (t) => {
  const probedRecipients = [];
  const { page, pool } = await openFrontend(t, {
    pointsPerYuan: '10',
    mailer: {
      async sendCode() {},
      async sendTest(recipient) {
        probedRecipients.push(recipient);
      },
    },
  });

  // 1. Pre-login auth & CSRF gates on new endpoints
  assert.equal((await page.request.get('/admin-api/summary')).status(), 401);
  assert.equal((await page.request.get('/admin-api/export?kind=cards')).status(), 401);
  assert.equal(
    (
      await page.request.post('/admin-api/mail-settings/test', {
        data: { provider: 'gmail', recipient: 'ops@example.test' },
      })
    ).status(),
    403,
  );

  // Seed cards, members (including CSV formula-injection payload), orders, and candidate video
  const rawSecretCode = 'SECRET_CARD_CODE_NEVER_EXPORTED_0123456789abc';
  const cardDigest = createHash('sha256').update(rawSecretCode).digest('hex');
  const cardId = randomUUID();
  const keyId = randomUUID();
  const approvedId = randomUUID();
  const pendingId = randomUUID();
  const orderId = randomUUID();

  await pool.query(
    `insert into cards(id, digest, days, enabled, activated, device, revision, confirmed_revision)
     values ($1, $2, 365, true, now() - interval '2 days', repeat('a',64), 1, 1)`,
    [cardId, cardDigest],
  );
  await pool.query(
    `insert into members(id, card_id, email, review_state, label, key_id, generation, provision_attempted, archived)
     values
       ($1, $3, 'approved.studio@example.test', 'approved', '旗舰工作室', $4, 1, true, false),
       ($2, null, 'pending.creator@example.test', 'pending', '=CMD|'' /C calc''!A0', null, 0, false, false)`,
    [approvedId, pendingId, cardId, keyId],
  );
  await pool.query(
    `insert into orders(id, member_id, key_id, points, rate, amount, state, receipt, paid_at)
     values ($1, $2, $3, '1500.5', '10', '150.05', 'paid', 'rcpt_plan_b_001', now())`,
    [orderId, approvedId, keyId],
  );

  await login(page, '/admin/members');
  await expect(page).toHaveTitle(/VideoHub/);
  await expect(page.getByRole('link', { name: 'VideoHub', exact: true })).toBeVisible();

  // 2. Summary API validation & metrics verification
  assert.equal((await page.request.get('/admin-api/summary?extra=1')).status(), 400);
  const summaryRes = await page.request.get('/admin-api/summary');
  assert.equal(summaryRes.status(), 200);
  const summary = await summaryRes.json();
  assert.equal(summary.members.pending_review, 1);
  assert.equal(summary.members.authorized_active, 1);
  assert.equal(summary.orders.today_points, '1500.5');
  assert.equal(summary.orders.total_paid_cny, '150.05');
  assert.equal(summary.orders.daily_points_7d.length, 7);

  // 3. Audit CSV export validation: UTF-8 BOM, formula-injection guard, zero secret leakage
  assert.equal((await page.request.get('/admin-api/export?kind=invalid')).status(), 400);
  const membersCsvRes = await page.request.get('/admin-api/export?kind=members');
  assert.equal(membersCsvRes.status(), 200);
  assert.match(
    membersCsvRes.headers()['content-disposition'],
    /filename="videohub-members-\d{8}\.csv"/,
  );
  assert.match(membersCsvRes.headers()['content-type'], /^text\/csv;\s*charset=utf-8/i);
  const membersCsv = await membersCsvRes.text();
  assert.equal(membersCsv.startsWith('\uFEFF'), true);
  assert.match(membersCsv, /pending\.creator@example\.test/);
  assert.match(membersCsv, /'=CMD\|' \/C calc'!A0/);

  const cardsCsvRes = await page.request.get('/admin-api/export?kind=cards');
  assert.equal(cardsCsvRes.status(), 200);
  assert.match(
    cardsCsvRes.headers()['content-disposition'],
    /filename="videohub-cards-\d{8}\.csv"/,
  );
  const cardsCsv = await cardsCsvRes.text();
  assert.match(cardsCsv, new RegExp(cardId));
  assert.equal(cardsCsv.includes(cardDigest), false);
  assert.equal(cardsCsv.includes(rawSecretCode), false);

  // 4. Sidebar accessible link names remain exact while displaying Plan B metrics
  await expect(page.getByRole('link', { name: '用户管理', exact: true })).toBeVisible();
  await expect(page.getByText('今日入账总积分')).toBeVisible();
  await expect(page.locator('.story-user-email').first()).toBeVisible();
  await page.evaluate(() => document.fonts.ready);
  const cdp = await page.context().newCDPSession(page);
  await cdp.send('DOM.enable');
  await cdp.send('CSS.enable');
  const { root } = await cdp.send('DOM.getDocument');
  const { nodeId } = await cdp.send('DOM.querySelector', {
    nodeId: root.nodeId,
    selector: '.story-user-email',
  });
  const { fonts } = await cdp.send('CSS.getPlatformFontsForNode', { nodeId });
  assert.ok(
    fonts.some(
      (face) =>
        face.isCustomFont && face.postScriptName === 'FiraCode-SemiBold' && face.glyphCount > 0,
    ),
  );
  await cdp.detach();

  const search = page.getByRole('button', { name: '搜索页面' });
  const dialog = page.getByRole('dialog', { name: '搜索管理页面' });
  await search.click();
  await expect(dialog.getByRole('textbox')).toBeFocused();
  await page.keyboard.press('Escape');
  await expect(dialog).toBeHidden();
  await expect(page.getByRole('button', { name: '管理员选项' })).toContainText('超级管理员');

  for (const [width, height] of [
    [2560, 1392],
    [1280, 900],
    [390, 844],
  ]) {
    await page.setViewportSize({ width, height });
    await expect(page.locator('.admin-shell')).toHaveAttribute(
      'data-navigation',
      width < 760 ? 'compact' : 'full',
    );
    await expect(search).toBeVisible();
    await expect(page.getByRole('button', { name: '管理员选项' })).toBeInViewport();
    await expect
      .poll(() =>
        page.evaluate(() => {
          const selectors = [
            '.admin-topbar',
            '.admin-content',
            '.ui-status-label > span',
            'td.ui-table-actions',
          ];
          if (innerWidth >= 1280) selectors.push('.ui-table-scroll');
          return [...document.querySelectorAll(selectors.join(','))]
            .filter((node) => node.scrollWidth > node.clientWidth + 1)
            .map((node) => node.className);
        }),
      )
      .toEqual([]);
  }
  await page.setViewportSize({ width: 1280, height: 900 });
  await page.getByRole('button', { name: '收起侧栏' }).click();
  await page.getByRole('button', { name: '展开侧栏' }).click();
  await expect(page.locator('.workspace-nav-text').first()).toBeVisible();

  // 5. Inline one-click member approval updates state & live summary
  await page.getByRole('button', { name: '批准准入 pending.creator@example.test' }).click();
  await expect(
    page.getByText('已批准 pending.creator@example.test 的工作台准入申请。'),
  ).toBeVisible();
  const afterApprove = await (await page.request.get('/admin-api/summary')).json();
  assert.equal(afterApprove.members.pending_review, 0);

  // 6. Batch card issuance shortcut navigates to /admin/cards?issue=1 and opens batch modal
  await page.getByRole('button', { name: '批量签发卡密' }).click();
  await page.waitForURL('**/admin/cards');
  const issueDialog = page.getByRole('dialog', { name: '创建卡密' });
  await expect(issueDialog).toBeVisible();
  await expect(issueDialog.getByLabel('发卡数量')).toBeVisible();
  await issueDialog.getByRole('button', { name: '取消', exact: true }).click();

  // 7. Mail settings test probe modal & live latency pill
  await page.goto('/admin/mail-settings');
  await page.getByRole('button', { name: '发送测试邮件' }).click();
  const testDialog = page.getByRole('dialog', { name: '发送测试邮件' });
  await expect(testDialog).toBeVisible();
  await testDialog.getByLabel('测试收件邮箱').fill('ops@example.test');
  await testDialog.getByRole('button', { name: '立即发送' }).click();
  await expect(page.getByText(/最近发信探活成功 · \d+ms/)).toBeVisible();
  assert.deepEqual(probedRecipients, ['ops@example.test']);
});
