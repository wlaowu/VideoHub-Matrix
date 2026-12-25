import assert from 'node:assert/strict';
import test from 'node:test';
import { openFrontend, login, password } from './web-support.mjs';

test('the admin login has no registration or activation entry and /register returns 404', async (t) => {
  const { page } = await openFrontend(t);
  const response = await page.goto('/admin/login');
  assert.equal(response.status(), 200);
  await page.getByRole('button', { name: '登录', exact: true }).waitFor();
  assert.equal(await page.locator('a[href="/register"]').count(), 0);
  assert.equal(await page.getByText('用户注册', { exact: true }).count(), 0);
  assert.equal(await page.getByLabel('卡密', { exact: true }).count(), 0);
  assert.equal((await page.goto('/register')).status(), 404);
});

test('protected deep link restores after super-admin login, reload and CSRF logout', async (t) => {
  const { page, origin } = await openFrontend(t);
  await page.goto('/admin/cards');
  await page.waitForURL('**/admin/login');
  await page.getByLabel('密码', { exact: true }).fill(password);
  await page.getByRole('button', { name: '登录', exact: true }).click();
  await page.waitForURL('**/admin/cards');
  await page.getByRole('link', { name: '卡密管理' }).waitFor();
  await page.reload();
  await page.getByRole('button', { name: '管理员选项' }).click();
  const response = page.waitForResponse((r) => r.url() === origin + '/admin-api/auth/logout');
  await page.getByText('退出', { exact: true }).click();
  const loggedOut = await response;
  assert.equal(loggedOut.status(), 200);
  const headers = await loggedOut.request().allHeaders();
  assert.equal(headers.origin, origin);
  assert.match(headers['x-csrf-token'], /^[a-f0-9]{64}$/);
  await page.waitForURL('**/admin/login');
  assert.equal((await page.request.get('/admin-api/auth/session')).status(), 401);
});

test('admin issues a batch and edits the exact 64-bit revision of a card', async (t) => {
  const { page, pool } = await openFrontend(t);
  await login(page, '/admin/cards');
  await page.getByRole('button', { name: '创建卡密' }).click();
  await page.getByLabel('发卡数量').fill('2');
  await page.getByRole('button', { name: '保存', exact: true }).click();
  const codes = page.getByRole('dialog', { name: '复制卡密' });
  await codes.waitFor();
  assert.equal(
    new Set((await codes.locator('.copy-code').innerText()).trim().split(/\s+/)).size,
    2,
  );
  await codes.getByRole('button', { name: '完成' }).click();
  const { rows } = await pool.query('update cards set revision=9007199254740993 returning id');
  assert.equal(rows.length, 2);
  await page.getByRole('button', { name: '管理卡密 ' + rows[0].id }).click();
  await page.getByLabel('授权总天数').fill('5');
  await page.getByRole('button', { name: '保存', exact: true }).click();
  await page.getByText('卡密授权设置已保存').waitFor();
  assert.equal(
    (await pool.query('select revision::text from cards where id=$1', [rows[0].id])).rows[0]
      .revision,
    '9007199254740994',
  );
});

test('resource settings save a credential using the restored admin session', async (t) => {
  const { page, pool, origin } = await openFrontend(t);
  await login(page, '/admin/resource-library/settings');
  const restore = page.waitForResponse((r) => r.url() === origin + '/admin-api/auth/session');
  await page.reload();
  const restored = await restore;
  assert.equal(restored.status(), 200);
  const { csrf } = await restored.json();
  await page.getByRole('tab', { name: 'API 连接' }).click();
  await page.getByLabel('YouTube API Key', { exact: true }).fill('browser-test-credential-00001');
  const save = page.waitForResponse(
    (r) =>
      r.url() === origin + '/admin-api/resource-library/commands' &&
      r.request().method() === 'POST',
  );
  await page.getByRole('button', { name: '保存凭据' }).click();
  const saved = await save;
  assert.equal(saved.status(), 200);
  const headers = await saved.request().allHeaders();
  assert.equal(headers.origin, origin);
  assert.equal(headers['x-csrf-token'], csrf);
  assert.ok(headers.cookie?.includes('videobuddy_console='));
  await page.getByText('凭据已配置', { exact: true }).waitFor();
  assert.equal(
    (
      await pool.query(
        "select count(*)::int as n from resource_library_commands where action='credential.save'",
      )
    ).rows[0].n,
    1,
  );
  await page.reload();
  await page.getByText('凭据已配置', { exact: true }).waitFor();
});

