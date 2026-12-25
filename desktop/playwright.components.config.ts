import { defineConfig } from '@playwright/test';

const isWindows = process.platform === 'win32';
const npmCommand = isWindows ? 'npm.cmd' : 'npm';

export default defineConfig({
  testDir: './tests/ui',
  outputDir: './artifacts/shared-ui-results',
  workers: 1,
  use: {
    channel: isWindows ? 'msedge' : 'chrome',
    baseURL: 'http://127.0.0.1:5201',
    viewport: { width: 1280, height: 900 },
    reducedMotion: 'reduce',
  },
  webServer: {
    env: { VIDEO_PUBLISHER_UI_TEST: '1' },
    command: `${npmCommand} run dev:web -- --port 5201 --strictPort`,
    url: 'http://127.0.0.1:5201',
    reuseExistingServer: false,
  },
});
