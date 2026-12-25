import { expect, test, type Page } from '@playwright/test';
import type { UpdateStatus } from '../../contracts/updates';
import {
  accountCalls,
  activate,
  activeAccount,
  cardField,
  email,
  emailField,
  login,
  navigation,
  openYouTube,
  password,
  pauseClock,
  serverAccount,
} from './youtube-account-fixture';

type Stage = 'status' | 'enter' | 'update' | 'resize';

declare global {
  interface Window {
    entryGates?: Partial<Record<Stage, () => void>>;
  }
}

// Hold native replies independently so even a single intermediate screen can be inspected.
async function holdEntry(page: Page, ...stages: Stage[]) {
  await page.addInitScript(
    ({ stages, account }) => {
      const bridge = Reflect.get(window, '__TAURI_INTERNALS__');
      const invoke = Reflect.get(bridge, 'invoke');
      if (typeof invoke !== 'function') throw Error('Missing desktop bridge');
      const gates: Partial<Record<Stage, () => void>> = {};
      window.entryGates = gates;
      const waits = new Map<Stage, Promise<void>>();
      function wait(stage: Stage) {
        if (!stages.includes(stage)) return;
        if (!waits.has(stage))
          waits.set(
            stage,
            new Promise<void>((resolve) => {
              gates[stage] = resolve;
            }),
          );
        return waits.get(stage);
      }
      Reflect.set(
        bridge,
        'invoke',
        async (command: string, args?: { command?: { action?: string }; mode?: string }) => {
          const action = command === 'youtube_access' && args?.command?.action;
          if (action === 'status' && window.__publisherTest?.youtubeAccount?.access === 'active')
            await wait('status');
          if (command === 'youtube_workspace_login') await wait('enter');
          if (command === 'publisher_update') await wait('update');
          if (command === 'set_window_mode' && args?.mode === 'workspace') await wait('resize');
          const result = await Reflect.apply(invoke, bridge, [command, args]);
          if (action === 'login') window.__publisherTest!.youtubeAccount = account;
          return result;
        },
      );
    },
    { stages, account: activeAccount },
  );
}

const reached = (page: Page, stage: Stage) =>
  expect.poll(() => page.evaluate((key) => Boolean(window.entryGates?.[key]), stage)).toBe(true);
const release = (page: Page, stage: Stage) =>
  page.evaluate((key) => window.entryGates?.[key]?.(), stage);
const modes = (page: Page) =>
  page.evaluate(() =>
    window.__publisherTest?.calls
      .filter(({ command }) => command === 'set_window_mode')
      .map(({ args }) => Reflect.get(Object(args), 'mode')),
  );

test.use({ viewport: { width: 480, height: 460 } });

test('已激活账号登录时品牌居中，核验与打开工作台期间保持同一布局，只直接放大一次', async ({
  page,
}) => {
  await openYouTube(page);
  await holdEntry(page, 'status', 'enter', 'update', 'resize');
  await page.goto('/');
  await emailField(page).fill(email);
  await page.getByLabel(/^密码/).fill(password);
  await login(page).click();

  let brandTop: number | undefined;
  for (const stage of ['status', 'enter', 'update', 'resize'] as const) {
    await reached(page, stage);
    await expect(page.getByRole('main').getByRole('status')).toContainText(/正在/);
    await expect(navigation(page)).toHaveCount(0);
    await expect(page.getByRole('heading', { name: '软件更新' })).toHaveCount(0);
    await expect(page.getByText(email, { exact: true })).toHaveCount(0);
    const logo = await page.locator('.yt-auth-brand-mark').boundingBox();
    const tagline = await page.locator('.yt-auth-brand-tagline').boundingBox();
    if (!logo || !tagline) throw Error('Missing entry brand');
    brandTop ??= logo.y;
    expect(Math.abs(logo.y - brandTop)).toBeLessThan(1);
    expect(Math.abs((logo.x + tagline.x + tagline.width) / 2 - 240)).toBeLessThan(3);
    if (stage === 'resize') await page.setViewportSize({ width: 1280, height: 900 });
    await release(page, stage);
  }
  await expect(navigation(page)).toBeVisible();
  await expect(page.getByRole('heading', { name: /工作台/ }).first()).toBeInViewport();
  expect(await modes(page)).toEqual(['auth', 'workspace']);
});

test('激活成功后等待账号确认，不再显示可重复提交的空卡密表单', async ({ page }) => {
  await openYouTube(page, { youtubeAccount: { access: 'activation', email } });
  await holdEntry(page, 'status');
  await page.goto('/');
  await cardField(page).fill('qa-fresh-card');
  await activate(page).click();
  await reached(page, 'status');
  await expect(cardField(page)).toHaveCount(0);
  await expect(page.getByRole('main').getByRole('status')).toBeVisible();
  await release(page, 'status');
  await expect(navigation(page)).toBeVisible();
});