test('review records show automatic exclusions by theater and allow correction and takedown', async (t) => {
  const { page, pool } = await openFrontend(t);
  const { readFile } = await import('node:fs/promises');
  const fixture = JSON.parse(
    await readFile('contracts/fixtures/resource-library-cache-v1.json', 'utf8'),
  );
  const item = fixture.page.data.items[0];
  const { resourceSchemas } =
    await import('../../packages/business-contracts/src/resource-library-v1.ts');
  const video = resourceSchemas.Video.strip().parse({ ...item, durationSeconds: 3600 });
  const channel = {
    id: video.channelId,
    title: video.channelTitle,
    description: '',
    thumbnail: null,
    url: 'https://www.youtube.com/channel/' + video.channelId,
    subscriberCount: null,
    videoCount: null,
    fetchedAt: video.fetchedAt,
  };
  const englishReasons = [
    'title_not_matched',
    'language_mismatch',
    'previously_removed',
    'channel_inactive',
    'evidence_missing',
  ];
  for (const theater of ['zh', 'en']) {
    const taskId = crypto.randomUUID();
    const decision = {
      taskId,
      state: 'rejected',
      reasons: theater === 'en' ? englishReasons : ['title_not_matched'],
      rulesRevision: 1,
      policyRevision: 1,
      source: 'import',
      checkedAt: new Date().toISOString(),
    };
    await pool.query(
      'insert into resource_library_channels(theater,id,metadata) values($1,$2,$3)',
      [theater, channel.id, channel],
    );
    await pool.query(
      `insert into resource_library_videos
        (theater,id,channel_id,genre,source,published_at,metadata,duration_seconds,state)
        values($1,$2,$3,'live_action','import',now(),$4,3600,'rejected')`,
      [theater, video.id, channel.id, video],
    );
    await pool.query(
      `insert into resource_library_jobs(theater,id,kind,state,cursor)
        values($1,$2,'import','succeeded',$3)`,
      [theater, taskId, { publicationDecisions: { [video.id]: decision } }],
    );
    await pool.query(
      `insert into resource_library_discoveries(theater,video_id,first_seen_at,review_summary)
       values($1,$2,now(),$3)`,
      [theater, video.id, { ...decision, evidence: { public: true, live: false, shorts: false } }],
    );
  }

  const reviewRequest = () =>
    page.waitForRequest(
      (request) => new URL(request.url()).pathname === '/admin-api/resource-library/candidates',
    );
  const status = page.getByRole('combobox', { name: '发布状态' });
  const zh = reviewRequest();
  await login(page, '/admin/resource-library/candidates');
  const zhQuery = new URL((await zh).url()).searchParams;
  assert.equal(zhQuery.get('theater'), 'zh');
  assert.equal(zhQuery.get('state'), 'rejected');
  await page.getByRole('heading', { name: '审核记录', exact: true }).waitFor();
  await page.getByText('自动排除：标题未命中分类规则', { exact: true }).waitFor();
  assert.equal(await status.innerText(), '未通过');
  await page.getByText('无规则命中记录', { exact: true }).waitFor();
  const overview = page.getByRole('region', { name: '视频目录概览' });
  assert.match(await overview.innerText(), /审核未通过\s*1\s*项/);
  assert.equal(await page.getByText(/候选审核|待审核/).count(), 0);
  await page.getByRole('button', { name: '全选本页' }).click();
  const en = reviewRequest();
  await page.getByRole('button', { name: '英文剧场' }).click();
  await page.waitForURL('**/candidates?theater=en');
  const enQuery = new URL((await en).url()).searchParams;
  assert.equal(enQuery.get('theater'), 'en');
  assert.equal(enQuery.get('state'), 'rejected');
  await page.getByText(/仅简介命中规则，须有英语音轨或文字证据且语言一致/).waitFor();
  await page.getByText(/自动排除：标题未命中且简介缺少充分的英文剧集依据/).waitFor();
  await page.getByRole('button', { name: '查看详情' }).click();
  const details = page.getByRole('dialog', { name: '资源详情' });
  for (const reason of [
    '标题未命中且简介缺少充分的英文剧集依据',
    '音轨或文字不符合英文剧场要求',
    '保留原驳回或下架决定',
    '频道已停采或不符合收录条件',
    '缺少可核验的采集依据',
  ]) {
    await details.getByText(reason, { exact: true }).waitFor();
  }
  await details.getByRole('button', { name: '关闭详情' }).click();
  await page.getByRole('button', { name: '中文剧场' }).click();
  await page.getByText('自动排除：标题未命中分类规则', { exact: true }).waitFor();
  await page.getByText(video.title, { exact: true }).first().waitFor();
  assert.equal(await page.getByRole('button', { name: '发布所选' }).isEnabled(), false);
  await page.getByRole('button', { name: '全选本页' }).click();
  await page.getByRole('button', { name: '发布所选' }).click();
  await page.getByRole('link', { name: '查看已发布资源', exact: true }).click();
  await page.waitForURL('**/admin/resource-library/published');
  await page.reload();
  await page.getByText(video.title, { exact: true }).first().waitFor();
  await page.getByRole('button', { name: '全选本页' }).click();
  await page.getByRole('button', { name: '下架所选' }).click();
  await page.getByText('修改已保存。').waitFor();
  await page.getByRole('link', { name: '审核记录', exact: true }).click();
  await page.getByText('暂无符合条件的资源', { exact: true }).waitFor();
  assert.match(await overview.innerText(), /审核未通过\s*0\s*项/);
  await status.click();
  await page.getByRole('option', { name: '已下架', exact: true }).click();
  await page.getByRole('button', { name: '重新发布', exact: true }).waitFor();
  await page.getByText(video.title, { exact: true }).first().waitFor();
  assert.deepEqual(
    (
      await pool.query(
        'select theater,state from resource_library_videos where id=$1 order by theater::text',
        [video.id],
      )
    ).rows,
    [
      { theater: 'en', state: 'rejected' },
      { theater: 'zh', state: 'unpublished' },
    ],
  );
});

