import { requestLogout } from './account-menu';
import { test, expect } from '@playwright/test';
import { installBridge } from './bridge';

for (const legacy of [
  { available: true, sourceRequired: false },
  { available: false, sourceRequired: true },
  { available: true, sourceRequired: true },
]) {
  test(`account omits legacy workspace entry for ${JSON.stringify(legacy)}`, async ({ page }) => {
    await installBridge(page, true, (snapshot) => {
      snapshot.account.legacy_available = legacy.available;
      snapshot.account.legacy_source_required = legacy.sourceRequired;
    });
    await page.goto('/');
    await page.getByRole('button', { name: '账号与授权', exact: true }).click();
    await expect(page.getByRole('heading', { name: '历史工作区', exact: true })).toHaveCount(0);
    await expect(page.getByRole('button', { name: '认领历史数据', exact: true })).toHaveCount(0);
    await expect(page.locator('.account-legacy')).toHaveCount(0);
    await page.getByRole('button', { name: '刷新账号状态', exact: true }).click();
    await expect(page.getByRole('heading', { name: 'test@example.test' })).toBeVisible();
    await expect(page.getByRole('heading', { name: '发布授权', exact: true })).toBeVisible();
    await expect(page.getByRole('heading', { name: '当前登录', exact: true })).toBeVisible();
    expect(
      await page.evaluate(() =>
        window.__publisherTest?.calls.filter((call) =>
          ['claim_legacy', 'claim_legacy_folder'].includes(call.command),
        ),
      ),
    ).toEqual([]);
  });
}

test('signed out gates workspace; failed login keeps identity and clears password as source does', async ({
  page,
}, testInfo) => {
  await page.setViewportSize({ width: 720, height: 560 });
  await installBridge(page, false);
  await page.goto('/');
  await expect(page.getByRole('navigation', { name: '主导航' })).toHaveCount(0);
  await expect(page.getByRole('heading', { name: '账号与授权', exact: true })).toHaveCount(0);
  await page.getByLabel('邮箱', { exact: true }).fill('person@example.test');
  await page.getByLabel('密码', { exact: true }).fill('synthetic-password');
  await page.getByRole('button', { name: '登录', exact: true }).click();
  await expect(page.getByRole('alert')).toHaveText('邮箱或密码不正确。');
  await expect(page.getByLabel('邮箱', { exact: true })).toHaveValue('person@example.test');
  await expect(page.getByLabel('密码', { exact: true })).toHaveValue('');
  await expect(page.getByRole('alert')).toBeFocused();
  await expect(page.getByRole('button', { name: '登录', exact: true })).toBeInViewport();
  await page.screenshot({ path: testInfo.outputPath('login-error.png') });
});

test('auth screens keep platform configuration internal and polling preserves email', async ({
  page,
}) => {
  await installBridge(page, false);
  await page.goto('/');
  for (const next of ['创建账号', '返回登录', '忘记密码？']) {
    await expect(page.getByText('平台连接设置', { exact: true })).toHaveCount(0);
    await expect(page.getByLabel('平台基础地址')).toHaveCount(0);
    await expect(page.getByLabel('账号服务代理（可选）')).toHaveCount(0);
    await expect(page.getByRole('button', { name: '保存连接' })).toHaveCount(0);
    await page.getByRole('button', { name: next, exact: true }).click();
  }
  await expect(page.getByLabel('平台基础地址')).toHaveCount(0);
  await page.getByLabel('邮箱', { exact: true }).fill('person@example.test');
  await page.waitForTimeout(2300);
  await expect(page.getByLabel('邮箱', { exact: true })).toBeFocused();
  await expect(page.getByLabel('邮箱', { exact: true })).toHaveValue('person@example.test');
  expect(
    await page.evaluate(() =>
      window.__publisherTest?.calls.some((call) => call.command === 'platform_configure'),
    ),
  ).toBe(false);
});

test('logout confirmation traps keyboard, escapes and returns focus', async ({ page }) => {
  await installBridge(page);
  await page.goto('/');
  const opener = page.getByRole('button', { name: '账号菜单', exact: true });
  await requestLogout(page);
  const dialog = page.getByRole('dialog');
  await expect(dialog.getByRole('button', { name: '取消', exact: true })).toBeFocused();
  await page.keyboard.press('Shift+Tab');
  await expect(dialog.getByRole('button', { name: '关闭弹窗', exact: true })).toBeFocused();
  await page.keyboard.press('Shift+Tab');
  await expect(dialog.getByRole('button', { name: '退出登录', exact: true })).toBeFocused();
  await page.keyboard.press('Tab');
  await expect(dialog.getByRole('button', { name: '关闭弹窗', exact: true })).toBeFocused();
  await page.keyboard.press('Escape');
  await expect(dialog).toHaveCount(0);
  await expect(opener).toBeFocused();
});

