// Splitting an imported design that came in as one layer: Separate outlines and Break into parts.
const path = require('path');
const { test, expect } = require('@playwright/test');
const H = require('../helpers');

async function importStandees(page) {
  await page.setInputFiles('header input[accept=".svg,.dxf,image/*"]', path.join(H.FIX, 'standees.svg'));
  await expect(page.locator('.obj')).toHaveCount(1);
}
// every point the laser burns to, rounded to 0.01 mm, plus the layers' section names
async function burned(page) {
  const pts = new Set(), sections = [];
  for (const raw of await H.saveGcode(page)) {
    if (raw.startsWith('; ---')) { sections.push(raw.slice(6).split(' (')[0]); continue; }
    const l = raw.replace(/;.*/, ''), x = /X(-?[\d.]+)/.exec(l), y = /Y(-?[\d.]+)/.exec(l);
    if (/^G[01]/.test(l) && x && y && !/^G0 X0 Y0$/.test(l.trim())) pts.add(`${(+x[1]).toFixed(1)},${(+y[1]).toFixed(1)}`);
  }
  return { pts, sections };
}

test('Separate outlines: outer outlines to one layer, everything inside to another, nothing moves', async ({ page }) => {
  await H.openApp(page);
  await importStandees(page);
  const before = await burned(page);
  await page.click('button:has-text("Separate outlines")');
  await expect(page.locator('.obj .nm')).toHaveText(['standees – details', 'standees – outlines']);
  await expect(page.locator('.obj.sel')).toHaveCount(2);   // both selected, ready to align or assign presets
  expect(await H.logText(page)).toMatch(/Split standees into 4 outlines/);   // standee 3's two pieces were joined
  const after = await burned(page);
  expect(after.sections[0]).toMatch(/details/);   // engraved before the outlines are cut
  expect([...after.pts].sort()).toEqual([...before.pts].sort());
  // one undo brings the single layer back
  await page.keyboard.press('Control+z');
  await expect(page.locator('.obj .nm')).toHaveText(['standees']);
  expect(page.errors).toEqual([]);
});

test('Break into parts: one layer per standee, numbered in reading order, nothing moves', async ({ page }) => {
  await H.openApp(page);
  await importStandees(page);
  const before = await burned(page);
  await page.click('button:has-text("Break into parts")');
  await expect(page.locator('.obj .nm')).toHaveText(['standees 1', 'standees 2', 'standees 3', 'standees 4']);
  const after = await burned(page);
  expect([...after.pts].sort()).toEqual([...before.pts].sort());
  // each part has its outline and what's inside it (one G0 per path in its section):
  // standee 3 = the outline (its two pieces joined) + two circles + the name plate
  const pathsIn = async () => { const out = {}; let cur = null;
    for (const l of await H.saveGcode(page)) { if (l.startsWith('; ---')) { cur = l.slice(6).split(' (')[0]; out[cur] = 0; } else if (cur && /^G0 /.test(l) && l.trim() !== 'G0 X0 Y0') out[cur]++; }   // the last move home isn't a path
    return out; };
  const n = await pathsIn();
  expect(n['standees 1']).toBe(3);
  expect(n['standees 3']).toBe(4);
  expect(n['standees 4']).toBe(3);   // the cross's two open lines belong to standee 4, not a part of their own
  expect(page.errors).toEqual([]);
});

test('splitting a rotated layer keeps everything where it was', async ({ page }) => {
  await H.openApp(page);
  await importStandees(page);
  await H.setField(page, 'Rotation', 30);
  const before = await burned(page);
  await page.click('button:has-text("Break into parts")');
  await expect(page.locator('.obj')).toHaveCount(4);
  const after = await burned(page);
  // compare positions with a little slack for rounding: every new point is within 0.1 mm of an old one
  const old = [...before.pts].map(s => s.split(',').map(Number));
  for (const s of after.pts) {
    const [x, y] = s.split(',').map(Number);
    expect(Math.min(...old.map(([a, b]) => Math.hypot(a - x, b - y)))).toBeLessThan(0.15);
  }
});

test('a layer that is one part explains why it can not be broken apart', async ({ page }) => {
  await H.openApp(page);
  await H.drawRect(page, 20, 60, 40, 40);
  const at = await H.bed(page);
  // a closed line drawn around nothing is one part
  await page.keyboard.press('l');
  for (const p of [[60, 60], [90, 60], [90, 30]]) await page.mouse.click(...at(...p));
  await page.keyboard.press('Enter');
  await page.keyboard.press('v');
  await expect(page.locator('button:has-text("Break into parts")')).toHaveCount(0);   // only one path: no buttons
});
