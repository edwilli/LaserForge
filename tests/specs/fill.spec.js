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
  await page.locator('summary', { hasText: 'Machine settings' }).click(); await H.setField(page, 'Overscan', 0);   // travel here is about the hops between shapes, not the run-ups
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

test('overscan: every fill row runs up to speed before the shape and past it after, laser off', async ({ page }) => {
  await H.openApp(page);
  await fillLayer(page, 'islands.svg');
  const rows = g => {   // each run of G1 moves along one row (a G0 or a new Y starts the next), as [dx, S]
    let x = 0, y = 0, S = 0, cur = null; const out = [];
    for (const l of g) { const m = /^(G[01]) X([\d.-]+) Y([\d.-]+)(?: S(\d+))?/.exec(l); if (!m) continue;
      const nx = +m[2], ny = +m[3]; if (m[4] !== undefined) S = +m[4];
      if (m[1] === 'G0' || ny !== y) cur = null;
      if (m[1] === 'G1' && ny === y) { if (!cur) out.push(cur = []); cur.push([nx - x, S]); }
      x = nx; y = ny; }
    return out;
  };
  const on = rows(await H.saveGcode(page)).filter(r => r.some(([, s]) => s > 0));
  expect(on.length).toBeGreaterThan(300);
  for (const r of on) {   // starts and ends with a 3 mm (default overscan) laser-off run in the burn's direction
    const [d0, s0] = r[0], [d1, s1] = r[r.length - 1], dir = Math.sign(r.find(([, s]) => s > 0)[0]);
    expect(s0).toBe(0); expect(s1).toBe(0);
    expect(d0 * dir).toBeCloseTo(3, 2); expect(d1 * dir).toBeCloseTo(3, 2);
  }
  // overscan 0 goes back to burning straight from the start of each row
  await page.locator('summary', { hasText: 'Machine settings' }).click(); await H.setField(page, 'Overscan', 0);
  const plain = rows(await H.saveGcode(page)).filter(r => r.some(([, s]) => s > 0));
  expect(plain.every(r => r[0][1] > 0)).toBe(true);
  expect(page.errors).toEqual([]);
});