for (const scheme of ['light', 'dark'] as const) {
  for (const width of [1280, 608]) {
    test(`account without legacy workspace remains aligned ${scheme} ${width}`, async ({
      page,
    }, info) => {
      await page.emulateMedia({ colorScheme: scheme, reducedMotion: 'reduce' });
      await page.setViewportSize({ width, height: 560 });
      await installBridge(page);
      await page.goto('/');
      await page.getByRole('button', { name: '账号与授权', exact: true }).click();
      await expect(page.locator('.account-page > section')).toHaveCount(1);
      await expect(
        page.locator('.account-page').getByRole('region', { name: '当前软件账号', exact: true }),
      ).toBeVisible();
      expect(
        await page
          .locator('.account-page')
          .evaluate((node) => node.scrollWidth <= node.clientWidth),
      ).toBe(true);
      await page.screenshot({
        path: info.outputPath(`account-${scheme}-${width}.png`),
        fullPage: true,
      });
    });
  }
}

test('logout and successful login switch frames; account never contains credentials', async ({
  page,
}) => {
  await installBridge(page, true, undefined, { loginSucceeds: true });
  await page.goto('/');
  await page.getByRole('button', { name: '账号与授权', exact: true }).click();
  await expect(page.getByRole('heading', { name: 'test@example.test' })).toBeVisible();
  await expect(page.getByLabel('密码', { exact: true })).toHaveCount(0);
  await requestLogout(page);
  await page.getByRole('dialog').getByRole('button', { name: '退出登录', exact: true }).click();
  await expect(page.getByRole('navigation')).toHaveCount(0);
  await expect(page.getByRole('alert')).toHaveCount(0);
  await expect(page.getByRole('button', { name: '最大化窗口' })).toBeVisible();
  await page.getByLabel('邮箱', { exact: true }).fill('test@example.test');
  await page.getByLabel('密码', { exact: true }).fill('synthetic-password');
  await page.getByRole('button', { name: '登录', exact: true }).click();
  await expect(page.getByRole('heading', { name: '任务工作台' })).toBeVisible();
  await expect(page.getByLabel('密码', { exact: true })).toHaveCount(0);
  const modes = await page.evaluate(() =>
    window.__publisherTest?.calls
      .filter((call) => call.command === 'set_window_mode')
      .map((call) => call.args),
  );
  expect(modes).toEqual(expect.arrayContaining([{ mode: 'workspace' }, { mode: 'auth' }]));
});

test('signed in without workspace stays on account and shows authorization status', async ({
  page,
}) => {
  await installBridge(page, true, (snapshot) => {
    snapshot.workspace_ready = false;
    snapshot.settings = null;
    if (snapshot.account.access) {
      snapshot.account.access.canStart = false;
      snapshot.account.access.state = 'registered';
    }
  });
  await page.goto('/');
  await expect(page.getByRole('heading', { name: '账号与授权', exact: true })).toBeVisible();
  await expect(page.getByText('发布业务尚未开通', { exact: true })).toBeVisible();
  await expect(page.getByLabel('密码', { exact: true })).toHaveCount(0);
  await expect(page.getByRole('button', { name: '任务工作台', exact: true })).toBeDisabled();
});

