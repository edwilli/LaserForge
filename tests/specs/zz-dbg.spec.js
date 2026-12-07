const { test } = require('@playwright/test');
const H = require('../helpers');
test('dbg', async ({ page }) => {
  await H.openApp(page);
  const r = await page.evaluate(() => {
    const out = [];
    for (const style of ['lid', 'slide', 'drawer']) for (const opens of ['front', 'side']) {
      if (style === 'lid' && opens === 'side') continue;
      const b = makeBox({ style, opens, w: 200, d: 100, h: 50, t: 3, kerf: 0 });
      for (const p of b.parts) for (const poly of p.polys) {
        // short edges (under 2.5 mm) are suspicious: fingers here are at least a thickness long
        const short = []; for (let i = 0; i + 1 < poly.length; i++) { const L = Math.hypot(poly[i + 1][0] - poly[i][0], poly[i + 1][1] - poly[i][1]); if (L > 1e-6 && L < 2.5) short.push([+poly[i][0].toFixed(2), +poly[i][1].toFixed(2), +L.toFixed(2)]); }
        if (short.length) out.push({ style, opens, name: p.name, short: short.slice(0, 6), n: short.length });
      }
    }
    return out;
  });
  console.log(JSON.stringify(r, null, 0));
});
