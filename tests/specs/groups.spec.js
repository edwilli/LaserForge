// Several layers at once: one set of laser settings for the whole selection, groups that select and move
// together, and engraving an open line wider than one dot in a Fill layer (Line width).
const { test, expect } = require('@playwright/test');
const H = require('../helpers');

const card = page => page.locator('.multicard.vector');
const mfield = (page, label) => card(page).locator(`label.field:has(span:text-is("${label}")) input`);
async function mset(page, label, v) { await mfield(page, label).fill(String(v)); await mfield(page, label).press('Tab'); await page.evaluate(() => document.activeElement.blur()); }
const heads = async page => (await H.saveGcode(page)).filter(l => l.startsWith('; --- '));
const names = page => page.evaluate(() => [...document.querySelectorAll('.obj .nm')].map(e => e.textContent));

// a field in one layer's own settings panel (the page has other "Speed" fields, e.g. for jogging)
async function lset(page, layer, label, v) {
  await page.locator('.obj', { hasText: layer }).first().click();
  const f = page.locator('section', { has: page.locator('h3', { hasText: layer }) }).locator(`label.field:has(span:text-is("${label}")) input`).first();
  await f.fill(String(v)); await f.press('Tab'); await page.evaluate(() => document.activeElement.blur());
}
async function threeRects(page) {
  await H.drawRect(page, 20, 20, 40, 40); await H.drawRect(page, 60, 20, 80, 40); await H.drawRect(page, 100, 20, 120, 40);
}

test('laser settings for the whole selection: mixed values, one change sets them all, one undo', async ({ page }) => {
  await H.openApp(page);
  await threeRects(page);
  await lset(page, 'Rectangle 3', 'Speed', 500);   // the last one differs
  await page.keyboard.press('Control+a');
  await expect(card(page).locator('.cardh')).toHaveText('Laser settings · 3 shapes');
  await expect(mfield(page, 'Speed')).toHaveValue('');
  await expect(mfield(page, 'Speed')).toHaveAttribute('placeholder', 'mixed');
  await expect(mfield(page, 'Power')).toHaveValue('100');
  await card(page).getByRole('button', { name: 'Fill (engrave)' }).click();
  await mset(page, 'Power', 35); await mset(page, 'Speed', 2400); await mset(page, 'Line interval', 0.15);
  let h = await heads(page);
  expect(h).toHaveLength(3);
  expect(h.every(l => /\(fill\) speed 2400 power 35%/.test(l))).toBe(true);
  await page.keyboard.press('Control+z');   // undoes the interval only
  await page.keyboard.press('Control+z');   // then the speed, on all three at once
  await expect(mfield(page, 'Speed')).toHaveValue('3000');
  expect(page.errors).toEqual([]);
});

test('a preset for the whole selection', async ({ page }) => {
  await H.openApp(page);
  await threeRects(page);
  await lset(page, 'Rectangle 3', 'Speed', 777); await lset(page, 'Rectangle 3', 'Power', 22);
  await page.getByRole('button', { name: 'Save layer as new preset…' }).click();
  const form = page.locator('.lib .card');
  await form.locator('input.wide2').first().fill('Groupwood');
  await form.getByRole('button', { name: 'Save preset' }).click();
  await page.keyboard.press('Control+a');
  const pick = card(page).locator('select.picker');
  await pick.selectOption({ index: 1 });
  const h = await heads(page);
  expect(h.every(l => /\(line\) speed 777 power 22%/.test(l))).toBe(true);
  await expect(pick).not.toHaveValue('');   // all three match it now
  expect(page.errors).toEqual([]);
});

