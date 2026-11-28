// QR codes: made from the text, burned with Fill, and the burned result really scans.
const { test, expect } = require('@playwright/test');
const jsQR = require('jsqr');
const H = require('../helpers');

// Draw the G-code's burns into a black-and-white picture (10 px per mm) and try to read a QR code from it.
async function scan(page) {
  const g = await H.saveGcode(page), segs = []; let x = 0, y = 0, laser = false, S = 0;
  for (const raw of g) {
    const l = raw.replace(/;.*/, '').trim(); if (!l) continue;
    if (/\bM[34]\b/.test(l)) laser = true; if (/\bM5\b/.test(l)) laser = false;
    const s = /S([\d.]+)/.exec(l); if (s) S = +s[1];
    const mx = /X(-?[\d.]+)/.exec(l), my = /Y(-?[\d.]+)/.exec(l), nx = mx ? +mx[1] : x, ny = my ? +my[1] : y;
    if (/^G1/.test(l) && laser && S > 0) segs.push([x, y, nx, ny]);
    x = nx; y = ny;
  }
  const xs = segs.flatMap(s => [s[0], s[2]]), ys = segs.flatMap(s => [s[1], s[3]]);
  const pad = 5, k = 10, x0 = Math.min(...xs) - pad, y1 = Math.max(...ys) + pad;
  const W = Math.ceil((Math.max(...xs) + pad - x0) * k), Hh = Math.ceil((y1 - Math.min(...ys) + pad) * k);
  const img = new Uint8ClampedArray(W * Hh * 4).fill(255);
  for (const [ax, ay, bx, by] of segs) {   // fill rows are horizontal: paint each one 0.1 mm tall
    const row = Math.round((y1 - ay) * k), c0 = Math.round((Math.min(ax, bx) - x0) * k), c1 = Math.round((Math.max(ax, bx) - x0) * k);
    for (let r = row - 1; r <= row; r++) for (let c = c0; c <= c1; c++) if (r >= 0 && r < Hh) { const i = (r * W + c) * 4; img[i] = img[i + 1] = img[i + 2] = 0; }
  }
  const out = jsQR(img, W, Hh, { inversionAttempts: 'attemptBoth' });
  return out && out.data;
}
async function addQR(page, text) {
  const at = await H.bed(page);
  await page.keyboard.press('q');
  await page.mouse.click(...at(50, 250));
  await expect(page.locator('.textedit textarea')).toBeFocused();
  await page.locator('.textedit textarea').fill(text);
}

test('a QR code burns as a code that scans, and its text can be changed later', async ({ page }) => {
  await H.openApp(page);
  await addQR(page, 'https://example.com/laserforge');
  await expect(page.locator('.obj .nm')).toHaveText(['QR code 1']);
  await expect(H.field(page, 'Size')).toHaveValue('30');
  expect(await scan(page)).toBe('https://example.com/laserforge');
  // change the text: it still scans, at the same size
  await page.locator('.textedit textarea').fill('Dan’s knife – 2026 ✓');   // UTF-8 too
  await expect(H.field(page, 'Size')).toHaveValue('30');
  expect(await scan(page)).toBe('Dan’s knife – 2026 ✓');
  expect(page.errors).toEqual([]);
});

test('invert (for dark materials), error correction and quiet zone', async ({ page }) => {
  await H.openApp(page);
  await addQR(page, 'slate coaster');
  const low = (await page.locator('.textedit .meta').innerText());
  await page.click('.textedit button:has-text("Max")');
  expect(await page.locator('.textedit .meta').innerText()).not.toEqual(low);   // more error correction: more squares
  await page.locator('.textedit label.check', { hasText: 'Invert' }).locator('input').check();
  expect(await scan(page)).toBe('slate coaster');   // light code on a burned background still reads
  await H.setField(page, 'Quiet zone', 4);
  expect(await scan(page)).toBe('slate coaster');
  expect(page.errors).toEqual([]);
});

test('too much text says so and keeps the code as it was', async ({ page }) => {
  await H.openApp(page);
  await addQR(page, 'short');
  await page.locator('.textedit textarea').fill('x'.repeat(4000));
  await expect(page.locator('.log')).toContainText('too much text for a QR code');
  expect(await scan(page)).toBe('short');
});
