// Material test: a grid of squares with different settings, burned lightest first; a good square saves as a preset.
const { test, expect } = require('@playwright/test');
const H = require('../helpers');

const box = page => page.locator('.testbox');
const fieldIn = (page, label) => box(page).locator(`label.field:has(span:text-is("${label}")) input`).first();
async function setIn(page, label, v) { await fieldIn(page, label).fill(String(v)); await fieldIn(page, label).press('Tab'); }

test('Fill: power rows × speed columns, labelled, burned lightest first', async ({ page }) => {
  await H.openApp(page);
  await page.getByRole('button', { name: /Material test/ }).click();
  await box(page).locator('input.wide2').fill('Walnut');
  await setIn(page, 'Power from', 20); await setIn(page, 'Power to', 80); await setIn(page, 'Power steps', 4);
  await setIn(page, 'Speed from', 1000); await setIn(page, 'Speed to', 4000); await setIn(page, 'Speed steps', 3);
  await box(page).getByRole('button', { name: 'Create test grid' }).click();
  await expect(box(page)).toHaveCount(0);   // made once the label font has loaded

  const layers = await page.evaluate(() => [...document.querySelectorAll('.obj .nm')].map(e => e.textContent));
  const cells = layers.filter(n => n.startsWith('Test '));
  expect(cells).toHaveLength(12);
  expect(layers.slice(0, layers.length - 12).every(n => !n.startsWith('Test '))).toBe(true);   // labels come first
  expect(layers.length).toBe(12 + 1 + 3 + 4);   // title, 3 speed labels, 4 power labels

  // every combination is there once, and the G-code burns them from least to most energy (power / speed)
  const g = await H.saveGcode(page);
  const heads = g.filter(l => l.startsWith('; --- Test ')).map(l => { const m = /speed (\d+) power (\d+)%/.exec(l); return { speed: +m[1], power: +m[2] }; });
  expect(heads).toHaveLength(12);
  expect(new Set(heads.map(h => `${h.power}/${h.speed}`)).size).toBe(12);
  expect([...new Set(heads.map(h => h.power))].sort((a, b) => a - b)).toEqual([20, 40, 60, 80]);
  expect([...new Set(heads.map(h => h.speed))].sort((a, b) => a - b)).toEqual([1000, 2500, 4000]);
  const e = heads.map(h => h.power / h.speed);
  for (let i = 1; i < e.length; i++) expect(e[i]).toBeGreaterThanOrEqual(e[i - 1]);
  // the labels are engraved too, before the squares
  expect(g.findIndex(l => l.startsWith('; --- “20%”'))).toBeGreaterThan(0);
  expect(g.findIndex(l => l.startsWith('; --- “20%”'))).toBeLessThan(g.findIndex(l => l.startsWith('; --- Test ')));

  // click the winner, save it as a preset: the form is filled in with the material
  await page.locator('.obj', { hasText: 'Test 60% · 2500' }).click();
  await expect(page.locator('.testcell')).toContainText('60% power · 2500 mm/min');
  await page.locator('.testcell').getByRole('button', { name: 'Save as preset…' }).click();
  const form = page.locator('.lib .card');
  await expect(form.locator('.cardh')).toContainText('New preset from layer');
  await expect(form.locator('input.wide2').first()).toHaveValue('Walnut');
  await form.getByRole('button', { name: 'Save preset' }).click();
  await expect(page.locator('.lib .node.leaf .vals').first()).toContainText('2500');
  expect(page.errors).toEqual([]);
});

test('a grid per pass count: Line grids side by side, headed by their pass count, lightest first overall', async ({ page }) => {
  await H.openApp(page);
  await page.getByRole('button', { name: /Material test/ }).click();
  await box(page).getByRole('button', { name: 'Line', exact: true }).click();
  await setIn(page, 'Power from', 50); await setIn(page, 'Power to', 100); await setIn(page, 'Power steps', 2);
  await setIn(page, 'Speed from', 200); await setIn(page, 'Speed to', 400); await setIn(page, 'Speed steps', 2);
  await box(page).getByRole('button', { name: 'A grid per pass count' }).click();
  await setIn(page, 'Passes from', 1); await setIn(page, 'Passes to', 3);
  await box(page).getByRole('button', { name: 'Create test grid' }).click();
  await expect(box(page)).toHaveCount(0);   // made once the label font has loaded
  const layers = await page.evaluate(() => [...document.querySelectorAll('.obj .nm')].map(e => e.textContent));
  expect(layers.filter(n => n.startsWith('Test '))).toHaveLength(12);
  for (const h of ['“1 pass”', '“2 passes”', '“3 passes”']) expect(layers).toContain(h);
  expect(layers).toHaveLength(12 + 1 + 2 + 3 * (1 + 2));   // title, power labels, and per grid a heading and speed labels
  const g = await H.saveGcode(page);
  const heads = g.filter(l => l.startsWith('; --- Test ')).map(l => { const m = /\((\w+)\) speed (\d+) power (\d+)% passes (\d+)/.exec(l); return { mode: m[1], speed: +m[2], power: +m[3], passes: +m[4] }; });
  expect(heads).toHaveLength(12);
  expect(heads.every(h => h.mode === 'line')).toBe(true);
  expect(new Set(heads.map(h => `${h.power}/${h.speed}/${h.passes}`)).size).toBe(12);
  const e = heads.map(h => h.power * h.passes / h.speed);
  for (let i = 1; i < e.length; i++) expect(e[i]).toBeGreaterThanOrEqual(e[i - 1]);
  // one undo removes the whole test
  await page.evaluate(() => document.activeElement.blur());
  await page.keyboard.press('Control+z');
  await expect(page.locator('.obj .nm')).toHaveCount(0);
  expect(page.errors).toEqual([]);
});

