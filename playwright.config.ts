import { defineConfig, devices } from '@playwright/test';

export default defineConfig({
  testDir: './tests',
  fullyParallel: false,
  forbidOnly: !!process.env.CI,
  retries: process.env.CI ? 2 : 0,
  workers: 1,
  timeout: 30000,          // max 30 seconds per test
  expect: { timeout: 8000 }, // max 8 seconds per assertion
  globalTimeout: 120000,   // entire suite must finish within 2 minutes
  reporter: [
    ['list'],
    ['json', { outputFile: 'artifacts/failures/test-results.json' }],
    ['html', { outputFolder: 'artifacts/html-report', open: 'never' }],
  ],
  use: {
    baseURL: 'http://localhost:3000',
    trace: 'on-first-retry',
    screenshot: 'only-on-failure',
    video: 'off',
    actionTimeout: 10000,    // max 10 seconds for click/fill/etc.
    navigationTimeout: 15000, // max 15 seconds for page navigations
  },
  projects: [
    {
      name: 'chromium',
      use: { ...devices['Desktop Chrome'] },
    },
  ],
  outputDir: 'artifacts/failures',
  webServer: {
    command: 'npx ts-node webapp/server.ts',
    url: 'http://localhost:3000',
    reuseExistingServer: !process.env.CI,
    timeout: 15000,
  },
});