test('Vite development entry signs in and persists a resource search job', async (t) => {
  const { page, pool } = await openFrontend(t, { development: true });
  await login(page, '/admin/resource-library/settings');
  await page.getByRole('tab', { name: 'API 连接' }).click();
  await page.getByLabel('YouTube API Key', { exact: true }).fill('browser-test-credential-00002');
  await page.getByRole('button', { name: '保存凭据' }).click();
  await page.getByText('凭据已配置', { exact: true }).waitFor();
  await page.getByRole('tab', { name: '采集设置' }).click();
  await page.getByText('自动审核通过后发布', { exact: true }).waitFor();
  assert.equal(await page.getByRole('combobox', { name: '发布方式' }).count(), 0);
  await page.getByRole('combobox', { name: '资源库开关' }).click();
  await page.getByRole('option', { name: '启用', exact: true }).click();
  const settings = page.waitForRequest(
    (request) =>
      request.url().endsWith('/admin-api/resource-library/commands') && request.method() === 'POST',
  );
  await page.getByRole('button', { name: '保存采集设置' }).click();
  assert.equal((await settings).postDataJSON().settings.reviewMode, 'automatic');
  await page.getByText('采集设置已与服务器同步', { exact: false }).waitFor();
  await page.getByRole('link', { name: '发现与导入', exact: true }).click();
  await page.getByLabel('搜索关键词').fill('合成频道');
  await page.getByRole('button', { name: '搜索频道', exact: true }).click();
  await page.getByText('正在搜索 YouTube…').waitFor();
  assert.equal(
    (
      await pool.query(
        "select params->>'query' as query from resource_library_jobs where kind='search'",
      )
    ).rows[0].query,
    '合成频道',
  );
  await page.getByRole('link', { name: '采集任务', exact: true }).click();
  await page.getByRole('heading', { name: '采集任务', exact: true }).waitFor();
});