test('工作台打开失败停止加载，手动重试先复核设备状态，撤销授权时不重入', async ({ page }) => {
  await openYouTube(page, { youtubeAccount: activeAccount });
  await page.addInitScript(() => {
    const bridge = Reflect.get(window, '__TAURI_INTERNALS__');
    const invoke = Reflect.get(bridge, 'invoke');
    if (typeof invoke !== 'function') throw Error('Missing desktop bridge');
    let first = true;
    Reflect.set(bridge, 'invoke', async (command: string, args: unknown) => {
      if (command === 'youtube_workspace_login' && first) {
        first = false;
        throw { code: 'operation_failed', message: '工作台打开失败，请重试。' };
      }
      return Reflect.apply(invoke, bridge, [command, args]);
    });
  });
  await page.goto('/');
  await expect(page.getByRole('alert')).toBeVisible();
  await expect(page.getByText('正在进入工作台…')).toHaveCount(0);
  await serverAccount(page, { access: 'expired', email });
  await page.getByRole('button', { name: '刷新状态' }).click();
  await expect(cardField(page)).toBeEditable();
  await expect(navigation(page)).toHaveCount(0);
  await cardField(page).fill('qa-fresh-card');
  await activate(page).click();
  await expect(navigation(page)).toBeVisible();
});

const checking: UpdateStatus = {
  admission: 'checking',
  phase: 'checking',
  error_code: null,
  current_version: '0.1.26',
  target_version: null,
  last_attempted: null,
  last_checked: null,
  notes: '',
  downloaded: 0,
  total: null,
  bytes_per_second: null,
  remaining_seconds: null,
  message: '正在核验软件版本。',
};

test('进入期间不显示独立更新页，必要升级在原窗口完成并保留安装动作', async ({ page }) => {
  await openYouTube(page, { youtubeAccount: activeAccount, softwareUpdate: checking });
  await page.goto('/');
  await expect(page.getByRole('main').getByRole('status')).toContainText('进入工作台');
  await expect(page.getByRole('button', { name: '查看版本详情' })).toHaveCount(0);
  expect(await modes(page)).toEqual(['auth']);
  await page.evaluate(() => {
    const update = window.__publisherTest!.softwareUpdate!;
    update.admission = 'required';
    update.phase = 'ready';
    update.target_version = '0.1.27';
    document.dispatchEvent(new Event('visibilitychange'));
  });
  await expect(page.getByRole('button', { name: '重启并安装' })).toBeVisible();
  await expect(page.getByRole('button', { name: '切换账号' })).toBeVisible();
  await expect(navigation(page)).toHaveCount(0);
  await expect(page.getByRole('heading', { name: '需要更新才能继续' })).toBeVisible();
  await expect(page.getByRole('button', { name: '账号与授权' })).toHaveCount(0);
  await expect(page.locator('.software-update-frame')).toHaveCount(0);
  await page.getByRole('button', { name: '重启并安装' }).click();
  expect(await updateActions(page)).not.toContain('install');
  await page.getByRole('button', { name: '确认重启' }).click();
  await expect.poll(() => updateActions(page)).toContain('install');
  expect(await modes(page)).toEqual(['auth']);
});

test('工作台已打开但快照读取失败时只重读，不重复登录工作台', async ({ page }) => {
  await pauseClock(page);
  await openYouTube(page, { youtubeAccount: activeAccount });
  await holdEntry(page, 'enter');
  await page.goto('/');
  await reached(page, 'enter');
  await page.evaluate(() => {
    window.__publisherTest!.failSnapshot = true;
  });
  await release(page, 'enter');
  await expect(page.getByRole('alert')).toBeVisible();
  await page.evaluate(() => {
    window.__publisherTest!.failSnapshot = false;
  });
  await page.getByRole('button', { name: '刷新状态' }).click();
  await expect(navigation(page)).toBeVisible();
  const entries = await page.evaluate(
    () =>
      window.__publisherTest!.calls.filter(({ command }) => command === 'youtube_workspace_login')
        .length,
  );
  expect(entries).toBe(1);
});

const updateActions = (page: Page) =>
  page.evaluate(() =>
    window
      .__publisherTest!.calls.filter((c) => c.command === 'publisher_update')
      .map((c) => Reflect.get(Object(c.args), 'action')),
  );

