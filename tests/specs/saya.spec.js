// Saya maker: from a blade outline, a top, a U-shaped middle (open at the mouth) and a bottom.
const { test, expect } = require('@playwright/test');
const H = require('../helpers');

// a chef knife on the bed (machine mm), handle side on the left: tall heel with a finger notch, tip at the right
const KNIFE = [[100, 200], [260, 200], [300, 170], [250, 155], [160, 150], [112, 150], [112, 158], [106, 158], [106, 150], [100, 150]];

test('the geometry: walls, clearance, a cavity the blade slides out of, open at the mouth', async ({ page }) => {
  await H.openApp(page);
  const r = await page.evaluate(knife => {
    const blade = knife.map(([x, y]) => [x, 415 - y]);   // to bed drawing coordinates (y down)
    const s = makeSaya(blade, { wall: 8, clearance: 0.8, mouth: 'left', pin: true, pinDia: 3.175 });
    const plain = makeSaya([[100, 215], [260, 215], [300, 245], [100, 265]], { pin: true, pinDia: 3.175 });   // no choil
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
      pin: s.pin && [s.pin[0], 415 - s.pin[1]], pinToBlade: s.pin && dist(s.pin, blade.concat([blade[0]])), pinInBlade: s.pin && inside(s.pin, blade),
      plainPin: plain.pin,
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
  // the 1/8" pin sits in the finger notch (x 106-112, y 150-158), clear of the blade
  expect(r.pin[0]).toBeGreaterThan(106); expect(r.pin[0]).toBeLessThan(112);
  expect(r.pin[1]).toBeGreaterThan(150); expect(r.pin[1]).toBeLessThan(158);
  expect(r.pinInBlade).toBe(false);
  expect(r.pinToBlade).toBeGreaterThan(3.175 / 2 + 0.8 - 0.01);   // pin radius + clearance
  expect(r.plainPin).toBeNull();   // no notch, no guess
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
  await expect(page.locator('.obj .nm')).toHaveText(['Shape 1', 'Saya pin holes', 'Saya top', 'Saya middle', 'Saya bottom']);
  expect(await H.logText(page)).toMatch(/3\.175 mm pin holes are in the choil/);
  await expect(page.locator('.obj.off')).toHaveCount(1);     // the blade outline is hidden, so it isn't burned
  await expect(page.locator('.obj.sel')).toHaveCount(4);
  const g = (await H.saveGcode(page)).join('\n');
  expect(g).toMatch(/Saya top/); expect(g).toMatch(/Saya middle/); expect(g).toMatch(/Saya bottom/);
  expect(g).not.toMatch(/Shape 1/);
  // the holes are cut before the pieces, and there are two: top and bottom (the pin crosses the cavity)
  const sections = g.split('\n').filter(l => l.startsWith('; ---')).map(l => l.slice(6).split(' (')[0]);
  expect(sections[0]).toMatch(/^Saya pin holes/);
  expect(g.split('\n').filter(l => /^; --- Saya pin holes/.test(l)).length).toBe(1);
  await page.keyboard.press('Control+z');
  await expect(page.locator('.obj')).toHaveCount(1);
  await expect(page.locator('.obj.off')).toHaveCount(0);
  expect(page.errors).toEqual([]);
});

test('handle notch: the edge side runs past the heel, the spine side is cut back for the handle', async ({ page }) => {
  await H.openApp(page);
  const r = await page.evaluate(knife => {
    const blade = knife.map(([x, y]) => [x, 415 - y]);   // spine at the top (bed y 215), heel at x 100
    const s = makeSaya(blade, { shape: 'rect', notch: true, extend: 15, handleDepth: 20, spine: 'a', pin: false });
    const o = s.outer[0];
    return { n: o.length - 1, box: bbox(o), spineGuess: guessSpine([[100, 215], [260, 215], [300, 245], [250, 260], [160, 265], [100, 265]], 'left'),
      handleSide: pointInPoly([90, 220], o), edgeSide: pointInPoly([90, 268], o), pastHeelOnBlade: pointInPoly([99, 230], o) };
  }, KNIFE);
  expect(r.n).toBe(6);                       // a rectangle with one stepped corner, like a hand-drawn saya
  expect(r.box[0]).toBeCloseTo(85, 1);       // 15 mm past the heel
  expect(r.handleSide).toBe(false);          // room for the handle on the spine side
  expect(r.edgeSide).toBe(true);             // the edge side carries on under it
  expect(r.pastHeelOnBlade).toBe(false);     // still cut back to the heel within the handle depth
  expect(r.spineGuess).toBe('a');            // a straight spine along the top
});
