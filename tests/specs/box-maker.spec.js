// Box maker: finger-jointed wooden boxes that really go together, a living-hinge wall that matches its
// bottom, and a one-piece cardboard mailer with its fold lines burned first.
const { test, expect } = require('@playwright/test');
const H = require('../helpers');

const form = page => page.locator('.boxbox');
const fieldIn = (page, label) => form(page).locator(`label.field:has(span:text-is("${label}")) input`).first();
async function setIn(page, label, v) { await fieldIn(page, label).fill(String(v)); await fieldIn(page, label).press('Tab'); }
async function openBox(page) { await page.getByRole('button', { name: /Box maker/ }).click(); await expect(form(page)).toBeVisible(); }
const layerNames = page => page.evaluate(() => [...document.querySelectorAll('.obj .nm')].map(e => e.textContent));

test('finger joints: every bit of wood in each box belongs to exactly one piece', async ({ page }) => {
  await H.openApp(page);
  const r = await page.evaluate(() => {
    const t = 3, f = 7.5; boxFaces.t = t;
    const boxes = {
      lid: boxFaces(86, 66, 43),
      slide: boxFaces(92, 66, 60, { frontZ: 43 }),
      case: boxFaces(90, 70, 50, { top: true, front: false }),
    };
    const out = {};
    for (const [name, faces] of Object.entries(boxes)) {
      const shapes = faces.map(P => { const g = fingerFace(P, faces, t, f); return { P, polys: solid([g.base], g.cut, 0).map(g.flip) }; });
      const has = (s, p3) => { if (!s.P.box.every(([a, b], i) => p3[i] > a && p3[i] < b)) return false;
        const k = s.P.n, [u, v] = [0, 1, 2].filter(a => a !== k), p2 = [p3[u] - s.P.box[u][0], s.P.box[v][1] - p3[v]];
        return s.polys.some(q => pointInPoly(p2, q)); };
      let bad = 0, n = 0;
      for (const s of shapes) {   // sample every face's slab on a fine grid
        const [[x0, x1], [y0, y1], [z0, z1]] = s.P.box;
        for (let x = x0 + 0.23; x < x1; x += 0.71) for (let y = y0 + 0.19; y < y1; y += 0.71) for (let z = z0 + 0.17; z < z1; z += 0.71) {
          const c = shapes.filter(q => has(q, [x, y, z])).length; n++; if (c !== 1) bad++; }
      }
      out[name] = { bad, n, pieces: shapes.length };
    }
    return out;
  });
  for (const [name, v] of Object.entries(r)) { expect(v.n, name).toBeGreaterThan(10000); expect(v.bad, name).toBe(0); }
  expect(r.lid.pieces).toBe(5); expect(r.slide.pieces).toBe(5); expect(r.case.pieces).toBe(5);
});

test('finger joints: every piece is one solid outline, with no corner hanging on by a point', async ({ page }) => {
  await H.openApp(page);
  const bad = await page.evaluate(() => {
    const out = [];
    for (const [w, d, h] of [[200, 100, 50], [80, 60, 40], [150, 150, 30], [60, 200, 80]])
      for (const style of ['lid', 'slide', 'drawer']) for (const opens of ['front', 'side']) for (const kerf of [0, 0.1]) {
        const b = makeBox({ style, opens, w, d, h, t: 3, kerf });
        for (const p of b.parts) {
          const P = p.polys;
          // one outline, and no point visited twice (a corner joined by a single point repeats that point)
          const keys = P.length ? P[0].slice(0, -1).map(([x, y]) => x.toFixed(3) + ',' + y.toFixed(3)) : [];
          if (P.length !== 1 || new Set(keys).size !== keys.length) out.push(`${w}x${d}x${h} ${style} ${opens} kerf ${kerf}: ${p.name} (${P.length} outlines)`);
        }
      }
    return out;
  });
  expect(bad).toEqual([]);
});

