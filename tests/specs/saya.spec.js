// Saya maker: from a blade outline, a top, a U-shaped middle (open at the mouth) and a bottom.
const { test, expect } = require('@playwright/test');
const H = require('../helpers');

// a chef knife on the bed (machine mm), handle side on the left: tall heel with a finger notch, tip at the right
const KNIFE = [[100, 200], [260, 200], [300, 170], [250, 155], [160, 150], [112, 150], [112, 158], [106, 158], [106, 150], [100, 150]];

test('the geometry: walls, clearance, a cavity the blade slides out of, open at the mouth', async ({ page }) => {
  await H.openApp(page);
  const r = await page.evaluate(knife => {
    const blade = knife.map(([x, y]) => [x, 415 - y]);   // to bed drawing coordinates (y down)
    const s = makeSaya(blade, { wall: 8, clearance: 0.8, mouth: 'left' });
    const inside = (p, poly) => pointInPoly(p, poly);
    // distance from a point to a polygon's edges
    const dist = (p, poly) => { let d = Infinity; for (let i = 0; i < poly.length - 1; i++) { const [ax, ay] = poly[i], [bx, by] = poly[i + 1];
      const L = (bx - ax) ** 2 + (by - ay) ** 2, t = L ? Math.max(0, Math.min(1, ((p[0] - ax) * (bx - ax) + (p[1] - ay) * (by - ay)) / L)) : 0;
      d = Math.min(d, Math.hypot(p[0] - ax - t * (bx - ax), p[1] - ay - t * (by - ay))); } return d; };
    // sample the blade outline densely
    const samples = []; for (let i = 0; i < blade.length; i++) { const a = blade[i], b = blade[(i + 1) % blade.length];
      for (let k = 0; k < 20; k++) samples.push([a[0] + (b[0] - a[0]) * k / 20, a[1] + (b[1] - a[1]) * k / 20]); }
    const mid = s.middle[0];
    return {
      outerN: s.outer.length, middleN: s.middle.length,
      outerBox: bbox(s.outer[0]), bladeBox: bbox(blade),
      bladeInMiddle: samples.filter(p => inside(p, mid)).length,             // the blade never overlaps the spacer
      closest: Math.min(...samples.map(p => dist(p, mid))),                  // ...and clears it by the clearance
      notchFilled: !inside([109, 415 - 154], mid),                            // the finger notch is swept clear
      mouthOpen: !inside([100.5, 415 - 175], mid) && inside([100.5, 415 - 205], mid) && inside([100.5, 415 - 145], mid),
    };
  }, KNIFE);
  expect(r.outerN).toBe(1);
  expect(r.middleN).toBe(1);   // one U-shaped piece
  const [ox0, oy0, ox1, oy1] = r.outerBox, [bx0, by0, bx1, by1] = r.bladeBox;
  expect(ox0).toBeCloseTo(bx0, 1);                 // square at the mouth, level with the heel
  expect(ox1).toBeCloseTo(bx1 + 8.8, 1);           // wall + clearance past the tip
  expect(by0 - oy0).toBeCloseTo(8.8, 1);           // and along the spine
  expect(oy1 - by1).toBeCloseTo(8.8, 1);           // and along the edge
  expect(r.bladeInMiddle).toBe(0);
  expect(r.closest).toBeGreaterThan(0.75);
  expect(r.notchFilled).toBe(true);
  expect(r.mouthOpen).toBe(true);
});

test('Make saya: three cut layers beside each other, the outline hidden, one undo', async ({ page }) => {
  await H.openApp(page);
  const at = await H.bed(page);
  await page.keyboard.press('l');
  for (const p of KNIFE) await page.mouse.click(...at(...p));
  await page.mouse.click(...at(...KNIFE[0]));                // close it
  await page.keyboard.press('v');
  await expect(page.locator('.obj')).toHaveCount(1);
  await page.click('button:has-text("Make saya")');
  await expect(page.locator('.sayabox .seg button.on').first()).toHaveText('Left');   // guessed from the tall heel
  await page.click('.sayabox button:has-text("Rectangle")');
  await page.click('button:has-text("Create saya layers")');
  await expect(page.locator('.obj .nm')).toHaveText(['Shape 1', 'Saya top', 'Saya middle', 'Saya bottom']);
  await expect(page.locator('.obj.off')).toHaveCount(1);     // the blade outline is hidden, so it isn't burned
  await expect(page.locator('.obj.sel')).toHaveCount(3);
  const g = (await H.saveGcode(page)).join('\n');
  expect(g).toMatch(/Saya top/); expect(g).toMatch(/Saya middle/); expect(g).toMatch(/Saya bottom/);
  expect(g).not.toMatch(/Shape 1/);
  await page.keyboard.press('Control+z');
  await expect(page.locator('.obj')).toHaveCount(1);
  await expect(page.locator('.obj.off')).toHaveCount(0);
  expect(page.errors).toEqual([]);
});
