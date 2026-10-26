// The Line tool: every way of finishing keeps an open line open; Close shape closes it; a Fill layer
// fills closed shapes but only traces open lines (it used to fill back to the first point).
const { test, expect } = require('@playwright/test');
const H = require('../helpers');

const PTS = [[50, 50], [100, 50], [100, 100]];
// the burning moves of the only layer, as [x, y]
async function burns(page) {
  return (await H.saveGcode(page)).map(l => l.replace(/;.*/, '').trim()).filter(l => /^G1 /.test(l))
    .map(l => [+/X(-?[\d.]+)/.exec(l)[1], +/Y(-?[\d.]+)/.exec(l)[1]]);
}
async function drawLine(page, finish) {
  const at = await H.bed(page);
  await page.keyboard.press('l');
  for (const p of PTS) await page.mouse.click(...at(...p));
  await page.mouse.move(...at(150, 120));
  await finish(page, at);
  await page.keyboard.press('v');
}

const ways = {
  Enter: async page => page.keyboard.press('Enter'),
  Esc: async page => page.keyboard.press('Escape'),
  'right-click': async (page, at) => page.mouse.click(...at(150, 120), { button: 'right' }),
  'the Finish line button': async page => page.click('.drawbar button:has-text("Finish line")'),
  'double-click': async (page, at) => page.mouse.dblclick(...at(150, 120)),
};
for (const [name, finish] of Object.entries(ways)) {
  test(`finishing with ${name} keeps the line open`, async ({ page }) => {
    await H.openApp(page);
    await drawLine(page, finish);
    await expect(page.locator('.obj')).toHaveCount(1);
    await expect(page.locator('.drawbar')).toHaveCount(0);
    const b = await burns(page);
    const last = b[b.length - 1];
    expect(Math.hypot(last[0] - 50, last[1] - 50), 'it does not go back to the first point').toBeGreaterThan(10);
    expect(page.errors).toEqual([]);
  });
}

test('Close shape joins the last point to the first', async ({ page }) => {
  await H.openApp(page);
  await drawLine(page, async p => p.click('.drawbar button:has-text("Close shape")'));
  const b = await burns(page), last = b[b.length - 1];
  expect(last[0]).toBeCloseTo(50, 1); expect(last[1]).toBeCloseTo(50, 1);
});

test('Esc with only one point cancels', async ({ page }) => {
  await H.openApp(page);
  const at = await H.bed(page);
  await page.keyboard.press('l'); await page.mouse.click(...at(50, 50)); await page.keyboard.press('Escape');
  await expect(page.locator('.obj')).toHaveCount(0);
});

test('a Fill layer traces open lines and fills closed shapes', async ({ page }) => {
  await H.openApp(page);
  await drawLine(page, async p => p.keyboard.press('Enter'));
  await page.locator('.obj').first().click();
  await page.click('button:has-text("Fill (engrave)")');
  let b = await burns(page);
  expect(b).toEqual([[100, 50], [100, 100]]);   // just the line's two segments, no fill rows
  // closing it makes it fillable
  await page.keyboard.press('Delete');
  await drawLine(page, async p => p.click('.drawbar button:has-text("Close shape")'));
  await page.locator('.obj').first().click();
  await page.click('button:has-text("Fill (engrave)")');
  b = await burns(page);
  expect(b.length).toBeGreaterThan(100);   // scan lines across the triangle
  expect(page.errors).toEqual([]);
});
