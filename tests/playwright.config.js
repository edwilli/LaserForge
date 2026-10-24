// Playwright settings for the LaserForge tests. See tests/README.md.
const { defineConfig } = require('@playwright/test');
const PORT = 8766;   // not 8765, so the tests never touch a LaserForge you have running

module.exports = defineConfig({
  testDir: './specs',
  timeout: 120_000,
  workers: 1,              // the tests share one server; run them one at a time
  fullyParallel: false,
  reporter: [['list'], ['html', { open: 'never' }]],
  use: {
    baseURL: `http://localhost:${PORT}`,
    viewport: { width: 1500, height: 1000 },
    acceptDownloads: true,
    launchOptions: process.env.CHROMIUM_PATH ? { executablePath: process.env.CHROMIUM_PATH } : {},
    trace: 'retain-on-failure',
  },
  webServer: {
    command: `${process.env.PYTHON || 'python3'} ../laserforge_server.py --no-browser --plain --port=${PORT} --data=.work/data`,
    url: `http://localhost:${PORT}/api/machine`,
    reuseExistingServer: false,
    timeout: 15_000,
  },
});
