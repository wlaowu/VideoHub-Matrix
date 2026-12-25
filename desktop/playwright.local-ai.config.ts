import { defineConfig } from '@playwright/test';

const isWindows = process.platform === 'win32';
const npmCommand = isWindows ? 'npm.cmd' : 'npm';

export default defineConfig({
  testDir: './tests/local-ai-ui',
  workers: 1,
  use: {
    channel: isWindows ? 'msedge' : 'chrome',
    baseURL: 'http://127.0.0.1:5198',
    viewport: { width: 1100, height: 800 },
  },
  webServer: {
    command: `${npmCommand} run dev:ai:web`,
    url: 'http://127.0.0.1:5198',
    reuseExistingServer: false,
  },
});
