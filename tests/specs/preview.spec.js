// Preview: the toolpaths drawn from the real G-code, with a time slider, Play, and travel.
const { test, expect } = require('@playwright/test');
const H = require('../helpers');

// colour of the bed canvas at a bed point (machine mm)
async function pixel(page, x, y) {
  const at = await H.bed(page), [sx, sy] = at(x, y);
  return page.evaluate(([sx, sy]) => {
    const c = document.querySelector('.main canvas'), r = c.getBoundingClientRect(), d = devicePixelRatio || 1;
    return [...c.getContext('2d').getImageData(Math.round((sx - r.left) * d), Math.round((sy - r.top) * d), 1, 1).data];
  }, [sx, sy]);
}
const orange = ([r, g, b]) => r > 150 && r > g + 40 && r > b + 80;
const setSlider = (page, v) => page.locator('.pvslider').evaluate((el, v) => {
  Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set.call(el, v);
  el.dispatchEvent(new Event('input', { bubbles: true }));
}, String(v));

test('the preview reads the G-code: moves, burn length, travel and times', async ({ page }) => {
  await H.openApp(page);
  const p = await page.evaluate(() => {
    const s = { origin: 'bottom-left', bedH: 415, maxS: 1000 };
    const L = ['G21', 'G90', 'M4 S0', '; --- Box (line)', 'G0 X10 Y10', 'G1 X30 Y10 S1000 F600', 'G1 Y20', 'G1 X10', 'G1 Y10', 'M5', 'G0 X0 Y0'];
    const tl = L.map((l, i) => [0, 0, 0, 0, 1, 2, 1, 2, 1, 0, 1][i]);
    const pv = buildPreview({ L, tl }, s);
    const h = pvHeadAt(pv, 2);   // half way along the first side
    return { n: pv.n, burnMM: pv.burnMM, travelMM: pv.travelMM, total: pv.total, burnSec: pv.burnSec, layer: pvLayerAt(pv, 3).name, h: [h.x, 415 - h.y, h.burning] };
  });
  expect(p.n).toBe(6);
  expect(p.burnMM).toBeCloseTo(60, 6);          // a 20 x 10 rectangle
  expect(p.travelMM).toBeCloseTo(Math.hypot(10, 10) * 2, 6);   // there and back home
  expect(p.total).toBe(8);
  expect(p.burnSec).toBe(6);
  expect(p.layer).toBe('Box');
  expect(p.h).toEqual([20, 10, true]);
});

test('Preview button: slider, play, travel toggle; editing or Esc closes it', async ({ page }) => {
  await H.openApp(page);
  await H.drawRect(page, 20, 60, 60, 40);
  await page.click('button:has-text("Preview toolpaths")');
  await expect(page.locator('.previewbar')).toBeVisible();
  // the whole job is shown to start with: the rectangle's top edge is burned
  await expect.poll(async () => orange(await pixel(page, 40, 60))).toBe(true);
  const est = await page.locator('section:has(h3:text-is("Job")) .meta.est').first().innerText();
  const total = (await page.locator('.pvtime').innerText()).split(' / ')[1];
  expect(est).toContain(total);   // same time as Estimate
  // back to the start: nothing burned yet
  await setSlider(page, 0);
  await expect.poll(async () => orange(await pixel(page, 40, 60))).toBe(false);
  await expect(page.locator('.pvtime')).toHaveText(new RegExp(`^0s / ${total}$`));
  // play moves time forward
  await page.click('.previewbar .playb');
  await expect.poll(async () => (await page.locator('.pvtime').innerText()).split(' / ')[0], { timeout: 5000 }).not.toBe('0s');
  await page.click('.previewbar .playb');   // pause
  // Esc closes it
  await page.keyboard.press('Escape');
  await expect(page.locator('.previewbar')).toHaveCount(0);
  // so does changing the design
  await page.click('button:has-text("Preview toolpaths")');
  await expect(page.locator('.previewbar')).toBeVisible();
  await H.setField(page, 'Passes', 2);
  await expect(page.locator('.previewbar')).toHaveCount(0);
  expect(page.errors).toEqual([]);
});

test('an image job previews quickly', async ({ page }) => {
  await H.openApp(page);
  await H.addImage(page, 'blade.png', { width: 120, x: 50, y: 50, resolution: 10 });
  const t0 = Date.now();
  await page.click('button:has-text("Preview toolpaths")');
  await expect(page.locator('.previewbar')).toBeVisible();
  for (const f of [0.2, 0.5, 0.8, 1]) await setSlider(page, +(await page.locator('.pvslider').getAttribute('max')) * f);
  expect(Date.now() - t0).toBeLessThan(8000);
  expect(page.errors).toEqual([]);
});