test('明确未获准进入时原窗口可重试，恢复后只放大一次', async ({ page }) => {
  await openYouTube(page, { youtubeAccount: activeAccount, softwareUpdate: checking });
  await page.goto('/');
  await expect(page.getByRole('main').getByRole('status')).toContainText('进入工作台');
  await expect(page.getByRole('button', { name: '查看版本详情' })).toHaveCount(0);
  await page.evaluate(() => {
    Object.assign(window.__publisherTest!.softwareUpdate!, {
      admission: 'required',
      phase: 'available',
      target_version: '2.0.1',
    });
    document.dispatchEvent(new Event('visibilitychange'));
  });
  await expect(page.getByRole('button', { name: '下载更新' })).toBeEnabled();
  await page.evaluate(() => {
    const update = window.__publisherTest!.softwareUpdate!;
    update.admission = 'failed';
    update.phase = 'failed';
    update.message = '版本检查失败，请重试。';
    document.dispatchEvent(new Event('visibilitychange'));
  });
  await expect(page.getByRole('button', { name: '重试更新' })).toBeEnabled();
  await expect(navigation(page)).toHaveCount(0);
  await expect(page.getByRole('alert')).toContainText('版本检查失败');
  await page.evaluate(() =>
    Object.assign(window.__publisherTest!.softwareUpdate!, {
      admission: 'allowed',
      phase: 'latest',
      message: '已通过核验。',
      last_checked: Math.floor(Date.now() / 1000),
    }),
  );
  await page.getByRole('button', { name: '重试更新' }).click();
  await expect(navigation(page)).toBeVisible();
  expect(await updateActions(page)).toContain('check');
  expect(await modes(page)).toEqual(['auth', 'workspace']);
});

const licenseRequired = {
  ...checking,
  phase: 'idle',
  admission: 'license_required',
  message: '请刷新授权。',
} satisfies UpdateStatus;

test('授权异常保留刷新与直接切换，未进入工作台不打开旧授权页和退出确认', async ({ page }) => {
  await openYouTube(page, { youtubeAccount: activeAccount, softwareUpdate: licenseRequired });
  await page.goto('/');
  await expect(page.getByRole('heading', { name: '请重新确认账号授权' })).toBeVisible();
  await expect(page.getByRole('button', { name: '刷新状态' })).toBeEnabled();
  await expect(page.getByText(/管理授权文件|返回版本核验|Publisher LIC/)).toHaveCount(0);
  await expect(navigation(page)).toHaveCount(0);
  await page.getByRole('button', { name: '切换账号' }).click();
  await expect(login(page)).toBeVisible();
  await expect(page.getByRole('dialog')).toHaveCount(0);
  expect(await accountCalls(page, 'logout')).toHaveLength(1);
  expect(
    await page.evaluate(
      () => window.__publisherTest!.calls.filter((c) => c.command === 'platform_logout').length,
    ),
  ).toBe(1);
  expect(await modes(page)).toEqual(['auth']);
});

test('授权失效后手动刷新重新取得工作区权限', async ({ page }) => {
  await openYouTube(page, { youtubeAccount: activeAccount, softwareUpdate: licenseRequired });
  await page.goto('/');
  const refresh = page.getByRole('button', { name: '刷新状态' });
  await expect(refresh).toBeVisible();
  await page.evaluate(() =>
    Object.assign(window.__publisherTest!.softwareUpdate!, {
      admission: 'development',
      phase: 'development',
    }),
  );
  await refresh.click();
  await expect(navigation(page)).toBeVisible();
  expect(
    await page.evaluate(() =>
      window.__publisherTest!.calls.some((c) => c.command === 'platform_refresh'),
    ),
  ).toBe(true);
  expect(await modes(page)).toEqual(['auth', 'workspace']);
});

test('普通更新仅在应用设置处理，后台检查失败不影响工作台', async ({ page }) => {
  await openYouTube(page, {
    youtubeAccount: activeAccount,
    softwareUpdate: {
      ...checking,
      admission: 'allowed',
      phase: 'available',
      target_version: '0.1.27',
      last_checked: Math.floor(Date.now() / 1000),
    },
  });
  await page.setViewportSize({ width: 1280, height: 900 });
  await page.goto('/');
  await expect(navigation(page)).toBeVisible();
  await expect(page.getByRole('button', { name: '软件更新', exact: true })).toHaveCount(0);
  const settings = navigation(page).getByRole('button', { name: '应用设置' });
  await expect(settings).toHaveAccessibleDescription(/可用更新/);
  await settings.click();
  const card = page.getByRole('region', { name: '软件更新' });
  await expect(card.getByText('可用更新 v0.1.27')).toBeVisible();
  await card.getByRole('button', { name: '下载更新' }).click();
  expect(await updateActions(page)).toContain('download');
  await page.evaluate(() => {
    Object.assign(window.__publisherTest!.softwareUpdate!, {
      phase: 'failed',
      message: '更新服务连接失败。',
    });
    document.dispatchEvent(new Event('visibilitychange'));
  });
  await expect(card.getByRole('button', { name: '重试更新' })).toBeEnabled();
  await expect(navigation(page)).toBeVisible();
  await navigation(page).getByRole('button', { name: '账号与授权' }).click();
  await page.getByRole('button', { name: '退出登录', exact: true }).last().click();
  await expect(page.getByRole('dialog', { name: '退出登录？' })).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(navigation(page)).toBeVisible();
  expect(await accountCalls(page, 'logout')).toHaveLength(0);
});

