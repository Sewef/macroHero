import { defineConfig } from '@playwright/test';

export default defineConfig({
  testDir: './tests/browser',
  fullyParallel: false,
  workers: 1,
  use: { baseURL: 'http://127.0.0.1:4174', viewport: { width: 800, height: 700 } },
  webServer: {
    command: 'npx vite --config tests/browser/vite.config.js --host 127.0.0.1 --port 4174 --strictPort',
    url: 'http://127.0.0.1:4174/tests/browser/fixture.html',
    reuseExistingServer: !process.env.CI,
  },
});