test('the same passes for every square, and no labels when switched off', async ({ page }) => {
  await H.openApp(page);
  await page.getByRole('button', { name: /Material test/ }).click();
  await setIn(page, 'Power steps', 2); await setIn(page, 'Speed steps', 2);
  await box(page).getByRole('button', { name: 'Same for every square' }).click();
  await setIn(page, 'Passes', 2);
  await box(page).locator('label.check input').uncheck();
  await box(page).getByRole('button', { name: 'Create test grid' }).click();
  await expect(box(page)).toHaveCount(0);   // made once the label font has loaded
  const layers = await page.evaluate(() => [...document.querySelectorAll('.obj .nm')].map(e => e.textContent));
  expect(layers).toEqual(['Test 20% · 5000 · ×2', 'Test 20% · 1000 · ×2', 'Test 100% · 5000 · ×2', 'Test 100% · 1000 · ×2']);
  const g = await H.saveGcode(page);
  expect(g.filter(l => l.startsWith('; --- Test ')).every(l => /\(fill\) .* passes 2$/.test(l))).toBe(true);
  expect(page.errors).toEqual([]);
});

test('Image: copies of the selected image at each resolution, a row per dithering, saved as an image preset', async ({ page }) => {
  await H.openApp(page);
  await page.getByRole('button', { name: /Material test/ }).click();
  await box(page).getByRole('button', { name: 'Image', exact: true }).click();
  await expect(box(page).getByRole('button', { name: 'Create test grid' })).toBeDisabled();   // nothing to copy yet
  await page.locator('.testbox').getByRole('button', { name: 'Cancel' }).click();
  await H.addImage(page, 'blade.png', { width: 60, x: 20, y: 20, resolution: 5 });
  await page.getByRole('button', { name: /Material test/ }).click();
  await box(page).locator('input.wide2').fill('Maple');
  await expect(box(page)).toContainText('Copies of blade');
  await setIn(page, 'Lines/mm from', 6); await setIn(page, 'Lines/mm to', 10); await setIn(page, 'Resolution steps', 3);
  await box(page).getByRole('button', { name: 'Dithering', exact: true }).click();
  await setIn(page, 'Copy width', 20);
  await box(page).getByRole('button', { name: 'Create test grid' }).click();
  await expect(box(page)).toHaveCount(0);

  const names = await page.evaluate(() => [...document.querySelectorAll('.obj .nm')].map(e => e.textContent));
  const tests = names.filter(n => n.startsWith('Test '));
  expect(tests).toHaveLength(9);
  for (const n of ['Test 6/mm · Dither', 'Test 8/mm · Grayscale', 'Test 10/mm · Threshold']) expect(tests).toContain(n);
  await expect(page.locator('.obj.off .nm')).toHaveText(['blade']);   // the original is hidden so it isn't burned
  const g = await H.saveGcode(page);
  const heads = g.filter(l => l.startsWith('; --- Test '));
  expect(heads).toHaveLength(9);
  expect(heads.every(l => /\(image\)/.test(l))).toBe(true);
  expect(g.some(l => l.startsWith('; --- “6/mm”'))).toBe(true);   // labelled

  await page.locator('.obj', { hasText: 'Test 8/mm · Grayscale' }).click();
  await expect(page.locator('.testcell')).toContainText('8 lines/mm · Grayscale');
  await page.locator('.testcell').getByRole('button', { name: 'Save as preset…' }).click();
  const form = page.locator('.lib .card');
  await expect(form.locator('input.wide2').first()).toHaveValue('Maple');
  await form.getByRole('button', { name: 'Save preset' }).click();
  const maple = () => page.evaluate(() => fetch('/api/presets').then(r => r.json())).then(l => l.filter(p => p.material === 'Maple'));
  await expect.poll(async () => (await maple()).length).toBe(1);
  const [p] = await maple();
  expect([p.material, p.op, p.lpmm, p.dither]).toEqual(['Maple', 'image', 8, 'grayscale']);
  expect(page.errors).toEqual([]);
});
