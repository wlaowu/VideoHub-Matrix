import type { Page } from '@playwright/test';
import { installBridge } from './bridge';

type BridgeOptions = NonNullable<Parameters<typeof installBridge>[3]>;
export type YouTubeTestAccount = NonNullable<BridgeOptions['youtubeAccount']>;

export const email = 'creator@example.test';
export const password = 'test-password-2026';
export const activeAccount = {
  access: 'active',
  email,
  member_id: 'synthetic-youtube-owner',
  registered: true,
  card_id: 'synthetic-card',
  card_state: 'active',
  activated_at: '2026-12-09T00:00:00Z',
  expires_at: '2099-01-01T00:00:00Z',
  points: '42',
  sessions: [{ device: '工作电脑', current: true, expires: '2099-01-01T00:00:00Z' }],
  created_at: '2026-12-07T00:00:00Z',
} satisfies YouTubeTestAccount;

export const navigation = (page: Page) => page.getByRole('navigation', { name: '主导航' });
export const login = (page: Page) => page.getByRole('button', { name: /^登\s*录$/ });
export const emailField = (page: Page) =>
  page.getByLabel(/邮箱/, { exact: false }).and(page.locator('input[type=email]'));
export const cardField = (page: Page) => page.getByRole('textbox', { name: '授权卡密' });
export const activate = (page: Page) => page.getByRole('button', { name: /激活/ });
export const codeField = (page: Page) => page.getByRole('textbox', { name: '邮箱验证码' });
export const sendCode = (page: Page) => page.getByRole('button', { name: /^(?:发送|获取)验证码$/ });
export const countdown = (page: Page, seconds: number) =>
  page.getByRole('button', { name: new RegExp(`^${seconds}\\s*(?:s|秒)(?:后重发)?$`) });

export function openYouTube(page: Page, options: BridgeOptions = {}, signedIn = false) {
  return installBridge(
    page,
    signedIn,
    (snapshot) => {
      snapshot.account.workspace_provider = 'youtube';
    },
    options,
  );
}

export function serverAccount(page: Page, account: YouTubeTestAccount | null) {
  return page.evaluate((status) => {
    window.__publisherTest!.youtubeAccount = status;
  }, account);
}

export function accountCalls(page: Page, action: string) {
  return page.evaluate((expectedAction) => {
    return window
      .__publisherTest!.calls.filter(({ command }) => command === 'youtube_access')
      .map(({ args }) => Reflect.get(Object(args), 'command'))
      .filter((input) => input?.action === expectedAction);
  }, action);
}

export async function pauseClock(page: Page) {
  const now = Date.now();
  await page.clock.install({ time: now });
  await page.clock.pauseAt(now + 1000);
}
