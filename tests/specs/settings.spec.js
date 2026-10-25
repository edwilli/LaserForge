// Machine settings, spots and alignment are stored by the server, so every browser shares them.
const fs = require('fs');
const path = require('path');
const { test, expect } = require('@playwright/test');
const H = require('../helpers');

test('machine settings and spots are shared between browsers, and old browser settings move over', async ({ browser, playwright }) => {
  // a server of our own, with an empty database
  const PORT = 8772, data = path.join(H.WORK, 'settings-data'), base = `http://localhost:${PORT}`;
  fs.rmSync(data, { recursive: true, force: true });
  const srv = await H.startServer(PORT, data);
  const request = await playwright.request.newContext({ baseURL: base });
  const stored = async () => (await request.get('/api/settings')).json();
  try {
    expect(await stored()).toEqual({});

    // a browser that used LaserForge 0.21 has its settings in localStorage: they move to the server
    const old = await browser.newContext({ baseURL: base });
    await old.addInitScript(() => {
      localStorage.setItem('laserforge.settings', JSON.stringify({ jogStep: 7, maxS: 1000, connMode: 'direct' }));
      localStorage.setItem('laserforge.spots', JSON.stringify([{ x: 12, y: 34 }]));
    });
    const p1 = await H.openApp(await old.newPage());
    await expect.poll(async () => (await stored()).machine?.jogStep, { timeout: 5000 }).toBe(7);
    const s1 = await stored();
    expect(s1.machine.connMode, 'settings that no longer exist are not stored').toBeUndefined();
    expect(s1.spots).toEqual([{ x: 12, y: 34 }]);

    // a different browser, with nothing in localStorage, gets the same spots
    const fresh = await browser.newContext({ baseURL: base });
    const p2 = await H.openApp(await fresh.newPage());
    await expect(p2.locator('.spots .spot')).toHaveCount(1);
    await expect(p2.locator('.spots .spot input').first()).toHaveValue('12');
    expect(p1.errors.concat(p2.errors)).toEqual([]);
    await old.close(); await fresh.close();
  } finally {
    await request.dispose(); srv.kill('SIGINT');
  }
});

test('the settings API refuses unknown keys and bad values', async ({ request }) => {
  const put = (k, v) => request.put('/api/settings/' + k, { data: JSON.stringify(v), headers: { 'Content-Type': 'application/json' } });
  expect((await put('nope', {})).status()).toBe(404);
  expect((await put('machine', [1, 2])).status()).toBe(400);
  expect((await put('machine', { bedW: { x: 1 } })).status()).toBe(400);
  expect((await put('spots', 'x')).status()).toBe(400);
});

test('the page shows the version the server reports', async ({ page, request }) => {
  const { version } = await (await request.get('/api/machine')).json();
  await H.openApp(page);
  await expect(page.locator('.brand .ver')).toHaveText('v' + version);
  expect(await page.content()).not.toContain('{{VERSION}}');
});