test('living hinge: the wall goes once round the bottom, and its tabs match the notches', async ({ page }) => {
  await H.openApp(page);
  const r = await page.evaluate(() => {
    const t = 3, b = makeBox({ rounded: true, kerf: 0, w: 80, d: 60, h: 40, radius: 12 });
    const bottom = b.parts.find(p => p.name === 'Box bottom').polys[0], wall = b.parts.find(p => p.name.startsWith('Box wall'));
    const [wx0, , wx1, wy1] = bbox(wall.polys[0]), H = 40;
    // tabs: along the wall's bottom band; notches: around the bottom plate, half a thickness in from the edge
    let tabs = 0; for (let x = wx0; x < wx1; x += 0.05) if (pointInPoly([x, H + t / 2], wall.polys[0])) tabs += 0.05;
    const X = 86, Y = 66, R = 12, ring = roundedRect(X - t, Y - t, R - t / 2).map(([x, y]) => [x + t / 2, y + t / 2]);
    let notch = 0, per = 0;
    for (let i = 0; i < ring.length - 1; i++) { const [ax, ay] = ring[i], [bx, by] = ring[i + 1], L = Math.hypot(bx - ax, by - ay); per += L;
      for (let s = 0.025; s < L; s += 0.05) if (!pointInPoly([ax + (bx - ax) * s / L, ay + (by - ay) * s / L], bottom)) notch += 0.05; }
    return { len: wx1 - wx0, per, tabs, notch, slits: wall.lines.length, height: wy1 };
  });
  expect(Math.abs(r.len - r.per)).toBeLessThan(0.5);        // the strip is as long as the wall's centreline
  expect(r.tabs).toBeGreaterThan(20);
  expect(Math.abs(r.tabs - r.notch)).toBeLessThan(0.5);      // as much tab as notch
  expect(r.slits).toBeGreaterThan(40);
  expect(r.height).toBeCloseTo(43, 1);
});

test('each wooden style from the form: its pieces as layers, all cut, inside sizes as asked', async ({ page }) => {
  await H.openApp(page);
  const want = {
    'Lid box': ['Box bottom', 'Box front', 'Box back', 'Box left side', 'Box right side', 'Box lid', 'Box lid lip (glue under the lid, centred)'],
    'Drawer box': ['Case bottom', 'Case top', 'Case back', 'Case left side', 'Case right side', 'Drawer bottom', 'Drawer front', 'Drawer back', 'Drawer left side', 'Drawer right side', 'Drawer face (glue on the drawer front)'],
    'Sliding lid': ['Box bottom', 'Box front', 'Box back', 'Box left side', 'Box right side', 'Box liner 1 (inside the left side)', 'Box liner 2 (inside the right side)', 'Box side rail 1', 'Box side rail 2', 'Box back rail', 'Box sliding lid', 'Box lid pull (glue on top of the lid, along the front edge)'],
  };
  for (const [style, names] of Object.entries(want)) {
    await page.getByRole('button', { name: 'New', exact: true }).click().catch(() => {});
    await expect(page.locator('.obj')).toHaveCount(0);
    await openBox(page);
    await form(page).getByRole('button', { name: 'Wood', exact: true }).click();
    await form(page).getByRole('button', { name: style, exact: true }).click();
    await form(page).getByRole('button', { name: 'Inside', exact: true }).click();
    await setIn(page, 'Width', 70); await setIn(page, 'Depth', 50); await setIn(page, 'Height', 30);
    await form(page).getByRole('button', { name: 'Create box' }).click();
    await expect(form(page)).toHaveCount(0);
    expect((await layerNames(page)).sort()).toEqual([...names].sort());
    await expect(page.locator('.console .log')).toContainText('70 × 50 × 30 mm inside');
    const g = await H.saveGcode(page);
    expect(g.filter(l => l.startsWith('; --- ')).every(l => /\(line\)/.test(l))).toBe(true);
  }
  expect(page.errors).toEqual([]);
});

test('outside sizes: the assembled lid box measures what was asked', async ({ page }) => {
  await H.openApp(page);
  const r = await page.evaluate(() => {
    const b = makeBox({ dims: 'outside', w: 100, d: 70, h: 50, t: 3, kerf: 0 });
    const size = n => { const [x0, y0, x1, y1] = bbox(b.parts.find(p => p.name === n).polys.flat()); return [+(x1 - x0).toFixed(2), +(y1 - y0).toFixed(2)]; };
    return { bottom: size('Box bottom'), front: size('Box front'), inside: b.inside };
  });
  expect(r.bottom).toEqual([100, 70]);
  expect(r.front[1] + 3).toBe(50);   // walls plus the lid on top
  expect(r.inside).toEqual({ W: 94, D: 64, H: 44 });
});

