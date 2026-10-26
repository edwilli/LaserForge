/* LaserForge: DXF import (ASCII DXF from CAD programs, Fusion 360, Inkscape, LightBurn...).
   Loaded as a plain script by index.html (in order); top-level names are shared between the files.

   parseDXF(text) returns the same shape as parseSVG: {paths:[{pts,closed}], w0, h0} in mm, y down,
   plus info {units, skipped} for the log. Supported: LINE, LWPOLYLINE and POLYLINE (with arcs from
   bulges), CIRCLE, ARC, ELLIPSE, SPLINE, and blocks placed with INSERT. Text, dimensions and hatches
   are skipped (explode or convert text to curves in the CAD program first). Separate lines and arcs
   that meet end to end are joined, so a rectangle drawn as four lines becomes one closed shape. */

const DXF_UNITS = { 0: ['mm', 1], 1: ['inches', 25.4], 2: ['feet', 304.8], 4: ['mm', 1], 5: ['cm', 10], 6: ['m', 1000], 8: ['microinches', 25.4e-6], 9: ['mils', 0.0254], 10: ['yards', 914.4], 13: ['microns', 0.001], 14: ['decimetres', 100] };
const DXF_SKIP_NOTE = { TEXT: 'text', MTEXT: 'text', ATTRIB: 'text', ATTDEF: 'text', DIMENSION: 'dimensions', LEADER: 'leaders', MLEADER: 'leaders', HATCH: 'hatches', SOLID: 'filled areas', '3DFACE': '3D faces', IMAGE: 'images', POINT: 'points', VIEWPORT: null, XLINE: 'construction lines', RAY: 'construction lines',
  TRACE: 'filled areas', WIPEOUT: null, '3DSOLID': '3D solids', BODY: '3D solids', REGION: 'regions', MESH: '3D meshes', SURFACE: '3D surfaces',
  EXTRUDEDSURFACE: '3D surfaces', REVOLVEDSURFACE: '3D surfaces', LOFTEDSURFACE: '3D surfaces', SWEPTSURFACE: '3D surfaces', PLANESURFACE: '3D surfaces',
  HELIX: 'helixes', MLINE: 'multilines', OLE2FRAME: 'embedded objects', ACAD_TABLE: 'tables', TOLERANCE: 'dimensions', ARC_DIMENSION: 'dimensions' };

function dxfPairs(text) {
  if (/^AutoCAD Binary DXF/.test(text)) throw new Error('This is a binary DXF. Save it from your CAD program as an ASCII (text) DXF and try again.');
  const lines = text.split(/\r\n|\r|\n/), out = [];
  for (let i = 0; i + 1 < lines.length; i += 2) {
    const code = parseInt(lines[i].trim(), 10);
    if (isNaN(code)) throw new Error("This doesn't look like a DXF file.");
    out.push([code, lines[i + 1].trim()]);
  }
  return out;
}

/* Split the file into sections; each entity is {type, g: [[code, value], ...]} */
function dxfRead(text) {
  const pairs = dxfPairs(text);
  const header = {}, blocks = new Map(), entities = [];
  let i = 0;
  const readEntities = (until) => {   // entities up to a 0/<until> pair
    const list = [];
    while (i < pairs.length && !(pairs[i][0] === 0 && until.includes(pairs[i][1]))) {
      if (pairs[i][0] !== 0) { i++; continue; }
      const e = { type: pairs[i][1], g: [] }; i++;
      while (i < pairs.length && pairs[i][0] !== 0) e.g.push(pairs[i++]);
      if (e.type === 'POLYLINE') {   // the VERTEX entities that follow belong to it, up to SEQEND
        e.verts = [];
        while (i < pairs.length && pairs[i][0] === 0 && pairs[i][1] === 'VERTEX') {
          const v = { type: 'VERTEX', g: [] }; i++;
          while (i < pairs.length && pairs[i][0] !== 0) v.g.push(pairs[i++]);
          e.verts.push(v);
        }
        if (i < pairs.length && pairs[i][1] === 'SEQEND') { i++; while (i < pairs.length && pairs[i][0] !== 0) i++; }
      }
      list.push(e);
    }
    return list;
  };
  while (i < pairs.length) {
    if (!(pairs[i][0] === 0 && pairs[i][1] === 'SECTION')) { i++; continue; }
    const name = pairs[i + 1] && pairs[i + 1][1]; i += 2;
    if (name === 'HEADER') {
      let v = null;
      while (i < pairs.length && !(pairs[i][0] === 0 && pairs[i][1] === 'ENDSEC')) {
        if (pairs[i][0] === 9) v = pairs[i][1]; else if (v) header[v] = header[v] ?? pairs[i][1];
        i++;
      }
    } else if (name === 'BLOCKS') {
      while (i < pairs.length && !(pairs[i][0] === 0 && pairs[i][1] === 'ENDSEC')) {
        if (pairs[i][0] === 0 && pairs[i][1] === 'BLOCK') {
          const b = { g: [] }; i++;
          while (i < pairs.length && pairs[i][0] !== 0) b.g.push(pairs[i++]);
          b.entities = readEntities(['ENDBLK', 'ENDSEC']);
          if (i < pairs.length && pairs[i][1] === 'ENDBLK') { i++; while (i < pairs.length && pairs[i][0] !== 0) i++; }
          const name = dxfVal(b, 2);
          if (name) blocks.set(name, { base: [dxfNum(b, 10), dxfNum(b, 20)], entities: b.entities });
        } else i++;
      }
    } else if (name === 'ENTITIES') {
      entities.push(...readEntities(['ENDSEC']));
    } else {
      while (i < pairs.length && !(pairs[i][0] === 0 && pairs[i][1] === 'ENDSEC')) i++;
    }
  }
  return { header, blocks, entities };
}
const dxfVal = (e, code) => { const p = e.g.find(x => x[0] === code); return p ? p[1] : undefined; };
const dxfNum = (e, code, d = 0) => { const v = dxfVal(e, code); const n = v === undefined ? NaN : parseFloat(v); return isFinite(n) ? n : d; };
const dxfAll = (e, code) => e.g.filter(x => x[0] === code).map(x => parseFloat(x[1]));

