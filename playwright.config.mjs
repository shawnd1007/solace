import { defineConfig, devices } from '@playwright/test';

const localUrl = 'http://127.0.0.1:8797';
const externalUrl = process.env.SOLACE_TEST_URL;
if (externalUrl) {
  const { protocol, hostname } = new URL(externalUrl);
  if (protocol !== 'http:' || !['127.0.0.1', 'localhost', '[::1]'].includes(hostname)) {
    throw new Error('SOLACE_TEST_URL must point to an isolated HTTP test instance on loopback.');
  }
}

export default defineConfig({
  testDir: './e2e',
  testMatch: '**/*.spec.mjs',
  forbidOnly: Boolean(process.env.CI),
  workers: 1,
  reporter: 'line',
  use: {
    baseURL: externalUrl || localUrl,
    trace: 'retain-on-failure',
    screenshot: 'only-on-failure',
  },
  projects: [{
    name: 'chromium',
    use: { ...devices['Desktop Chrome'] },
  }],
  ...(externalUrl ? {} : {
    webServer: {
      command: 'node e2e/serve.mjs',
      url: `${localUrl}/api/health`,
      reuseExistingServer: false,
      gracefulShutdown: { signal: 'SIGTERM', timeout: 5_000 },
      timeout: 15_000,
    },
  }),
});
