// The app loads with no internet, and the drawing tools produce the G-code we expect.
const { test, expect } = require('@playwright/test');
const H = require('../helpers');

test('loads with no internet: libraries and fonts come from vendor/', async ({ page }) => {
  await H.openApp(page);
  const at = await H.bed(page);
  await page.keyboard.press('t'); await page.mouse.click(...at(40, 200));
  await page.waitForSelector('.textedit textarea');
  await page.keyboard.type('Offline');
  await page.locator('.textedit select').selectOption('cinzel-bold');
  await page.waitForTimeout(600);
  await page.keyboard.press('Escape'); await page.keyboard.press('v');
  const g = await H.saveGcode(page);
  expect(g.filter(l => /^G1 /.test(l)).length, 'text was turned into cut paths').toBeGreaterThan(50);
  expect(await H.logText(page)).not.toMatch(/Could not load the .* font/);
  expect(page.external, 'nothing was fetched from the internet').toEqual([]);
  expect(page.errors).toEqual([]);
});

test('server serves vendor files and nothing outside vendor/', async ({ request }) => {
  const js = await request.get('/vendor/react.production.min.js');
  expect(js.status()).toBe(200);
  expect(js.headers()['content-type']).toContain('javascript');
  expect((await request.get('/vendor/fonts/roboto-latin-400-normal.woff')).headers()['content-type']).toBe('font/woff');
  for (const p of ['/vendor/%2e%2e/laserforge_server.py', '/vendor/..%2flaserforge.html', '/vendor/fonts', '/vendor/nope.js'])
    expect((await request.get(p)).status(), p).toBe(404);
});

test('shapes, passes and order end up in the G-code', async ({ page }) => {
  await H.openApp(page);
  await H.drawRect(page, 20, 40, 40, 20, { passes: 2 });
  await H.drawRect(page, 60, 40, 80, 20);
  await H.addImage(page, 'dark.png', { width: 20, x: 150, y: 150, resolution: 3 });
  await page.keyboard.press('v');
  const g = await H.saveGcode(page);
  const sections = g.filter(l => l.startsWith('; ---')).map(l => l.slice(6).split(' (')[0]);
  expect(sections[0], 'images engrave before cuts').toMatch(/Image|dark/i);
  expect(sections.join(' | ')).toMatch(/Rectangle 1.*Rectangle 2/);
  const lines = g.map(l => l.replace(/;.*/, '').trim());
  expect(H.movesAtX(lines, ['20', '40'])).toBe(8);   // 4 corners x 2 passes
  expect(H.movesAtX(lines, ['60', '80'])).toBe(4);
  expect(lines).toContain('M5');
  expect(page.errors).toEqual([]);
});

test('tabs are left uncut and cut at the end', async ({ page }) => {
  await H.openApp(page);
  await H.drawRect(page, 20, 40, 40, 20);
  const at = await H.bed(page);
  await page.keyboard.press('b'); await page.mouse.click(...at(30, 20.6)); await page.mouse.click(...at(30, 39.5));
  await page.keyboard.press('v');
  const g = await H.saveGcode(page);
  const sections = g.filter(l => l.startsWith('; ---')).map(l => l.slice(6).split(' (')[0]);
  expect(sections.at(-1)).toMatch(/tabs/i);
  expect(page.errors).toEqual([]);
});

test('undo and redo', async ({ page }) => {
  await H.openApp(page);
  await H.drawRect(page, 20, 40, 40, 20);
  await H.drawRect(page, 60, 40, 80, 20);
  await expect(page.locator('.obj')).toHaveCount(2);
  await page.keyboard.press('Control+z');
  await expect(page.locator('.obj')).toHaveCount(1);
  await page.keyboard.press('Control+y');
  await expect(page.locator('.obj')).toHaveCount(2);
});