test('cardboard mailer: one cut outline, fold lines burned first, scored or perforated', async ({ page }) => {
  await H.openApp(page);
  await openBox(page);
  await form(page).getByRole('button', { name: 'Cardboard / cardstock' }).click();
  await setIn(page, 'Width', 120); await setIn(page, 'Depth', 90); await setIn(page, 'Height', 40);
  await form(page).getByRole('button', { name: 'Create box' }).click();
  expect(await layerNames(page)).toEqual(['Mailer box folds', 'Mailer box cut']);
  let g = await H.saveGcode(page);
  const heads = g.filter(l => l.startsWith('; --- '));
  expect(heads[0]).toMatch(/Mailer box folds \(line\) speed 1500 power 15%/);
  expect(heads[1]).toMatch(/Mailer box cut \(line\)/);
  const r = await page.evaluate(() => { const b = makeBox({ material: 'card', w: 120, d: 90, h: 40, cardT: 0.4 });
    const cut = b.parts.find(p => p.role === 'cut'), folds = b.parts.find(p => p.role === 'fold');
    return { outlines: cut.polys.length, folds: folds.lines.length, bb: bbox(cut.polys.flat()).map(v => +v.toFixed(1)) }; });
  expect(r.outlines).toBe(1);      // one piece
  expect(r.folds).toBe(12);
  expect(r.bb[2] - r.bb[0]).toBeCloseTo(120 + 2 * 40, 0);   // side walls either side of the bottom
  // perforated folds are dashes
  await page.locator('.obj').first().click();
  await page.keyboard.press('Control+a').catch(() => {});
  const d = await page.evaluate(() => makeBox({ material: 'card', folds: 'perforate', w: 120, d: 90, h: 40 }).parts.find(p => p.role === 'fold').lines.length);
  expect(d).toBeGreaterThan(60);
  expect(page.errors).toEqual([]);
});

test('a box too small for its walls is refused with a reason', async ({ page }) => {
  await H.openApp(page);
  await openBox(page);
  await form(page).getByRole('button', { name: 'Outside', exact: true }).click();
  await setIn(page, 'Height', 8);
  await form(page).getByRole('button', { name: 'Create box' }).click();
  await expect(page.locator('.console .log')).toContainText('inside height would be');
  await expect(page.locator('.obj')).toHaveCount(0);
});

test('3D preview: every style assembles to the size of the box, and the sliders open it', async ({ page }) => {
  await H.openApp(page);
  const r = await page.evaluate(() => {
    const size = o => { const all = new THREE.Box3();
      for (const p of box3dParts({ ...BOX_DEFAULTS, w: 80, d: 60, h: 40, t: 3, ...o }).parts) for (const g of p.geoms) { g.computeBoundingBox(); all.union(g.boundingBox); }
      const v = all.getSize(new THREE.Vector3()); return [v.x, v.y, v.z].map(n => +n.toFixed(2)); };
    return { lid: size({}), round: size({ rounded: true }), slide: size({ style: 'slide' }), drawer: size({ style: 'drawer' }), card: size({ material: 'card', cardT: 0.4 }) };
  });
  expect(r.lid).toEqual([86, 66, 46]);                  // walls, bottom, and the lid on top
  expect(r.round).toEqual([86, 66, 46]);
  expect(r.slide).toEqual([92, 66, 3 + 40 + 3 + 0.2 + 4]);   // liners inside the walls; bottom, cavity, lid channel, rail
  expect(r.drawer).toEqual([92.2, 72.2, 49.2]);         // the case (drawer + clearance + top and bottom), plus the drawer face in front
  expect(r.card[0]).toBeCloseTo(80.8, 1); expect(r.card[2]).toBeCloseTo(41.2, 1);

  // in the app: the preview opens beside the form, follows its settings, and opens the box
  await openBox(page);
  await form(page).getByRole('button', { name: 'Wood', exact: true }).click();
  await form(page).getByRole('button', { name: 'Drawer box', exact: true }).click();
  await form(page).getByRole('button', { name: /Show 3D preview/ }).click();
  await expect(page.locator('.box3d canvas')).toBeVisible();
  await expect(page.locator('.box3dctl')).toContainText('Pull the drawer');
  const shot1 = await page.locator('.box3dview').screenshot();
  await page.locator('.box3dctl input').nth(1).fill('1');
  const shot2 = await page.locator('.box3dview').screenshot();
  expect(shot1.equals(shot2)).toBe(false);
  await form(page).getByRole('button', { name: 'Sliding lid', exact: true }).click();
  await expect(page.locator('.box3dctl')).toContainText('Slide the lid');
  await setIn(page, 'Height', 2);
  await expect(page.locator('.box3derr')).toContainText('inside height');
  await page.locator('.box3dh .x').click();
  await expect(page.locator('.box3d')).toHaveCount(0);
  expect(page.errors).toEqual([]);
});

