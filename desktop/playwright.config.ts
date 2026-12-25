import { defineConfig } from '@playwright/test';

const isWindows = process.platform === 'win32';
const npmCommand = isWindows ? 'npm.cmd' : 'npm';
const port = 5297;
const baseURL = `http://127.0.0.1:${port}`;

export default defineConfig({
  testDir: './tests/ui',
  workers: isWindows ? 1 : 4,
  use: {
    channel: isWindows ? 'msedge' : 'chrome',
    baseURL,
    viewport: { width: 1100, height: 730 },
    screenshot: 'only-on-failure',
    trace: 'retain-on-failure',
  },
  webServer: {
    env: { VIDEO_PUBLISHER_UI_TEST: '1' },
    command: `${npmCommand} run dev:web -- --port ${port}`,
    url: baseURL,
    reuseExistingServer: false,
  },
});