test('groups: Ctrl+G, a click selects the group, Alt+click one layer, drag moves all, duplicate, ungroup', async ({ page }) => {
  await H.openApp(page);
  await threeRects(page);
  await H.drawRect(page, 20, 80, 40, 100);   // not in the group
  const at = await H.bed(page);
  // pick the first three with Ctrl+click and group them
  await page.locator('.obj', { hasText: 'Rectangle 1' }).click();
  await page.locator('.obj', { hasText: 'Rectangle 2' }).click({ modifiers: ['Control'] });
  await page.locator('.obj', { hasText: 'Rectangle 3' }).click({ modifiers: ['Control'] });
  await page.keyboard.press('Control+g');
  await expect(page.locator('.objgrp .nm')).toHaveText('Group 1');
  await expect(page.locator('.objgrp .ty')).toHaveText('3 layers');
  await expect(page.locator('.obj.ingrp')).toHaveCount(3);

  // a click on one of them on the bed selects all three; Alt+click just the one
  await page.keyboard.press('Escape');
  await page.mouse.click(...at(70, 30));
  await expect(page.locator('.multisel h3')).toHaveText('3 layers selected');
  await page.keyboard.press('Escape');
  await page.keyboard.down('Alt'); await page.mouse.click(...at(70, 30)); await page.keyboard.up('Alt');
  await expect(page.locator('.multisel')).toHaveCount(0);
  await expect(page.locator('.obj.sel .nm')).toHaveText('Rectangle 2');

  // dragging one moves the group, not the other rectangle
  await page.keyboard.press('Escape');
  await page.mouse.move(...at(30, 30)); await page.mouse.down(); await page.mouse.move(...at(30, 50), { steps: 4 }); await page.mouse.up();
  await page.keyboard.press('Escape');
  await page.mouse.click(...at(110, 50));   // rectangle 3 moved 20 mm down with the others
  await expect(page.locator('.multisel h3')).toHaveText('3 layers selected');

  // rename, duplicate (the copies are a group of their own), fold, ungroup
  await page.locator('.groupbox input').fill('Coasters');
  await expect(page.locator('.objgrp .nm')).toHaveText('Coasters');
  await page.evaluate(() => document.activeElement.blur());
  await page.keyboard.press('Control+d');
  await expect(page.locator('.objgrp')).toHaveCount(2);
  await page.locator('.objgrp .caret').first().click();
  await expect(page.locator('.obj.ingrp')).toHaveCount(3);
  await page.locator('.multisel').getByRole('button', { name: 'Ungroup' }).click();
  await expect(page.locator('.objgrp')).toHaveCount(1);
  // the group header's eye hides the whole group: hidden layers aren't burned
  await page.locator('.objgrp .eye').click();
  const h = await heads(page);
  expect(h.map(l => /--- (.+?) \(/.exec(l)[1]).sort()).toEqual(['Rectangle 1 copy', 'Rectangle 2 copy', 'Rectangle 3 copy', 'Rectangle 4']);
  expect(page.errors).toEqual([]);
});

test('Line width: an open line in a Fill layer is engraved that wide instead of traced once', async ({ page }) => {
  await H.openApp(page);
  const svg = '<svg xmlns="http://www.w3.org/2000/svg" width="60mm" height="20mm" viewBox="0 0 60 20"><path d="M5 10 L55 10" fill="none" stroke="#000"/></svg>';
  await page.setInputFiles('header input[accept=".svg,.dxf,image/*"]', { name: 'line.svg', mimeType: 'image/svg+xml', buffer: Buffer.from(svg) });
  await expect(page.locator('.obj')).toHaveCount(1);
  await page.click('button:has-text("Fill (engrave)")');
  await expect(page.locator('.sidebar, body')).toContainText('This is an open line, so there is nothing to fill.');
  const burn = async () => { const L = await H.saveGcode(page);
    return page.evaluate(L => buildPreview({ L, tl: L.map(() => 1) }, { origin: 'bottom-left', bedH: 415, maxS: 1000 }).burnMM, L); };
  expect(await burn()).toBeCloseTo(50, 0);          // traced once
  await H.setField(page, 'Line width', 1);
  const b = await burn();                            // 1 mm wide (round ends): about 50 x 1 / 0.1 mm rows of 50 mm
  expect(b).toBeGreaterThan(480); expect(b).toBeLessThan(540);
  await expect(page.locator('body')).toContainText('Its lines are engraved 1 mm wide');
  expect(page.errors).toEqual([]);
});
