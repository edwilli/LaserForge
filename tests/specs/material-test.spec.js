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
  await expect(box(page)).toHaveCount(0);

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

test('Line: power rows × passes columns at one speed; no labels when switched off', async ({ page }) => {
  await H.openApp(page);
  await page.getByRole('button', { name: /Material test/ }).click();
  await box(page).getByRole('button', { name: 'Line (cut / score)' }).click();
  await setIn(page, 'Power from', 50); await setIn(page, 'Power to', 100); await setIn(page, 'Power steps', 2);
  await setIn(page, 'Speed', 250); await setIn(page, 'Passes from', 1); await setIn(page, 'Passes to', 3);
  await box(page).locator('label.check input').uncheck();
  await box(page).getByRole('button', { name: 'Create test grid' }).click();
  const layers = await page.evaluate(() => [...document.querySelectorAll('.obj .nm')].map(e => e.textContent));
  expect(layers).toEqual(['Test 50% · 250', 'Test 50% · 250 · ×2', 'Test 100% · 250', 'Test 50% · 250 · ×3', 'Test 100% · 250 · ×2', 'Test 100% · 250 · ×3']);
  const g = await H.saveGcode(page);
  const heads = g.filter(l => l.startsWith('; --- Test '));
  expect(heads.every(l => /\(line\) speed 250 /.test(l))).toBe(true);
  expect(heads.map(l => +/passes (\d+)/.exec(l)[1])).toEqual([1, 2, 1, 3, 2, 3]);
  // one undo removes the whole grid
  await page.evaluate(() => document.activeElement.blur());
  await page.keyboard.press('Control+z');
  await expect(page.locator('.obj .nm')).toHaveCount(0);
  expect(page.errors).toEqual([]);
});