test('YouTube 热加载开发版显示检查更新及原因，不触发在线升级', async ({ page }, info) => {
  await openYouTube(page, { youtubeAccount: activeAccount });
  await page.goto('/');
  await navigation(page).getByRole('button', { name: '应用设置' }).click();
  const card = page.getByRole('region', { name: '软件更新' });
  await expect(card.getByText('v0.1.26', { exact: true })).toBeVisible();
  const check = card.getByRole('button', { name: '检查更新', exact: true });
  await expect(check).toBeVisible();
  await expect(check).toBeDisabled();
  await expect(check).toHaveAccessibleDescription(/热加载开发版.*在线升级仅限正式版/);
  await expect(card.getByRole('button', { name: /下载更新|重启并安装/ })).toHaveCount(0);
  for (const width of [1280, 760]) {
    await page.setViewportSize({ width, height: 900 });
    await card.scrollIntoViewIfNeeded();
    await expect(check).toBeInViewport({ ratio: 1 });
    expect(await card.evaluate((node) => node.scrollWidth <= node.clientWidth)).toBe(true);
    await card.screenshot({ path: info.outputPath(`development-${width}.png`) });
  }
  expect(await updateActions(page)).toEqual(['status']);
});

test('授权无效时不读取业务信息，切换账号失败保留错误和重试', async ({ page }) => {
  await openYouTube(page, { youtubeAccount: activeAccount }, true);
  await page.addInitScript(() => {
    window.__publisherTest!.snapshot.account.access!.canStart = false;
    const bridge = Reflect.get(window, '__TAURI_INTERNALS__');
    const invoke = Reflect.get(bridge, 'invoke');
    if (typeof invoke !== 'function') throw Error('Missing desktop bridge');
    Reflect.set(
      bridge,
      'invoke',
      async (command: string, args?: { command?: { action?: string } }) => {
        if (command === 'youtube_access' && args?.command?.action === 'logout') {
          Reflect.set(bridge, 'invoke', invoke);
          throw { code: 'operation_failed', message: '切换暂未完成，请重试。' };
        }
        return Reflect.apply(invoke, bridge, [command, args]);
      },
    );
  });
  await page.goto('/');
  const change = page.getByRole('button', { name: '切换账号' });
  await expect(change).toBeEnabled();
  await change.click();
  await expect(page.getByRole('alert')).toBeVisible();
  await expect(navigation(page)).toHaveCount(0);
  expect(
    await page.evaluate(() =>
      window.__publisherTest!.calls.filter(
        (c) => c.command === 'publisher_check_ai_service' || c.command === 'platform_logout',
      ),
    ),
  ).toHaveLength(0);
  await change.click();
  await expect(login(page)).toBeVisible();
});

test('必要更新在小窗显示真实进度，安装中禁止切换账号或关闭窗口', async ({ page }) => {
  await openYouTube(
    page,
    {
      youtubeAccount: activeAccount,
      softwareUpdate: {
        ...checking,
        admission: 'required',
        phase: 'downloading',
        downloaded: 1024,
        total: 4096,
        message: '正在下载更新。',
      },
    },
    true,
  );
  await page.goto('/');
  const bar = page.getByRole('progressbar', { name: '更新包下载进度' });
  await expect(bar).toHaveAttribute('value', '1024');
  await expect(bar).toHaveAttribute('max', '4096');
  await page.evaluate(() => {
    Object.assign(window.__publisherTest!.softwareUpdate!, {
      phase: 'installing',
      message: '正在安装更新。',
    });
    document.dispatchEvent(new Event('visibilitychange'));
  });
  await expect(page.getByRole('button', { name: '切换账号' })).toBeDisabled();
  await page.getByRole('button', { name: '关闭窗口' }).click();
  await expect(page.getByRole('alert')).toContainText('正在准备安装');
  await expect(navigation(page)).toHaveCount(0);
  expect(await modes(page)).toEqual(['auth']);
});

