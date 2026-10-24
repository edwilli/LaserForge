// A project saved to a .laserforge file reopens to exactly the same job.
const fs = require('fs');
const path = require('path');
const { test, expect } = require('@playwright/test');
const H = require('../helpers');

test('save a project, reload, open it: same layers, same G-code; hidden layers are not burned', async ({ page }) => {
  // use the download fallback, so the test doesn't depend on the browser's file picker
  await page.addInitScript(() => { delete window.showSaveFilePicker; delete window.showOpenFilePicker; });
  await H.openApp(page);
  const at = await H.bed(page);
  // a rotated image clipped by an outline, some text and a rectangle
  await H.addImage(page, 'blade.png', { width: 100, x: 100, y: 100, resolution: 5 });
  await H.setField(page, 'Rotation', 5);
  await page.keyboard.press('c');
  for (const p of [[110, 105], [150, 125], [195, 110], [150, 102]]) await page.mouse.click(...at(...p));
  await page.mouse.click(...at(110, 105)); await page.keyboard.press('v');
  await page.locator('.obj', { hasText: 'blade' }).click();
  await page.locator('.clipbox select').selectOption({ label: 'Outline 1' });
  await page.keyboard.press('t'); await page.mouse.click(...at(50, 300)); await page.waitForTimeout(300);
  await page.keyboard.type('Saved?'); await page.waitForTimeout(400);
  await page.evaluate(() => document.activeElement.blur());
  await H.drawRect(page, 250, 80, 290, 50, { passes: 2 });

  const gVisible = (await H.saveGcode(page)).join('\n');
  await page.locator('.obj', { hasText: 'Rectangle' }).locator('.eye').click();
  const gHidden = (await H.saveGcode(page)).join('\n');
  expect(gVisible).toMatch(/Rectangle/);
  expect(gHidden, 'a hidden layer is left out of the job').not.toMatch(/Rectangle/);
  const layersBefore = await page.locator('.obj').allInnerTexts();

  const [dl] = await Promise.all([page.waitForEvent('download'), page.click('header button:has-text("Save")')]);
  const file = path.join(H.WORK, 'test.laserforge'); await dl.saveAs(file);
  const proj = JSON.parse(fs.readFileSync(file, 'utf8'));
  expect(Object.keys(proj.images).length, 'the image is stored inside the project').toBe(1);

  await page.reload(); await page.waitForSelector('.zoombar');
  await expect(page.locator('.obj')).toHaveCount(0);
  await page.setInputFiles('header input[accept=".laserforge,.json,application/json"]', file);
  await expect(page.locator('.obj')).toHaveCount(layersBefore.length);
  expect(await page.locator('.obj').allInnerTexts()).toEqual(layersBefore);
  const strip = g => g.split('\n').filter(l => !l.startsWith(';')).join('\n');
  expect(strip((await H.saveGcode(page)).join('\n'))).toEqual(strip(gHidden));
  await expect(page.locator('header button:has-text("Undo")')).toBeDisabled();
  expect(page.errors).toEqual([]);
  expect(page.external).toEqual([]);
});