test('opens on the side, and the sliding lid pull: lip, notch or none', async ({ page }) => {
  await H.openApp(page);
  const r = await page.evaluate(() => {
    const size = o => { const all = new THREE.Box3();
      for (const p of box3dParts({ ...BOX_DEFAULTS, w: 80, d: 60, h: 40, t: 3, ...o }).parts) for (const g of p.geoms) { g.computeBoundingBox(); all.union(g.boundingBox); }
      const v = all.getSize(new THREE.Vector3()); return [v.x, v.y, v.z].map(n => +n.toFixed(2)); };
    const dims = (o, name) => { const b = makeBox({ ...BOX_DEFAULTS, w: 80, d: 60, h: 40, t: 3, kerf: 0, ...o });
      const p = b.parts.find(p => p.name.startsWith(name)); const [x0, y0, x1, y1] = bbox(p.polys.flat()); return { size: [+(x1 - x0).toFixed(2), +(y1 - y0).toFixed(2)], inside: b.inside, n: p.polys[0].length }; };
    const names = o => makeBox({ ...BOX_DEFAULTS, style: 'slide', ...o }).parts.map(p => p.name);
    return {
      front: size({ style: 'slide' }), side: size({ style: 'slide', opens: 'side' }),
      drawerSide: size({ style: 'drawer', opens: 'side' }), drawerFront: size({ style: 'drawer' }),
      frontWall: dims({ style: 'slide' }, 'Box front'), sideWall: dims({ style: 'slide', opens: 'side' }, 'Box front'),
      lip: names({ pull: 'lip' }), notch: names({ pull: 'notch' }), none: names({ pull: 'none' }),
      lipSize: dims({ style: 'slide' }, 'Box lid pull'),
    };
  });
  // the same box, turned: the outside is the same size, and the short opening wall runs along the other edge
  expect(r.front).toEqual([92, 66, 50.2]);
  expect(r.side).toEqual([86, 72, 50.2]);
  expect(r.drawerSide).toEqual([92.2, 72.2, 49.2]);   // turned, it measures the same: side walls one way, back wall + face the other
  expect(r.frontWall.size[0]).toBe(92); expect(r.sideWall.size[0]).toBe(72);
  expect(r.sideWall.inside).toEqual({ W: 80, D: 60, H: 40 });
  // the pull
  expect(r.lip).toContain('Box lid pull (glue on top of the lid, along the front edge)');
  expect(r.lip).toContain('Box sliding lid');
  expect(r.notch).toContain('Box sliding lid (notch at the front)');
  expect(r.notch.some(n => n.startsWith('Box lid pull'))).toBe(false);
  expect(r.none).toContain('Box sliding lid'); expect(r.none.some(n => n.startsWith('Box lid pull'))).toBe(false);
  expect(r.lipSize.size).toEqual([79.6, 6]);   // fits between the rails (inside width less the clearance)

  // in the form
  await openBox(page);
  await form(page).getByRole('button', { name: 'Wood', exact: true }).click();
  await form(page).getByRole('button', { name: 'Sliding lid', exact: true }).click();
  await form(page).getByRole('button', { name: 'Side', exact: true }).click();
  await expect(form(page)).toContainText('The lid slides out across the width');
  await form(page).getByRole('button', { name: 'Notch', exact: true }).click();
  await form(page).getByRole('button', { name: 'Create box' }).click();
  expect(await layerNames(page)).toContain('Box sliding lid (notch at the front)');
  expect(page.errors).toEqual([]);
});
