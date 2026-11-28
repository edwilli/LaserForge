// Flip: mirror a layer (or a selection) left-right / top-bottom, as it looks on the bed.
const path = require('path');
const { test, expect } = require('@playwright/test');
const H = require('../helpers');

// every burned point of the job (machine mm), rounded
async function burned(page) {
  const pts = [];
  for (const raw of await H.saveGcode(page)) {
    const l = raw.replace(/;.*/, ''), x = /X(-?[\d.]+)/.exec(l), y = /Y(-?[\d.]+)/.exec(l);
    if (/^G1/.test(l) && x && y) pts.push([+x[1], +y[1]]);
  }
  return pts;
}
// an L shape: a tall bar on the left and a foot to the right, so a mirror is easy to see
async function drawL(page) {
  const at = await H.bed(page);
  await page.keyboard.press('l');
  for (const p of [[50, 100], [50, 40], [90, 40], [90, 50], [60, 50], [60, 100]]) await page.mouse.click(...at(...p));
  await page.mouse.click(...at(50, 100));
  await page.keyboard.press('v');
}

test('flip left-right mirrors a shape in place; flipping again restores it; saved in the project', async ({ page }) => {
  await page.addInitScript(() => { delete window.showSaveFilePicker; });
  await H.openApp(page);
  await drawL(page);
  const before = await burned(page);
  await page.click('button[title="Flip left–right (mirror)"]');
  const after = await burned(page);
  // same box (x 50..90), mirrored about x = 70: the tall bar is now on the right
  const mirrored = before.map(([x, y]) => [+(140 - x).toFixed(2), y]);
  const key = p => p.map(([x, y]) => `${x.toFixed(1)},${y.toFixed(1)}`).sort();
  expect(key(after)).toEqual(key(mirrored));
  await expect(page.locator('button[title="Flip left–right (mirror)"]')).toHaveClass(/on/);
  // it survives saving and opening the project
  const [dl] = await Promise.all([page.waitForEvent('download'), page.click('header button:has-text("Save")')]);
  const file = path.join(H.WORK, 'flip.laserforge'); await dl.saveAs(file);
  await page.reload(); await page.waitForSelector('.zoombar');
  await page.setInputFiles('header input[accept=".laserforge,.json,application/json"]', file);
  await expect(page.locator('.obj')).toHaveCount(1);
  expect(key(await burned(page))).toEqual(key(mirrored));
  // flip again: back to the original
  await page.locator('.obj').first().click();
  await page.click('button[title="Flip left–right (mirror)"]');
  expect(key(await burned(page))).toEqual(key(before));
  expect(page.errors).toEqual([]);
});

test('flip top-bottom, and a rotated layer mirrors as it looks on screen', async ({ page }) => {
  await H.openApp(page);
  await drawL(page);
  await H.setField(page, 'Rotation', 30);
  const before = await burned(page);
  // it mirrors in place about the middle of the layer's box (X + Width / 2)
  const cx = +(await H.field(page, 'X').inputValue()) + +(await H.field(page, 'Width').inputValue()) / 2;
  await page.click('button[title="Flip left–right (mirror)"]');
  const after = await burned(page);
  const near = (A, B) => A.length === B.length && A.every(([x, y]) => B.some(([u, v]) => Math.hypot(u - x, v - y) < 0.06));
  expect(near(after, before.map(([x, y]) => [2 * cx - x, y]))).toBe(true);   // mirrored across a vertical line
  await expect(H.field(page, 'Rotation')).toHaveValue('-30');
  // top-bottom on a fresh one
  await page.keyboard.press('Control+z'); await page.keyboard.press('Control+z');
  await page.locator('.obj').first().click();
  await H.setField(page, 'Rotation', 0);
  const b2 = await burned(page), cy = (Math.min(...b2.map(p => p[1])) + Math.max(...b2.map(p => p[1]))) / 2;
  await page.click('button[title="Flip top–bottom"]');
  expect(near(await burned(page), b2.map(([x, y]) => [x, 2 * cy - y]))).toBe(true);
});

test('an image flips too, and a selection flips as a group (they swap sides)', async ({ page }) => {
  await H.openApp(page);
  await H.addImage(page, 'blade.png', { width: 60, x: 20, y: 20, resolution: 5 });
  const img = await burned(page);
  await page.click('button[title="Flip left–right (mirror)"]');
  const imgF = await burned(page);
  const xs = p => p.map(q => q[0]);
  // same footprint, different picture
  expect(Math.min(...xs(imgF))).toBeCloseTo(Math.min(...xs(img)), 0);
  expect(Math.max(...xs(imgF))).toBeCloseTo(Math.max(...xs(img)), 0);
  expect(JSON.stringify(imgF)).not.toEqual(JSON.stringify(img));
  await page.keyboard.press('Delete');
  // two rectangles: flipping the pair swaps them
  await H.drawRect(page, 20, 60, 40, 40);    // narrow, on the left
  await H.drawRect(page, 60, 60, 100, 40);   // wide, on the right
  await page.keyboard.press('Control+a');
  await page.click('.multisel button:has-text("Left–right")');
  const g = await H.saveGcode(page); let cur = null; const box = {};
  for (const l of g) { if (l.startsWith('; ---')) { cur = l.slice(6).split(' (')[0]; continue; }
    const x = /^G1 X(-?[\d.]+)/.exec(l); if (cur && x) { box[cur] = box[cur] || [1e9, -1e9]; box[cur][0] = Math.min(box[cur][0], +x[1]); box[cur][1] = Math.max(box[cur][1], +x[1]); } }
  expect(box['Rectangle 1']).toEqual([80, 100]);   // the narrow one is now on the right
  expect(box['Rectangle 2']).toEqual([20, 60]);
  expect(page.errors).toEqual([]);
});
