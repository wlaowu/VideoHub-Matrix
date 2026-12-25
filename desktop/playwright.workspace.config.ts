import { defineConfig } from '@playwright/test';

export default defineConfig({
  testDir: './tests/ui',
  outputDir: './artifacts/workspace-redesign/ui-results',
  workers: 1,
  use: {
    channel: 'msedge',
    baseURL: 'http://127.0.0.1:5198',
    viewport: { width: 1280, height: 900 },
  },
  webServer: {
    command: 'npm.cmd run dev:web -- --port 5198 --strictPort',
    url: 'http://127.0.0.1:5198',
    reuseExistingServer: false,
  },
});
