// Selecting several layers: Ctrl+click, Ctrl+drag box, Shift+click range, Ctrl+A; moving them together;
// align and distribute.
const { test, expect } = require('@playwright/test');
const H = require('../helpers');

// Bounds of each layer's moves in the G-code, in machine mm: name -> [x0, y0, x1, y1]
async function layout(page) {
  const out = {}; let cur = null;
  for (const raw of await H.saveGcode(page)) {
    if (raw.startsWith('; ---')) { cur = raw.slice(6).split(' (')[0].replace(/,? pass.*$/, '').trim(); continue; }
    const l = raw.replace(/;.*/, ''), x = /X(-?[\d.]+)/.exec(l), y = /Y(-?[\d.]+)/.exec(l);
    if (!cur || !/^G1/.test(l) || !x || !y) continue;
    const b = out[cur] || (out[cur] = [Infinity, Infinity, -Infinity, -Infinity]);
    b[0] = Math.min(b[0], +x[1]); b[1] = Math.min(b[1], +y[1]); b[2] = Math.max(b[2], +x[1]); b[3] = Math.max(b[3], +y[1]);
  }
  return out;
}
async function threeRects(page) {
  await H.drawRect(page, 20, 60, 40, 40);     // Rectangle 1: 20 x 20
  await H.drawRect(page, 70, 90, 100, 70);    // Rectangle 2: 30 x 20, higher up
  await H.drawRect(page, 150, 50, 160, 20);   // Rectangle 3: 10 x 30
}
const ctrlClick = async (page, at, x, y) => { await page.keyboard.down('Control'); await page.mouse.click(...at(x, y)); await page.keyboard.up('Control'); };

test('Ctrl+click selects several layers; align left, right and to the first selected', async ({ page }) => {
  await H.openApp(page);
  await threeRects(page);
  const at = await H.bed(page);
  await page.mouse.click(...at(30, 50));            // Rectangle 1
  await ctrlClick(page, at, 85, 80);                // + Rectangle 2
  await expect(page.locator('.multisel h3')).toHaveText('2 layers selected');
  await expect(page.locator('.obj.sel')).toHaveCount(2);

  await page.click('.alignbar button[title="Align left edges"]');
  let L = await layout(page);
  expect(L['Rectangle 1'][0]).toBeCloseTo(20, 1);
  expect(L['Rectangle 2'][0]).toBeCloseTo(20, 1);   // moved left to meet rectangle 1
  expect(L['Rectangle 3'][0]).toBeCloseTo(150, 1);  // not selected, not moved

  // relative to the first selected (rectangle 1): rectangle 2's bottom moves to rectangle 1's bottom; 1 stays
  await page.click('.multisel button:text-is("First selected")');
  await page.click('.alignbar button[title="Align bottom edges"]');
  L = await layout(page);
  expect(L['Rectangle 1'][1]).toBeCloseTo(40, 1);
  expect(L['Rectangle 2'][1]).toBeCloseTo(40, 1);
  expect(L['Rectangle 1'][0]).toBeCloseTo(20, 1);

  // one undo puts it back
  await page.keyboard.press('Control+z');
  L = await layout(page);
  expect(L['Rectangle 2'][1]).toBeCloseTo(70, 1);
  expect(page.errors).toEqual([]);
});

test('Ctrl+drag box selects; distribute gives equal gaps; drag moves them all; Delete removes them', async ({ page }) => {
  await H.openApp(page);
  await threeRects(page);
  const at = await H.bed(page);
  await page.mouse.click(...at(300, 300));          // empty: clear the selection
  await expect(page.locator('.obj.sel')).toHaveCount(0);
  await page.keyboard.down('Control');
  await page.mouse.move(...at(10, 100)); await page.mouse.down(); await page.mouse.move(...at(170, 10), { steps: 5 }); await page.mouse.up();
  await page.keyboard.up('Control');
  await expect(page.locator('.multisel h3')).toHaveText('3 layers selected');

  await page.click('.multisel button:has-text("Horizontally")');
  let L = await layout(page);
  const g1 = L['Rectangle 2'][0] - L['Rectangle 1'][2], g2 = L['Rectangle 3'][0] - L['Rectangle 2'][2];
  expect(g1).toBeCloseTo(g2, 1);
  expect(L['Rectangle 1'][0]).toBeCloseTo(20, 1);   // the outer two stay put
  expect(L['Rectangle 3'][2]).toBeCloseTo(160, 1);

  // dragging one of them moves all three by the same amount, and keeps the selection
  const before = L;
  await page.mouse.move(...at(30, 50)); await page.mouse.down(); await page.mouse.move(...at(40, 45), { steps: 5 }); await page.mouse.up();
  await expect(page.locator('.multisel h3')).toHaveText('3 layers selected');
  L = await layout(page);
  for (const n of ['Rectangle 1', 'Rectangle 2', 'Rectangle 3']) {
    expect(L[n][0] - before[n][0]).toBeCloseTo(10, 0);
    expect(L[n][1] - before[n][1]).toBeCloseTo(-5, 0);
  }
  // arrow keys nudge the whole selection
  await page.keyboard.press('Shift+ArrowRight');
  const after = await layout(page);
  expect(after['Rectangle 2'][0] - L['Rectangle 2'][0]).toBeCloseTo(10, 1);

  await page.keyboard.press('Delete');
  await expect(page.locator('.obj')).toHaveCount(0);
  expect(page.errors).toEqual([]);
});

test('layer list: Shift+click selects a range, Ctrl+A selects all, Esc clears, a plain click selects one', async ({ page }) => {
  await H.openApp(page);
  await threeRects(page);
  await page.locator('.obj').nth(0).click();
  await page.locator('.obj').nth(2).click({ modifiers: ['Shift'] });
  await expect(page.locator('.obj.sel')).toHaveCount(3);
  await page.locator('.obj').nth(1).click({ modifiers: ['Control'] });   // Ctrl+click takes one out
  await expect(page.locator('.obj.sel')).toHaveCount(2);
  await page.keyboard.press('Escape');
  await expect(page.locator('.obj.sel')).toHaveCount(0);
  await page.keyboard.press('Control+a');
  await expect(page.locator('.obj.sel')).toHaveCount(3);
  // with several selected, clicking one of them on the bed (without dragging) selects just that one
  const at = await H.bed(page);
  await page.mouse.click(...at(155, 35));
  await expect(page.locator('.obj.sel')).toHaveCount(1);
  await expect(H.field(page, 'X')).toBeVisible();     // the single-layer panel is back
  // Ctrl+D with several selected duplicates them all
  await page.keyboard.press('Control+a');
  await page.keyboard.press('Control+d');
  await expect(page.locator('.obj')).toHaveCount(6);
  await expect(page.locator('.obj.sel')).toHaveCount(3);
  expect(page.errors).toEqual([]);
});

test('align to the bed centres a group', async ({ page }) => {
  await H.openApp(page);
  await H.drawRect(page, 20, 60, 40, 40);
  await H.drawRect(page, 50, 60, 60, 40);
  await page.keyboard.press('Control+a');
  await page.click('.multisel button:text-is("Bed")');
  await page.click('.alignbar button[title="Align centres (left to right)"]');
  const L = await layout(page);
  for (const n of ['Rectangle 1', 'Rectangle 2']) expect((L[n][0] + L[n][2]) / 2).toBeCloseTo(200, 1);   // bed is 400 wide
});