test('工作台使用中重新要求核验时保留草稿及退出确认，不缩小工作区', async ({ page }) => {
  const allowed = {
    ...checking,
    admission: 'allowed',
    phase: 'latest',
    last_checked: Math.floor(Date.now() / 1000),
  } satisfies UpdateStatus;
  await openYouTube(page, { youtubeAccount: activeAccount, softwareUpdate: allowed }, true);
  await page.setViewportSize({ width: 1280, height: 900 });
  await page.goto('/');
  await navigation(page).getByRole('button', { name: '应用设置' }).click();
  const proxy = page.getByLabel('服务代理', { exact: true });
  await proxy.fill('http://127.0.0.1:7890');
  const setStatus = (next: UpdateStatus) =>
    page.evaluate((value) => {
      window.__publisherTest!.softwareUpdate = value;
      document.dispatchEvent(new Event('visibilitychange'));
    }, next);
  await setStatus(licenseRequired);
  const change = page.getByRole('button', { name: '切换账号' });
  await expect(change).toBeVisible();
  await expect(navigation(page)).toHaveCount(0);
  await change.click();
  const draft = page.getByRole('dialog', { name: '保存当前修改？' });
  await expect(draft).toBeVisible();
  await draft.getByRole('button', { name: '取消' }).click();
  await setStatus(allowed);
  await expect(proxy).toHaveValue('http://127.0.0.1:7890');
  await page.getByRole('button', { name: '放弃修改' }).click();
  await setStatus(licenseRequired);
  await change.click();
  await expect(page.getByRole('dialog', { name: '退出登录？' })).toBeVisible();
  await page.keyboard.press('Escape');
  expect(await accountCalls(page, 'logout')).toHaveLength(0);
  expect(await modes(page)).toEqual(['auth', 'workspace']);
});

test('首次读取更新状态中断不拦截已授权工作台，自动恢复后清除旧告警', async ({ page }) => {
  await pauseClock(page);
  await openYouTube(page, { youtubeAccount: activeAccount, softwareUpdate: checking });
  await page.addInitScript(() => {
    const bridge = Reflect.get(window, '__TAURI_INTERNALS__');
    const invoke = Reflect.get(bridge, 'invoke');
    if (typeof invoke !== 'function') throw Error('Missing desktop bridge');
    Reflect.set(bridge, 'invoke', async (command: string, args: unknown) => {
      if (command === 'publisher_update') {
        Reflect.set(bridge, 'invoke', invoke);
        throw Error('Status unavailable');
      }
      return Reflect.apply(invoke, bridge, [command, args]);
    });
  });
  await page.goto('/');
  await expect(navigation(page)).toBeVisible();
  await navigation(page).getByRole('button', { name: '应用设置' }).click();
  const card = page.getByRole('region', { name: '软件更新' });
  await expect(card.getByRole('alert')).toContainText('软件更新状态暂不可用');
  await expect(card.getByRole('button', { name: '刷新状态' })).toBeEnabled();
  await page.evaluate(() =>
    Object.assign(window.__publisherTest!.softwareUpdate!, {
      admission: 'development',
      phase: 'development',
    }),
  );
  await page.clock.runFor(2000);
  await expect(card.getByRole('alert')).toHaveCount(0);
  await expect(card.getByText(/热加载开发版/)).toBeVisible();
  await expect(card.getByRole('button', { name: '检查更新' })).toBeDisabled();
  await expect(navigation(page)).toBeVisible();
  expect(await modes(page)).toEqual(['auth', 'workspace']);
});

test('有后台任务的入口需先暂停，不能直接退出账号或安装', async ({ page }) => {
  await openYouTube(
    page,
    {
      youtubeAccount: activeAccount,
      softwareUpdate: {
        ...checking,
        admission: 'required',
        phase: 'ready',
        message: '请先暂停任务。',
      },
    },
    true,
  );
  await page.addInitScript(() => {
    const snapshot = window.__publisherTest!.snapshot;
    snapshot.workspace_ready = false;
    snapshot.background_work.tasks = true;
  });
  await page.goto('/');
  const change = page.getByRole('button', { name: '切换账号' });
  const install = page.getByRole('button', { name: '重启并安装' });
  await expect(change).toBeDisabled();
  await expect(install).toBeDisabled();
  await page.getByRole('button', { name: '暂停当前任务' }).click();
  await expect(install).toBeEnabled();
  await expect(change).toBeEnabled();
  expect(await accountCalls(page, 'logout')).toHaveLength(0);
});
