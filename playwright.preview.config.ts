import { defineConfig, devices } from '@playwright/test';

import { PREVIEW_SMOKE_AUTH_STATE_FILE, previewSmokeBaseUrl } from './tests/preview/env';

export default defineConfig({
  testDir: './tests/preview',
  fullyParallel: false,
  globalSetup: './tests/preview/global.setup.ts',
  reporter: [
    ['list'],
    ['html', { open: 'never', outputFolder: 'playwright-report/preview-smoke' }],
  ],
  retries: 0,
  timeout: 90_000,
  expect: {
    timeout: 20_000,
  },
  outputDir: 'test-results/preview-smoke',
  use: {
    baseURL: previewSmokeBaseUrl,
    storageState: PREVIEW_SMOKE_AUTH_STATE_FILE,
    trace: 'retain-on-failure',
    screenshot: 'only-on-failure',
    video: 'retain-on-failure',
    viewport: { width: 1440, height: 960 },
  },
  webServer: {
    command: 'npm run dev',
    url: previewSmokeBaseUrl,
    reuseExistingServer: true,
    timeout: 120_000,
  },
  projects: [
    {
      name: 'setup',
      testMatch: /auth\.setup\.ts/,
    },
    {
      name: 'chromium',
      use: {
        ...devices['Desktop Chrome'],
        storageState: PREVIEW_SMOKE_AUTH_STATE_FILE,
      },
      dependencies: ['setup'],
      testIgnore: /auth\.setup\.ts/,
    },
  ],
});
