// Plates: a project holds several beds' worth of layers; the bed, the layer list and every burn use only the
// current plate. The box maker packs pieces that don't fit onto further plates.
const { test, expect } = require('@playwright/test');
const path = require('path');
const H = require('../helpers');

const names = page => page.evaluate(() => [...document.querySelectorAll('.obj .nm')].map(e => e.textContent));
const heads = async page => (await H.saveGcode(page)).filter(l => l.startsWith('; --- ')).map(l => /--- (.+?) \(/.exec(l)[1]);
const tab = (page, n) => page.locator('.platetab', { hasText: `Plate ${n}` });

test('plates: each has its own layers, burns only itself, moves layers, saves with the project', async ({ page }) => {
  await page.addInitScript(() => { delete window.showSaveFilePicker; delete window.showOpenFilePicker; });
  await H.openApp(page);
  await H.drawRect(page, 20, 20, 60, 60);
  await expect(page.locator('.platetab')).toHaveText(['Plate 11', '+']);
  await page.locator('.platetab.add').click();
  await expect(tab(page, 2)).toHaveClass(/on/);
  expect(await names(page)).toEqual([]);                  // a new plate starts empty
  await H.drawRect(page, 100, 20, 140, 60);
  await H.drawRect(page, 100, 80, 140, 120);
  expect(await names(page)).toEqual(['Rectangle 2', 'Rectangle 3']);
  expect(await heads(page)).toEqual(['Rectangle 2', 'Rectangle 3']);   // burning uses only this plate
  await page.keyboard.press('Control+a');
  await expect(page.locator('.multisel h3')).toHaveText('2 layers selected');
  await tab(page, 1).click();
  expect(await names(page)).toEqual(['Rectangle 1']);
  expect(await heads(page)).toEqual(['Rectangle 1']);

  // move a layer from plate 1 to plate 2; the empty plate 1 can then be removed, and plate 2 becomes plate 1
  await page.locator('.obj', { hasText: 'Rectangle 1' }).click();
  await page.locator('section label.field:has(span:text-is("Plate")) select').selectOption('2');
  expect(await names(page)).toEqual([]);
  await tab(page, 2).click();
  expect((await names(page)).sort()).toEqual(['Rectangle 1', 'Rectangle 2', 'Rectangle 3']);
  await tab(page, 1).locator('.x').click();
  await expect(page.locator('.platetab')).toHaveText(['Plate 13', '+']);

  // a group moves together; save and reopen keeps the plates
  await page.keyboard.press('Control+a'); await page.keyboard.press('Control+g');
  await page.locator('.obj', { hasText: 'Rectangle 3' }).click();
  await page.locator('section label.field:has(span:text-is("Plate")) select').selectOption('new');   // takes its whole group
  await expect(page.locator('.platetab')).toHaveText(['Plate 10×', 'Plate 23', '+']);
  const [dl] = await Promise.all([page.waitForEvent('download'), page.click('header button:has-text("Save")')]);
  const file = path.join(H.WORK, 'plates.laserforge'); await dl.saveAs(file);
  await page.reload(); await page.waitForSelector('.platetab');
  await page.setInputFiles('header input[accept=".laserforge,.json,application/json"]', file);
  await expect(page.locator('.platetab')).toHaveText(['Plate 10×', 'Plate 23', '+']);
  await tab(page, 2).click();
  expect(await heads(page)).toHaveLength(3);
  expect(page.errors).toEqual([]);
});

test('the packer: nothing overlaps, everything is on its plate, and few plates are used', async ({ page }) => {
  await H.openApp(page);
  const r = await page.evaluate(() => {
    const bad = []; let seed = 7; const rnd = () => (seed = (seed * 16807) % 2147483647) / 2147483647;
    const results = [];
    for (let run = 0; run < 30; run++) {
      const sizes = [...Array(4 + Math.floor(rnd() * 14))].map(() => ({ w: 20 + rnd() * 250, h: 20 + rnd() * 250 }));
      const W = 380, H = 395, gap = 4, P = packPlates(sizes, W, H, gap);
      const rects = P.map((p, i) => { const w = p.turned ? sizes[i].h : sizes[i].w, h = p.turned ? sizes[i].w : sizes[i].h; return { ...p, w, h }; });
      for (const a of rects) if (a.x < -1e-6 || a.y < -1e-6 || a.x + a.w > W + 1e-6 || a.y + a.h > H + 1e-6) bad.push(['outside', run, a]);
      for (let i = 0; i < rects.length; i++) for (let j = i + 1; j < rects.length; j++) {
        const a = rects[i], b = rects[j]; if (a.plate !== b.plate) continue;
        if (a.x < b.x + b.w + gap - 1e-6 && b.x < a.x + a.w + gap - 1e-6 && a.y < b.y + b.h + gap - 1e-6 && b.y < a.y + a.h + gap - 1e-6) bad.push(['overlap', run, i, j]);
      }
      const area = sizes.reduce((s, z) => s + (z.w + gap) * (z.h + gap), 0), plates = Math.max(...P.map(p => p.plate)) + 1;
      results.push({ plates, lower: Math.ceil(area / ((W + gap) * (H + gap))) });
    }
    return { bad, results };
  });
  expect(r.bad).toEqual([]);
  // never more than double the area bound, and usually close to it
  for (const x of r.results) expect(x.plates).toBeLessThanOrEqual(Math.max(x.lower * 2, x.lower + 1));
});

test('the box maker spills a box too big for one bed onto more plates, all pieces on the bed', async ({ page }) => {
  await page.addInitScript(() => localStorage.setItem('laserforge.box', JSON.stringify({ material: 'wood', style: 'drawer', w: 250, d: 200, h: 120 })));
  await H.openApp(page);
  await page.getByRole('button', { name: /Box maker/ }).click();
  await page.locator('.boxbox').getByRole('button', { name: 'Create box' }).click();
  await expect(page.locator('.console .log')).toContainText(/It takes \d plates/);
  const n = await page.locator('.platetab:not(.add)').count();
  expect(n).toBeGreaterThan(2);
  const all = [];
  for (let i = 1; i <= n; i++) {
    await tab(page, i).click();
    const L = await H.saveGcode(page);
    // every move of every piece stays on the 400 x 415 bed
    for (const l of L) { const m = /^G[01] X([\d.-]+) Y([\d.-]+)/.exec(l); if (m) { expect(+m[1]).toBeGreaterThanOrEqual(0); expect(+m[1]).toBeLessThanOrEqual(400); expect(+m[2]).toBeGreaterThanOrEqual(0); expect(+m[2]).toBeLessThanOrEqual(415); } }
    all.push(...L.filter(l => l.startsWith('; --- ')).map(l => /--- (.+) \((?:line|fill|image)\)/.exec(l)[1]));
  }
  expect(all.sort()).toEqual(['Case back', 'Case bottom', 'Case left side', 'Case right side', 'Case top', 'Drawer back', 'Drawer bottom',
    'Drawer face (glue on the drawer front)', 'Drawer front', 'Drawer left side', 'Drawer right side']);
  expect(page.errors).toEqual([]);
});
