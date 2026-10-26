// DXF import: each entity type, joining separate lines into shapes, units, and the import button.
const fs = require('fs');
const path = require('path');
const { test, expect } = require('@playwright/test');
const H = require('../helpers');

const read = f => fs.readFileSync(path.join(H.FIX, f), 'utf8');
// size and area of each path, so shapes can be recognised whatever order they come in
async function parse(page, file) {
  return page.evaluate(text => {
    const r = parseDXF(text);
    const shape = p => {
      const xs = p.pts.map(q => q[0]), ys = p.pts.map(q => q[1]);
      let a = 0; for (let i = 1; i < p.pts.length; i++) a += p.pts[i - 1][0] * p.pts[i][1] - p.pts[i][0] * p.pts[i - 1][1];
      return { closed: p.closed, x: Math.min(...xs), y: Math.min(...ys), w: Math.max(...xs) - Math.min(...xs), h: Math.max(...ys) - Math.min(...ys), area: Math.abs(a / 2) };
    };
    return { w0: r.w0, h0: r.h0, info: r.info, shapes: r.paths.map(shape) };
  }, read(file));
}
const near = (a, b, tol = 0.05) => Math.abs(a - b) <= tol;
const find = (shapes, w, h, tol = 0.05) => shapes.filter(s => near(s.w, w, tol) && near(s.h, h, tol));

test('reads every entity type and joins loose lines into closed shapes', async ({ page }) => {
  await H.openApp(page);
  const r = await parse(page, 'parts.dxf');
  expect(r.info.units).toBe('mm');
  const S = r.shapes;
  // four separate LINEs -> one closed 40 x 20 rectangle
  const rect = find(S, 40, 20);
  expect(rect).toHaveLength(1);
  expect(rect[0].closed).toBe(true);
  expect(rect[0].area).toBeCloseTo(800, 0);
  // circle r 5
  const circle = find(S, 10, 10).filter(s => s.closed);
  expect(circle).toHaveLength(1);
  expect(circle[0].closed).toBe(true);
  expect(circle[0].area).toBeCloseTo(Math.PI * 25, 0);
  // slot of two lines and two arcs -> one closed 30 x 10 shape
  const slot = find(S, 30, 10);
  expect(slot).toHaveLength(1);
  expect(slot[0].closed).toBe(true);
  expect(slot[0].area).toBeCloseTo(20 * 10 + Math.PI * 25, 0);
  // rounded rectangle from bulges: 30 x 20 minus the corners a radius 3 takes off
  const rr = find(S, 30, 20);
  expect(rr).toHaveLength(1);
  expect(rr[0].area).toBeCloseTo(600 - (4 - Math.PI) * 9, 0);
  // ellipse 20 x 10
  const el = find(S, 20, 10);
  expect(el).toHaveLength(1);
  expect(el[0].area).toBeCloseTo(Math.PI * 10 * 5, 0);
  // spline through fit points: open, from x 70 to 95, y 30 to 48
  expect(S.filter(s => !s.closed && near(s.w, 25, 0.2) && near(s.h, 18, 0.5))).toHaveLength(1);
  // a quarter circle saved as a rational spline: every point exactly 10 from its centre
  const quarter = await page.evaluate(text => {
    const r = parseDXF(text), p = r.paths.find(p => !p.closed && p.pts.length > 5 &&
      Math.abs(Math.max(...p.pts.map(q => q[0])) - Math.min(...p.pts.map(q => q[0])) - 10) < 0.05);
    const xs = p.pts.map(q => q[0]), ys = p.pts.map(q => q[1]);
    const cx = Math.min(...xs), cy = Math.max(...ys);   // y is flipped: the centre is the bottom-left corner
    return p.pts.map(([x, y]) => Math.hypot(x - cx, y - cy));
  }, read('parts.dxf'));
  for (const d of quarter) expect(d).toBeCloseTo(10, 1);
  // block placed twice: a 6 mm square, and one rotated 45 and scaled 2 (12 mm square -> 16.97 wide)
  expect(find(S, 6, 6)).toHaveLength(1);
  expect(find(S, 12 * Math.SQRT2, 12 * Math.SQRT2, 0.1)).toHaveLength(1);
  // the arc drawn upside down is mirrored: it ends up left of x 150, 5 wide, 10 tall
  const mir = find(S, 5, 10);
  expect(mir).toHaveLength(1);
  const minX = Math.min(...S.map(s => s.x));   // everything is shifted so the drawing starts at 0
  expect(mir[0].x - minX).toBeCloseTo(145, 1);
  // text and points are skipped, and reported
  expect(Object.fromEntries(r.info.skipped)).toEqual({ text: 1, points: 1 });
});

test('inches are converted to mm; old R12 files with bulges work', async ({ page }) => {
  await H.openApp(page);
  const inch = await parse(page, 'inches.dxf');
  expect(inch.info.units).toBe('inches');
  expect(find(inch.shapes, 50.8, 25.4)).toHaveLength(1);
  expect(find(inch.shapes, 12.7, 12.7)).toHaveLength(1);
  const old = await parse(page, 'old_r12.dxf');
  expect(old.info.units).toMatch(/^mm/);
  // 50 x 25 with a half-circle end of radius 12.5: 62.5 wide
  const s = find(old.shapes, 62.5, 25);
  expect(s).toHaveLength(1);
  expect(s[0].closed).toBe(true);
  expect(s[0].area).toBeCloseTo(50 * 25 + Math.PI * 12.5 * 12.5 / 2, 0);
});

test('importing a DXF makes a vector layer at its real size', async ({ page }) => {
  await H.openApp(page);
  await page.setInputFiles('header input[accept=".svg,.dxf,image/*"]', path.join(H.FIX, 'inches.dxf'));
  await expect(page.locator('.obj')).toHaveCount(1);
  expect(await H.logText(page)).toMatch(/inches\.dxf: 2 paths \(2 closed\), units inches/);
  await expect(H.field(page, 'Width')).toHaveValue('82.55');   // 3.25 inches: the rectangle to the far side of the circle
  const g = await H.saveGcode(page);
  expect(g.filter(l => /^G1 /.test(l)).length).toBeGreaterThan(20);
  expect(page.errors).toEqual([]);
});

test('a DXF with only text explains what to do', async ({ page }) => {
  await H.openApp(page);
  const msg = await page.evaluate(() => {
    const dxf = ['0', 'SECTION', '2', 'ENTITIES', '0', 'TEXT', '10', '0', '20', '0', '40', '3', '1', 'HELLO', '0', 'ENDSEC', '0', 'EOF'].join('\n');
    try { parseDXF(dxf); return 'no error'; } catch (e) { return e.message; }
  });
  expect(msg).toMatch(/only has text.*Convert text to curves/);
});
