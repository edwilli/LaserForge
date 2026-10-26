// Fill engraves each separate shape on its own (nearest first), with exactly the same burned area.
const path = require('path');
const { test, expect } = require('@playwright/test');
const H = require('../helpers');

async function fillLayer(page, file) {
  await page.setInputFiles('header input[accept=".svg,.dxf,image/*"]', path.join(H.FIX, file));
  await expect(page.locator('.obj')).toHaveCount(1);
  await page.click('button:has-text("Fill (engrave)")');
}
// burn length, travel length and section names, read back with the preview's G-code reader
async function stats(page) {
  const lines = await H.saveGcode(page);
  return page.evaluate(L => {
    const pv = buildPreview({ L, tl: L.map(() => 1) }, { origin: 'bottom-left', bedH: 415, maxS: 1000 });
    return { burn: pv.burnMM, travel: pv.travelMM, names: pv.layers.map(l => l.name) };
  }, lines);
}

test('separate shapes are filled one at a time: same area, far less travel', async ({ page }) => {
  await H.openApp(page);
  await fillLayer(page, 'islands.svg');
  const s = await stats(page);
  // area / 0.1 mm rows: three squares (the middle one minus its 4x4 hole) + the overlapping pair (even-odd: 150)
  const area = 100 + (100 - 16) + 100 + 150;
  expect(s.burn).toBeGreaterThan(area / 0.1 * 0.98);
  expect(s.burn).toBeLessThan(area / 0.1 * 1.02);
  // Sweeping every row across all the shapes (the old way) travels over 6 m here: 100 rows x 60 mm of gaps.
  // Shape by shape it's the trips to and from home, three hops between shapes, and the short hops across
  // the hole and the overlap: well under 1 m.
  expect(s.travel).toBeLessThan(1000);
  // four separate shapes (the overlapping pair is one), each one its own "shape" for Next shape
  expect(s.names).toEqual(['islands']);
  const g = (await H.saveGcode(page)).join('\n');
  expect((g.match(/islands shape \d/g) || []).length).toBe(0);   // shapes are labels for skipping, not comments
  expect(page.errors).toEqual([]);
});

test('Next shape skips one filled shape at a time', async ({ page }) => {
  const sim = await H.startSim({ slow: 0.05 });
  try {
    await H.openApp(page);
    await H.connectServer(page, sim);
    await fillLayer(page, 'islands.svg');
    await H.setField(page, 'Speed', 1500);
    await page.click('button.primary:has-text("Start")');
    // wait until the first square is part done, then skip it
    await expect.poll(() => sim.exec().filter(l => /^G1 /.test(l)).length, { timeout: 30000 }).toBeGreaterThan(20);
    await page.click('button:has-text("Next shape")');
    await expect(page.locator('.log')).toContainText(/Skipped islands shape 1\. Continuing with islands shape 2/, { timeout: 15000 });
    await H.waitFinished(page, 120000);
  } finally {
    await H.disconnect(page); sim.stop();
  }
});