test('admin changes password from the account menu and signs back in', async (t) => {
  const { page } = await openFrontend(t);
  await login(page, '/admin/cards');
  await page.getByRole('button', { name: '管理员选项' }).click();
  await page.getByText('修改密码', { exact: true }).click({ timeout: 3000 });
  const dialog = page.getByRole('dialog', { name: '修改密码' });
  const next = 'updated fixture admin password';
  await dialog.getByLabel('当前密码', { exact: true }).fill('incorrect password');
  await dialog.getByLabel('新密码', { exact: true }).fill(next);
  await dialog.getByLabel('确认新密码', { exact: true }).fill(next);
  await dialog.getByRole('button', { name: '保存密码', exact: true }).click();
  await dialog.getByText('密码不正确。', { exact: true }).waitFor();
  assert.equal(new URL(page.url()).pathname, '/admin/cards');

  await dialog.getByLabel('当前密码', { exact: true }).fill(password);
  const response = page.waitForResponse((r) => r.url().endsWith('/admin-api/auth/password'));
  await dialog.getByRole('button', { name: '保存密码', exact: true }).click();
  const changed = await response;
  assert.equal(changed.status(), 200);
  assert.match((await changed.request().allHeaders())['x-csrf-token'], /^[0-9a-f]{64}$/);
  await page.waitForURL('**/admin/login');
  assert.equal((await page.request.get('/admin-api/auth/session')).status(), 401);
  const input = page.getByLabel('密码', { exact: true });
  const submit = page.getByRole('button', { name: '登录', exact: true });
  await input.fill(password);
  await submit.click();
  await page.getByText('密码不正确。', { exact: true }).waitFor();
  await input.fill(next);
  await submit.click();
  await page.waitForURL('**/admin/cards');
});

test('ranking cards separate daily decisions from available stock and show historical listings in jobs', async (t) => {
  const { page, pool } = await openFrontend(t);
  await pool.query(
    `insert into resource_library_jobs(theater,kind,state,cursor) values('en','import','succeeded',$1)`,
    [
      {
        discoveryEvents: { deferred001: Date.now(), nostorage01: Date.now() },
        publicationDecisions: {
          nostorage01: { state: 'rejected', checkedAt: new Date().toISOString() },
        },
      },
    ],
  );
  await login(page, '/admin/resource-library/rankings');
  await page.getByRole('button', { name: '英文剧场' }).click();
  await page.waitForURL('**/rankings?theater=en');
  await page.getByText(/已结束未入库 1 条/).waitFor();
  const strip = page.getByRole('region', { name: '今日采集统计' });
  await strip.waitFor();
  assert.deepEqual(await strip.locator('.story-bento-label').allTextContents(), [
    '今日新发现',
    '今日有效入库',
    '今日自动排除',
    '客户端可见',
  ]);
  assert.deepEqual(
    (await strip.locator('.story-bento-value').allTextContents()).map((x) =>
      x.replace(/[^0-9]/g, ''),
    ),
    ['2', '0', '1', '0'],
  );
  const period = page.getByRole('combobox', { name: '发布时间范围' });
  assert.match(await period.innerText(), /原片发布近 3 天/);
  await period.click();
  await page.getByRole('option', { name: '原片发布近 30 天' }).click();
  assert.match(await period.innerText(), /原片发布近 30 天/);
  await strip.getByText('客户端可见').waitFor();
  const spec = strip.getByRole('button', { name: '统计口径' });
  await spec.press('Enter');
  const dialog = page.getByRole('dialog', { name: '今日采集统计口径' });
  await dialog.getByText('已结束未入库', { exact: true }).waitFor();
  assert.match(await dialog.innerText(), /已结束未入库\s*1 条/);
  assert.match(await dialog.innerText(), /今日新收录频道 0 个，今日入库仍隔离 0 条/);
  await page.keyboard.press('Escape');
  await dialog.waitFor({ state: 'hidden' });
  for (const [width, height] of [
    [2560, 1392],
    [1280, 900],
    [390, 844],
  ]) {
    await page.setViewportSize({ width, height });
    for (const theme of ['light', 'dark']) {
      await page.evaluate(async (value) => {
        document.documentElement.dataset.theme = value;
        await document.fonts.ready;
      }, theme);
      assert.ok(await strip.evaluate((el) => el.scrollWidth <= el.clientWidth + 1));
      assert.ok(
        await strip
          .locator('.story-bento-label')
          .evaluateAll((labels) => labels.every((el) => el.scrollWidth <= el.clientWidth + 1)),
        `统计标题截断：${width} ${theme}`,
      );
      assert.ok(
        await page
          .getByRole('heading', { level: 1, name: '资源榜单' })
          .evaluate((el) => el.clientHeight < 50),
      );
      if (width >= 1280) {
        const tops = await strip
          .locator('.story-bento-value')
          .evaluateAll((els) => els.map((el) => el.getBoundingClientRect().top));
        assert.ok(Math.max(...tops) - Math.min(...tops) < 2, tops.join(','));
      }
      if (process.env.YOUTUBE_RANKING_SCREENSHOTS)
        await page.screenshot({
          path:
            process.env.YOUTUBE_RANKING_SCREENSHOTS + '/rankings-' + width + '-' + theme + '.png',
          animations: 'disabled',
        });
    }
  }
  await page.setViewportSize({ width: 1280, height: 900 });
  await page.goto('/admin/resource-library/jobs?theater=en');
  await page.getByText(/今日历史补上架 0 条/).waitFor();
});