/* Points along an arc from angle a0 to a1 (radians, counter-clockwise), at most `tol` from the true curve. */
function dxfArc(cx, cy, r, a0, a1, tol) {
  while (a1 <= a0) a1 += Math.PI * 2;
  const step = r > tol ? 2 * Math.acos(1 - tol / r) : Math.PI / 4;
  const n = Math.max(2, Math.min(3600, Math.ceil((a1 - a0) / Math.max(step, 1e-3))));
  const pts = [];
  for (let k = 0; k <= n; k++) { const a = a0 + (a1 - a0) * k / n; pts.push([cx + r * Math.cos(a), cy + r * Math.sin(a)]); }
  return pts;
}
/* Straight segment p->q, or an arc when bulge (tan of a quarter of the included angle) isn't 0. */
function dxfBulge(p, q, bulge, tol) {
  if (!bulge) return [p, q];
  const [x1, y1] = p, [x2, y2] = q, d = Math.hypot(x2 - x1, y2 - y1);
  if (d < 1e-12) return [p, q];
  const theta = 4 * Math.atan(bulge), r = d / (2 * Math.sin(theta / 2));
  const mx = (x1 + x2) / 2, my = (y1 + y2) / 2, h = r * Math.cos(theta / 2);   // centre is h from the chord's middle
  const nx = -(y2 - y1) / d, ny = (x2 - x1) / d;
  const cx = mx + nx * h, cy = my + ny * h;
  const a0 = Math.atan2(y1 - cy, x1 - cx), a1 = Math.atan2(y2 - cy, x2 - cx), rad = Math.abs(r);
  const pts = bulge > 0 ? dxfArc(cx, cy, rad, a0, a1, tol) : dxfArc(cx, cy, rad, a1, a0, tol).reverse();
  pts[0] = p; pts[pts.length - 1] = q;
  return pts;
}
function dxfPolyPts(verts, closed, tol) {   // verts: [{x, y, b}]
  if (verts.length < 2) return null;
  const out = [];
  const n = closed ? verts.length : verts.length - 1;
  for (let k = 0; k < n; k++) {
    const a = verts[k], b = verts[(k + 1) % verts.length];
    const seg = dxfBulge([a.x, a.y], [b.x, b.y], a.b, tol);
    out.push(...(out.length ? seg.slice(1) : seg));
  }
  return out;
}
/* NURBS curve by de Boor's algorithm. */
function dxfSpline(deg, knots, ctrl, weights, tol) {
  const n = ctrl.length;
  if (n < 2) return null;
  if (knots.length !== n + deg + 1) {   // missing or odd knots: clamped uniform
    knots = [];
    for (let k = 0; k < n + deg + 1; k++) knots.push(k <= deg ? 0 : k >= n ? n - deg : k - deg);
  }
  const w = weights.length === n ? weights : ctrl.map(() => 1);
  const t0 = knots[deg], t1 = knots[n];
  let len = 0; for (let k = 1; k < n; k++) len += Math.hypot(ctrl[k][0] - ctrl[k - 1][0], ctrl[k][1] - ctrl[k - 1][1]);
  const steps = Math.max(8 * n, Math.min(20000, Math.ceil(len / Math.max(tol * 4, 1e-6))));
  const at = (t) => {
    let s = deg; while (s < n - 1 && t >= knots[s + 1]) s++;
    const d = []; for (let j = 0; j <= deg; j++) { const c = ctrl[s - deg + j], ww = w[s - deg + j]; d.push([c[0] * ww, c[1] * ww, ww]); }
    for (let r = 1; r <= deg; r++) for (let j = deg; j >= r; j--) {
      const k = s - deg + j, den = knots[k + deg - r + 1] - knots[k], a = den ? (t - knots[k]) / den : 0;
      d[j] = [(1 - a) * d[j - 1][0] + a * d[j][0], (1 - a) * d[j - 1][1] + a * d[j][1], (1 - a) * d[j - 1][2] + a * d[j][2]];
    }
    return [d[deg][0] / d[deg][2], d[deg][1] / d[deg][2]];
  };
  const pts = [];
  for (let k = 0; k <= steps; k++) pts.push(at(t0 + (t1 - t0) * k / steps));
  return pts;
}

