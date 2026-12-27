// Burn order: engrave first (automatic) or straight down the layer list; the list can be reordered by dragging
// or Alt+arrows, the numbers in the list show the order, and the choice is saved with the project.
const { test, expect } = require('@playwright/test');
const path = require('path');
const H = require('../helpers');

const rows = page => page.evaluate(() => [...document.querySelectorAll('.obj:not(.objgrp)')].map(e => `${e.querySelector('.ord').textContent} ${e.querySelector('.nm').textContent}`));
const burns = async page => (await H.saveGcode(page)).filter(l => l.startsWith('; --- ')).map(l => /--- (.+) \((?:line|fill|image)\)/.exec(l)[1]);
const order = (page, v) => page.locator('.seg button', { hasText: v }).click();

async function threeRects(page) {   // a cut, an engraving, a cut
  await H.drawRect(page, 20, 20, 60, 60); await H.drawRect(page, 80, 20, 120, 60); await H.drawRect(page, 140, 20, 180, 60);
  await page.locator('.obj', { hasText: 'Rectangle 2' }).click();
  await page.click('button:has-text("Fill (engrave)")');
}

test('engrave first, or as listed; the numbers show the order; saved with the project', async ({ page }) => {
  await page.addInitScript(() => { delete window.showSaveFilePicker; delete window.showOpenFilePicker; });
  await H.openApp(page);
  await threeRects(page);
  expect(await rows(page)).toEqual(['2 Rectangle 1', '1 Rectangle 2', '3 Rectangle 3']);
  expect(await burns(page)).toEqual(['Rectangle 2', 'Rectangle 1', 'Rectangle 3']);
  await expect(page.locator('b.warn')).toHaveCount(0);
  await order(page, 'As listed');
  expect(await rows(page)).toEqual(['1 Rectangle 1', '2 Rectangle 2', '3 Rectangle 3']);
  expect(await burns(page)).toEqual(['Rectangle 1', 'Rectangle 2', 'Rectangle 3']);
  await expect(page.locator('b.warn')).toContainText('Some cutting comes before engraving');
  // saved and reopened with the project
  const [dl] = await Promise.all([page.waitForEvent('download'), page.click('header button:has-text("Save")')]);
  const file = path.join(H.WORK, 'order.laserforge'); await dl.saveAs(file);
  await page.reload(); await page.waitForSelector('.obj, .empty');
  await page.setInputFiles('header input[accept=".laserforge,.json,application/json"]', file);
  await expect(page.locator('.seg button', { hasText: 'As listed' })).toHaveClass(/on/);
  expect(await burns(page)).toEqual(['Rectangle 1', 'Rectangle 2', 'Rectangle 3']);
  expect(page.errors).toEqual([]);
});

test('reorder with Alt+arrows and by dragging; one undo puts it back', async ({ page }) => {
  await H.openApp(page);
  await threeRects(page);
  await order(page, 'As listed');
  await page.locator('.obj', { hasText: 'Rectangle 1' }).click();
  await page.keyboard.press('Alt+ArrowDown');
  expect(await rows(page)).toEqual(['1 Rectangle 2', '2 Rectangle 1', '3 Rectangle 3']);
  expect(await burns(page)).toEqual(['Rectangle 2', 'Rectangle 1', 'Rectangle 3']);
  await page.keyboard.press('Control+z');
  expect(await rows(page)).toEqual(['1 Rectangle 1', '2 Rectangle 2', '3 Rectangle 3']);
  // drag Rectangle 3 onto the top half of Rectangle 1: it goes first
  const r1 = page.locator('.obj', { hasText: 'Rectangle 1' });
  await page.locator('.obj', { hasText: 'Rectangle 3' }).dragTo(r1, { targetPosition: { x: 40, y: 3 } });
  expect(await rows(page)).toEqual(['1 Rectangle 3', '2 Rectangle 1', '3 Rectangle 2']);
  // in automatic order the list order still decides among the cuts
  await order(page, 'Engrave first');
  expect(await burns(page)).toEqual(['Rectangle 2', 'Rectangle 3', 'Rectangle 1']);
  expect(page.errors).toEqual([]);
});

test('groups keep together when reordering; a layer dragged out of its group leaves it', async ({ page }) => {
  await H.openApp(page);
  await threeRects(page);
  await H.drawRect(page, 20, 80, 60, 120);   // Rectangle 4
  await order(page, 'As listed');
  await page.locator('.obj', { hasText: 'Rectangle 1' }).click();
  await page.locator('.obj', { hasText: 'Rectangle 2' }).click({ modifiers: ['Control'] });
  await page.keyboard.press('Control+g');
  // dropping Rectangle 4 between the group's layers lands after the whole group, not inside it
  await page.locator('.obj', { hasText: 'Rectangle 4' }).dragTo(page.locator('.obj', { hasText: 'Rectangle 1' }), { targetPosition: { x: 40, y: 20 } });
  expect(await burns(page)).toEqual(['Rectangle 1', 'Rectangle 2', 'Rectangle 4', 'Rectangle 3']);
  await expect(page.locator('.obj.ingrp')).toHaveCount(2);
  // the group row drags the whole group: to the end
  await page.locator('.objgrp').dragTo(page.locator('.obj', { hasText: 'Rectangle 3' }), { targetPosition: { x: 40, y: 20 } });
  expect(await burns(page)).toEqual(['Rectangle 4', 'Rectangle 3', 'Rectangle 1', 'Rectangle 2']);
  // a group's layer dragged out to the top leaves the group
  await page.locator('.obj.ingrp', { hasText: 'Rectangle 2' }).dragTo(page.locator('.obj', { hasText: 'Rectangle 4' }), { targetPosition: { x: 40, y: 3 } });
  expect(await burns(page)).toEqual(['Rectangle 2', 'Rectangle 4', 'Rectangle 3', 'Rectangle 1']);
  await expect(page.locator('.objgrp')).toHaveCount(0);   // a group of one is shown as a plain layer
  expect(page.errors).toEqual([]);
});