test('account validation stays inline and rejects incomplete requests before IPC', async ({
  page,
}, testInfo) => {
  await installBridge(page, false);
  await page.setViewportSize({ width: 720, height: 600 });
  await page.goto('/');
  await expect(page.locator('.auth-form')).toHaveAttribute('novalidate', '');
  await page.locator('.auth-form').evaluate((form) => {
    form.addEventListener('invalid', () => form.setAttribute('data-native-invalid', 'true'), true);
  });
  const email = page.getByLabel('邮箱', { exact: true });
  const password = page.getByLabel('密码', { exact: true });
  await page.getByRole('button', { name: '登录', exact: true }).click();
  await expect(email).toBeFocused();
  await expect(page.locator('#auth-email-error')).toHaveText('请输入邮箱地址。');
  await expect(page.locator('#auth-password-error')).toHaveText('请输入密码。');
  await email.fill('sadasda');
  await password.fill('synthetic-password');
  await page.getByRole('button', { name: '登录', exact: true }).click();
  await expect(email).toBeFocused();
  await expect(email).toHaveAttribute('aria-invalid', 'true');
  await expect(page.locator('#auth-email-error')).toHaveText('请输入正确的邮箱地址。');
  await expect(page.locator('.auth-form')).not.toHaveAttribute('data-native-invalid', 'true');
  expect(
    await page.evaluate(() =>
      window.__publisherTest?.calls.filter((call) => call.command === 'platform_login'),
    ),
  ).toEqual([]);
  await page.screenshot({ path: testInfo.outputPath('inline-email-error.png') });
  await email.fill('person@example.test');
  await expect(page.locator('#auth-email-error')).toHaveCount(0);
  await email.focus();
  expect(
    await email.evaluate((input) => {
      const css = getComputedStyle(input);
      return { outline: css.outlineStyle, shadow: css.boxShadow };
    }),
  ).toEqual({ outline: 'none', shadow: 'none' });
  await page.getByRole('button', { name: '创建账号', exact: true }).click();
  await page.getByLabel('密码', { exact: true }).fill('synthetic-password');
  await page.getByRole('button', { name: '注册账号', exact: true }).click();
  await expect(page.getByLabel('邮箱验证码')).toBeFocused();
  await expect(page.locator('#auth-code-error')).toHaveText('请输入邮箱验证码。');
  expect(
    await page.evaluate(() =>
      window.__publisherTest?.calls.filter((call) => call.command === 'platform_register'),
    ),
  ).toEqual([]);
  const modes = await page.evaluate(() =>
    window.__publisherTest?.calls
      .filter((call) => call.command === 'set_window_mode')
      .map((call) => call.args),
  );
  expect(modes).toContainEqual({ mode: 'auth-expanded' });
  await page.getByRole('button', { name: '最大化窗口', exact: true }).click();
  expect(
    await page.evaluate(() =>
      window.__publisherTest?.calls.some(
        (call) => call.command === 'plugin:window|toggle_maximize',
      ),
    ),
  ).toBe(true);
});