/* A smooth curve through points (centripetal Catmull-Rom), for splines saved with fit points only. */
function dxfThrough(P, closed, tol) {
  if (P.length < 3) return P;
  const pts = [P[0]], n = P.length, get = (k) => closed ? P[(k + n) % n] : P[Math.max(0, Math.min(n - 1, k))];
  const segs = closed ? n : n - 1;
  for (let i = 0; i < segs; i++) {
    const p0 = get(i - 1), p1 = get(i), p2 = get(i + 1), p3 = get(i + 2);
    const d = (a, b) => Math.max(Math.sqrt(Math.hypot(b[0] - a[0], b[1] - a[1])), 1e-9);
    const t1 = d(p0, p1), t2 = t1 + d(p1, p2), t3 = t2 + d(p2, p3);
    const steps = Math.max(4, Math.min(400, Math.ceil(Math.hypot(p2[0] - p1[0], p2[1] - p1[1]) / Math.max(tol * 20, 1e-6))));
    for (let k = 1; k <= steps; k++) {
      const t = t1 + (t2 - t1) * k / steps;
      const L = (a, b, ta, tb) => [((tb - t) * a[0] + (t - ta) * b[0]) / (tb - ta), ((tb - t) * a[1] + (t - ta) * b[1]) / (tb - ta)];
      const A1 = L(p0, p1, 0, t1), A2 = L(p1, p2, t1, t2), A3 = L(p2, p3, t2, t3);
      pts.push(L(L(A1, A2, 0, t2), L(A2, A3, t1, t3), t1, t2));
    }
  }
  return pts;
}