test('English collection settings show six regions and persist a scoped source restriction without exposing it to Chinese settings', async (t) => {
  const { page, pool } = await openFrontend(t, { development: true });
  await login(page, '/admin/resource-library/settings');
  await page.getByRole('button', { name: '英文剧场' }).click();
  await page.getByRole('tab', { name: '采集设置' }).click();
  await page.getByText('自动审核通过后发布', { exact: true }).waitFor();
  const panel = page.getByRole('region', { name: '厂商与来源管控' });
  assert.equal(await panel.count(), 1);
  assert.match(
    await page.getByRole('region', { name: '发现关键词词库' }).innerText(),
    /美国、英国、加拿大、澳大利亚、新加坡、菲律宾/,
  );
  assert.match(await panel.getByLabel('隔离厂商').inputValue(), /DramaBox/);
  const channels = panel.getByLabel('停采频道 ID');
  await channels.fill('invalid');
  const save = page.getByRole('button', { name: '保存采集设置' });
  await save.click();
  await page
    .getByText(/停采频道 ID 格式无效/)
    .first()
    .waitFor();
  const id = 'UC' + 'p'.repeat(22);
  await channels.fill(id);
  await channels.press('Tab');
  await save.click();
  await page.getByText('采集设置已与服务器同步', { exact: false }).waitFor();
  const rows = (
    await pool.query(
      "select theater,config->'sourcePolicy'->'blockedChannels' ids from resource_library_settings order by theater::text",
    )
  ).rows;
  assert.deepEqual(rows, [
    { theater: 'en', ids: [id] },
    { theater: 'zh', ids: [] },
  ]);
});

test('source review isolates weak matches in the admin list and keeps IDs available to resolve them', async (t) => {
  const { page, pool } = await openFrontend(t, { development: true });
  const { readFile } = await import('node:fs/promises');
  const fixture = JSON.parse(
    await readFile('contracts/fixtures/resource-library-cache-v1.json', 'utf8'),
  );
  const { resourceSchemas } =
    await import('../../packages/business-contracts/src/resource-library-v1.ts');
  const video = resourceSchemas.Video.strip().parse({
    ...fixture.page.data.items[0],
    durationSeconds: 3600,
  });
  const meta = {
    id: video.channelId,
    title: video.channelTitle,
    description: '',
    thumbnail: null,
    url: 'https://www.youtube.com/channel/' + video.channelId,
    subscriberCount: null,
    videoCount: null,
    fetchedAt: video.fetchedAt,
  };
  await pool.query(
    "insert into resource_library_channels(theater,id,metadata) values('zh',$1,$2)",
    [meta.id, meta],
  );
  await pool.query(
    "insert into resource_library_videos(theater,id,channel_id,genre,source,published_at,metadata,duration_seconds,state) values('zh',$1,$2,'live_action','import',now(),$3,3600,'published')",
    [video.id, meta.id, { ...video, description: '#DramaBox' }],
  );
  await login(page, '/admin/resource-library/published');
  await page.getByRole('button', { name: '更多筛选' }).click();
  const select = page.getByRole('combobox', { name: '来源管控' });
  await select.click();
  await page.getByRole('option', { name: '来源已隔离' }).click();
  await page.getByText('暂无符合条件的已发布资源').waitFor();
  await select.click();
  await page.getByRole('option', { name: '来源待核验' }).click();
  await page.getByRole('button', { name: /详情/ }).first().click();
  const details = page.getByRole('dialog');
  await details.getByText(video.id, { exact: true }).waitFor();
  await details.getByText(video.channelId, { exact: true }).waitFor();
});