test('password fields render one app reveal control after keyboard input in Chromium and Edge', async ({
  page,
}, testInfo) => {
  await installBridge(page, false);
  await page.goto('/');
  const session = await page.context().newCDPSession(page);
  const isEdge = await page.evaluate(() => /Edg\//.test(navigator.userAgent));
  type EngineNode = {
    nodeId: number;
    attributes?: string[];
    children?: EngineNode[];
    shadowRoots?: EngineNode[];
  };
  for (const theme of ['light', 'dark']) {
    await page.emulateMedia({ colorScheme: theme === 'light' ? 'light' : 'dark' });
    for (const zoom of [1, 1.25]) {
      await page.setViewportSize({ width: 720, height: 600 });
      await page.evaluate((value) => {
        document.documentElement.style.zoom = String(value);
      }, zoom);
      const password = page.getByLabel('密码', { exact: true });
      await password.fill('');
      await password.pressSequentially('Synthetic-long-password-0123456789');
      const tree = await session.send('DOM.getDocument', { depth: -1, pierce: true });
      const nativeReveal: EngineNode[] = [];
      const visit = (node: EngineNode) => {
        if (node.attributes?.includes('password-reveal')) nativeReveal.push(node);
        for (const child of [...(node.children ?? []), ...(node.shadowRoots ?? [])]) visit(child);
      };
      visit(tree.root);
      if (isEdge) {
        expect(
          nativeReveal.length,
          'Edge user-agent password reveal must be inspected',
        ).toBeGreaterThan(0);
      }
      let rendered = false;
      for (const node of nativeReveal) {
        try {
          const box = await session.send('DOM.getBoxModel', { nodeId: node.nodeId });
          if (box.model.width > 0 && box.model.height > 0) rendered = true;
        } catch (error) {
          if (!(error instanceof Error) || !error.message.includes('Could not compute box model'))
            throw error;
        }
      }
      await page.screenshot({ path: testInfo.outputPath(`password-${theme}-${zoom}.png`) });
      expect(rendered, 'Browser reveal must not overlap the app reveal button').toBe(false);
      const toggle = page.getByRole('button', { name: '显示密码', exact: true });
      await expect(toggle).toHaveCount(1);
      await toggle.click();
      await expect(password).toHaveAttribute('type', 'text');
      await expect(page.getByRole('button', { name: '隐藏密码', exact: true })).toHaveAttribute(
        'aria-pressed',
        'true',
      );
      await page.keyboard.press('Space');
      await expect(password).toHaveAttribute('type', 'password');
    }
  }
  expect(
    await page.evaluate(() =>
      window.__publisherTest?.calls.filter((call) => call.command === 'platform_login'),
    ),
  ).toEqual([]);
});

test('auth feedback clears on editing and mode change; fresh errors own their expiry timer', async ({
  page,
}) => {
  await page.clock.install();
  await installBridge(page, false);
  await page.goto('/');
  await page.getByLabel('邮箱', { exact: true }).fill('person@example.test');
  const failLogin = async () => {
    await page.getByLabel('密码', { exact: true }).fill('synthetic-password');
    await page.getByRole('button', { name: '登录', exact: true }).click();
    await expect(page.getByRole('alert')).toHaveText('邮箱或密码不正确。');
  };
  await failLogin();
  await page.getByLabel('邮箱', { exact: true }).fill('next@example.test');
  await expect(page.getByRole('alert')).toHaveCount(0);
  await failLogin();
  await page.getByRole('button', { name: '创建账号', exact: true }).click();
  await expect(page.getByRole('alert')).toHaveCount(0);
  await page.getByRole('button', { name: '返回登录', exact: true }).click();
  await failLogin();
  await page.clock.fastForward(3000);
  await failLogin();
  await page.clock.fastForward(2100);
  await expect(page.getByRole('alert')).toHaveText('邮箱或密码不正确。');
  await page.clock.fastForward(3100);
  await expect(page.getByRole('alert')).toHaveCount(0);
  await expect(page.getByLabel('密码', { exact: true })).toBeFocused();
});

test('login mode links clear secrets; theme writes only its own field', async ({ page }) => {
  await installBridge(page, false);
  await page.goto('/');
  await page.getByLabel('邮箱', { exact: true }).fill('test@example.test');
  await page.getByLabel('密码', { exact: true }).fill('synthetic-password');
  await page.getByRole('button', { name: '显示密码', exact: true }).click();
  await expect(page.getByLabel('密码', { exact: true })).toHaveAttribute('type', 'text');
  await page.getByRole('button', { name: '忘记密码？', exact: true }).click();
  await expect(page.getByRole('heading', { name: '找回密码', exact: true })).toBeFocused();
  await expect(page.getByLabel('新密码', { exact: true })).toHaveValue('');
  await expect(page.getByLabel('邮箱', { exact: true })).toHaveValue('test@example.test');
  await page.getByRole('button', { name: '返回登录' }).click();
  await page.getByRole('button', { name: '切换浅色或深色主题' }).click();
  await expect(page.locator('html')).toHaveAttribute('data-theme', 'dark');
  const writes = await page.evaluate(() =>
    window.__publisherTest?.calls.filter(
      (call) => call.command === 'save_theme' || call.command === 'save_settings',
    ),
  );
  expect(writes).toEqual([{ command: 'save_theme', args: { theme: 'dark' } }]);
});

test('expired login permits pausing active tasks and blocks closing without exposing tasks', async ({
  page,
}) => {
  await installBridge(page, false, (snapshot) => {
    Object.assign(snapshot, {
      background_work: { tasks: true, branding: false },
    });
  });
  await page.goto('/');
  await expect(page.getByRole('heading', { name: '登录 VideoHub' })).toBeVisible();
  await expect(page.getByRole('navigation')).toHaveCount(0);
  await page.getByRole('button', { name: '关闭窗口' }).click();
  expect(
    await page.evaluate(() =>
      window.__publisherTest?.calls.filter((call) => call.command === 'plugin:window|close'),
    ),
  ).toEqual([]);
  const stop = page.getByRole('button', {
    name: '暂停后台任务',
  });
  await expect(stop).toBeVisible();
  await page.evaluate(() => {
    if (window.__publisherTest) window.__publisherTest.failCancellation = true;
  });
  await stop.click();
  await expect(page.getByRole('alert').filter({ hasText: /请求未完成/ })).toBeVisible();
  await expect(stop).toBeEnabled();
  await page.getByRole('button', { name: '关闭窗口' }).click();
  expect(
    await page.evaluate(() =>
      window.__publisherTest?.calls.filter((call) => call.command === 'plugin:window|close'),
    ),
  ).toEqual([]);
  await page.evaluate(() => {
    if (window.__publisherTest) window.__publisherTest.failCancellation = false;
  });
  await stop.click();
  await expect(stop).toHaveCount(0);
  await page.getByRole('button', { name: '关闭窗口' }).click();
  expect(
    await page.evaluate(
      () =>
        window.__publisherTest?.calls.filter((call) => call.command === 'plugin:window|close')
          .length,
    ),
  ).toBe(1);
});