/* One entity -> paths in DXF units (y up). xf maps a point through any INSERT transforms. */
function dxfEntity(e, ctx, xf, depth) {
  const tol = ctx.tol, add = (pts, closed) => { if (pts && pts.length > 1) ctx.paths.push({ pts: pts.map(xf), closed }); };
  if (dxfNum(e, 67) === 1) return;   // paper space (layouts), not the drawing
  const mirror = dxfNum(e, 230, 1) < 0;   // drawn upside down (extrusion -Z): flip X
  const ocs = mirror ? (p) => xf([-p[0], p[1]]) : xf;
  const addO = (pts, closed) => { if (pts && pts.length > 1) ctx.paths.push({ pts: pts.map(ocs), closed }); };
  switch (e.type) {
    case 'LINE': add([[dxfNum(e, 10), dxfNum(e, 20)], [dxfNum(e, 11), dxfNum(e, 21)]], false); break;
    case 'CIRCLE': { const r = dxfNum(e, 40); if (r > 0) addO(dxfArc(dxfNum(e, 10), dxfNum(e, 20), r, 0, Math.PI * 2, tol), true); break; }
    case 'ARC': {
      const r = dxfNum(e, 40), d = Math.PI / 180;
      if (r > 0) addO(dxfArc(dxfNum(e, 10), dxfNum(e, 20), r, dxfNum(e, 50) * d, dxfNum(e, 51) * d, tol), false);
      break;
    }
    case 'ELLIPSE': {
      const cx = dxfNum(e, 10), cy = dxfNum(e, 20), mx = dxfNum(e, 11), my = dxfNum(e, 21), ratio = dxfNum(e, 40, 1);
      let p0 = dxfNum(e, 41, 0), p1 = dxfNum(e, 42, Math.PI * 2); while (p1 <= p0) p1 += Math.PI * 2;
      // centre and axis are in world coordinates; drawn upside down (extrusion -Z) the minor axis points the other way
      const a = Math.hypot(mx, my), ang = Math.atan2(my, mx), b = a * ratio * (mirror ? -1 : 1), ca = Math.cos(ang), sa = Math.sin(ang);
      const n = Math.max(16, Math.min(3600, Math.ceil((p1 - p0) / (a > tol ? 2 * Math.acos(1 - tol / a) : 0.2))));
      const pts = [];
      for (let k = 0; k <= n; k++) { const t = p0 + (p1 - p0) * k / n, x = a * Math.cos(t), y = b * Math.sin(t); pts.push([cx + x * ca - y * sa, cy + x * sa + y * ca]); }
      add(pts, Math.abs(p1 - p0 - Math.PI * 2) < 1e-6);
      break;
    }
    case 'LWPOLYLINE': {
      const verts = []; let cur = null;
      for (const [c, v] of e.g) {
        if (c === 10) { cur = { x: parseFloat(v), y: 0, b: 0 }; verts.push(cur); }
        else if (c === 20 && cur) cur.y = parseFloat(v);
        else if (c === 42 && cur) cur.b = parseFloat(v) || 0;
      }
      const closed = (dxfNum(e, 70) & 1) === 1;
      addO(dxfPolyPts(verts, closed, tol), closed);
      break;
    }
    case 'POLYLINE': {
      const flags = dxfNum(e, 70);
      if (flags & (16 | 64)) { ctx.skip('3D meshes'); break; }
      const verts = (e.verts || []).filter(v => !(dxfNum(v, 70) & 16))   // skip spline frame points
        .map(v => ({ x: dxfNum(v, 10), y: dxfNum(v, 20), b: dxfNum(v, 42) }));
      const closed = (flags & 1) === 1;
      ((flags & 8) ? add : addO)(dxfPolyPts(verts, closed, tol), closed);   // flag 8: a 3D polyline (world coordinates)
      break;
    }
    case 'SPLINE': {
      const deg = dxfNum(e, 71, 3), knots = dxfAll(e, 40), weights = dxfAll(e, 41);
      const cx = dxfAll(e, 10), cy = dxfAll(e, 20), fx = dxfAll(e, 11), fy = dxfAll(e, 21);
      const closed = (dxfNum(e, 70) & 1) === 1;
      let pts = null;
      if (cx.length >= 2) pts = dxfSpline(deg, knots, cx.map((x, k) => [x, cy[k] || 0]), weights, tol);
      else if (fx.length >= 2) pts = dxfThrough(fx.map((x, k) => [x, fy[k] || 0]), closed, tol);   // fit points only
      if (pts && closed) { const f = pts[0], l = pts[pts.length - 1]; if (Math.hypot(f[0] - l[0], f[1] - l[1]) > 1e-9) pts.push(f.slice()); }
      add(pts, closed);
      break;
    }
    case 'INSERT': {
      const name = dxfVal(e, 2), blk = ctx.blocks.get(name);
      if (!blk || depth > 16) break;
      if (name && name[0] === '*' && /^\*D/i.test(name)) { ctx.skip('dimensions'); break; }
      const sx = dxfNum(e, 41, 1), sy = dxfNum(e, 42, 1), rot = dxfNum(e, 50) * Math.PI / 180;
      const cols = Math.max(1, dxfNum(e, 70, 1)), rows = Math.max(1, dxfNum(e, 71, 1)), dc = dxfNum(e, 44), dr = dxfNum(e, 45);
      const [bx, by] = blk.base, c = Math.cos(rot), s = Math.sin(rot);
      for (let ci = 0; ci < cols; ci++) for (let ri = 0; ri < rows; ri++) {
        const ix = dxfNum(e, 10) + (ci * dc * c - ri * dr * s), iy = dxfNum(e, 20) + (ci * dc * s + ri * dr * c);
        const inner = ([x, y]) => { const X = (x - bx) * sx, Y = (y - by) * sy; return ocs([ix + X * c - Y * s, iy + X * s + Y * c]); };
        for (const be of blk.entities) dxfEntity(be, ctx, inner, depth + 1);
      }
      break;
    }
    default:
      if (e.type in DXF_SKIP_NOTE) { if (DXF_SKIP_NOTE[e.type]) ctx.skip(DXF_SKIP_NOTE[e.type]); }
      else ctx.skip(e.type.toLowerCase());
  }
}

/* Join open paths whose ends meet (within tol), so shapes drawn as separate lines become one path. */
function dxfJoin(paths, tol) {
  const done = paths.filter(p => p.closed), open = paths.filter(p => !p.closed).map(p => p.pts);
  const key = ([x, y]) => `${Math.round(x / tol)},${Math.round(y / tol)}`;
  const near = (a, b) => Math.hypot(a[0] - b[0], a[1] - b[1]) <= tol;
  const ends = new Map();   // grid cell -> indexes of open paths with an end there
  const reg = (k, i) => { if (!ends.has(k)) ends.set(k, new Set()); ends.get(k).add(i); };
  const cellsAround = ([x, y]) => { const cx = Math.round(x / tol), cy = Math.round(y / tol), out = []; for (let dx = -1; dx <= 1; dx++) for (let dy = -1; dy <= 1; dy++) out.push(`${cx + dx},${cy + dy}`); return out; };
  open.forEach((p, i) => { reg(key(p[0]), i); reg(key(p[p.length - 1]), i); });
  const used = new Uint8Array(open.length);
  const take = (pt, self) => {   // an unused path with an end at pt
    for (const k of cellsAround(pt)) for (const i of ends.get(k) || []) {
      if (used[i] || i === self) continue;
      const p = open[i];
      if (near(p[0], pt)) return [i, p];
      if (near(p[p.length - 1], pt)) return [i, p.slice().reverse()];
    }
    return null;
  };
  for (let i = 0; i < open.length; i++) {
    if (used[i]) continue;
    used[i] = 1; let chain = open[i].slice();
    for (let grow = true; grow;) {   // extend at the end, then at the start
      grow = false;
      let t = take(chain[chain.length - 1], i);
      if (t) { used[t[0]] = 1; chain = chain.concat(t[1].slice(1)); grow = true; continue; }
      t = take(chain[0], i);
      if (t) { used[t[0]] = 1; chain = t[1].slice().reverse().concat(chain.slice(1)); grow = true; }
    }
    const closed = chain.length > 2 && near(chain[0], chain[chain.length - 1]);
    if (closed) chain[chain.length - 1] = chain[0].slice();
    done.push({ pts: chain, closed });
  }
  return done;
}

function parseDXF(text) {
  const { header, blocks, entities } = dxfRead(text);
  // $INSUNITS says the drawing's units. Without it (or "unitless"), $MEASUREMENT 0 means an imperial
  // drawing, so inches; otherwise mm. R12 files have neither.
  const code = parseInt(header.$INSUNITS, 10);
  const [units, mm] = code > 0 && DXF_UNITS[code] ? DXF_UNITS[code]
    : header.$MEASUREMENT === '0' ? ['inches (imperial drawing)', 25.4] : ['mm (the file doesn’t say; if the size is off by 25.4×, it was inches)', 1];
  const skipped = new Map();
  const ctx = { blocks, paths: [], tol: 0.01 / mm, skip: (what) => skipped.set(what, (skipped.get(what) || 0) + 1) };
  for (const e of entities) dxfEntity(e, ctx, (p) => p, 0);
  if (!ctx.paths.length) {
    const kinds = [...skipped.keys()];
    let why = kinds.length ? ` It only has ${kinds.join(', ')}.` : ' It looks empty.';
    if (kinds.includes('text')) why += ' Convert text to curves (explode it) in your CAD program first.';
    if (kinds.some(k => /^3D/.test(k))) why += ' 3D models need a flat 2D drawing: export a sketch or a projection instead.';
    throw new Error('No shapes LaserForge can cut in this DXF.' + why);
  }
  let paths = dxfJoin(ctx.paths, 0.02 / mm);
  let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
  paths = paths.map(({ pts, closed }) => {
    pts = pts.map(([x, y]) => [x * mm, -y * mm]);   // to mm, and y down like the bed
    if (closed) {   // end exactly where it starts (rounding leaves it a hair off, which upsets the simplifier)
      const f = pts[0], l = pts[pts.length - 1];
      if (Math.hypot(f[0] - l[0], f[1] - l[1]) < 0.02) pts[pts.length - 1] = f.slice(); else pts.push(f.slice());
    }
    const s = rdp(pts, 0.01);
    for (const [x, y] of s) { if (x < minX) minX = x; if (y < minY) minY = y; if (x > maxX) maxX = x; if (y > maxY) maxY = y; }
    return { pts: s, closed };
  });
  for (const p of paths) p.pts = p.pts.map(([x, y]) => [x - minX, y - minY]);
  return { paths, w0: Math.max(maxX - minX, 0.01), h0: Math.max(maxY - minY, 0.01), info: { units, skipped: [...skipped.entries()] } };
}
