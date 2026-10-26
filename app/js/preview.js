/* LaserForge: Preview — draws what the G-code will actually do, not the design.
   Loaded as a plain script by index.html (in order); top-level names are shared between the files.

   buildPreview(gcodeResult, settings) reads the generated G-code line by line the way GRBL would
   (G0/G1 modal, X/Y/S/F carried over, M3/M4/M5, laser mode: G0 never burns) and turns it into a list
   of moves with start and end times. drawPreview(...) draws the moves up to a given time on the bed
   canvas: burns in orange, brighter for more power; travel as faint lines; the head where it is. */

const PV_CHUNK = 4000;   // moves per cached Path2D, so long image jobs draw quickly while scrubbing
const PV_LEVELS = 8;     // power steps drawn with their own brightness

function buildPreview(r, s) {
  const lines = r.L, tl = r.tl, n = lines.length;
  const flipY = s.origin === 'bottom-left';
  const toD = (y) => flipY ? s.bedH - y : y;   // machine Y -> bed drawing Y
  const x0 = [], y0 = [], x1 = [], y1 = [], lv = [], t1 = [], burn = [];
  const layers = [];   // {name, t: start time, i: first move}
  let x = 0, y = 0, S = 0, motion = 0, laser = false, t = 0, burnSec = 0, travelMM = 0, burnMM = 0;
  for (let i = 0; i < n; i++) {
    t += tl[i] || 0;
    const raw = lines[i];
    if (raw.startsWith('; ---')) { layers.push({ name: raw.slice(6).split(' (')[0], t, i: x0.length }); continue; }
    const l = raw.replace(/;.*/, '').trim().toUpperCase();
    if (!l) continue;
    if (/\bM[34]\b/.test(l)) laser = true;
    if (/\bM5\b/.test(l)) laser = false;
    const g = /\bG0*([01])\b/.exec(l); if (g) motion = +g[1];
    const sm = /S(-?[\d.]+)/.exec(l); if (sm) S = +sm[1];
    const xm = /X(-?[\d.]+)/.exec(l), ym = /Y(-?[\d.]+)/.exec(l);
    if (!xm && !ym) continue;
    const nx = xm ? +xm[1] : x, ny = ym ? +ym[1] : y;
    if (/^\$J=/.test(l) || /\bG91\b/.test(l)) { x = nx; y = ny; continue; }   // never in a job, but don't draw it if it is
    const d = Math.hypot(nx - x, ny - y);
    if (d > 1e-9) {
      const isBurn = motion === 1 && laser && S > 0;
      x0.push(x); y0.push(toD(y)); x1.push(nx); y1.push(toD(ny));
      lv.push(isBurn ? Math.max(1, Math.min(PV_LEVELS, Math.ceil(S / s.maxS * PV_LEVELS))) : 0);
      burn.push(isBurn ? 1 : 0); t1.push(t);
      if (isBurn) { burnSec += tl[i] || 0; burnMM += d; } else travelMM += d;
    }
    x = nx; y = ny;
  }
  const m = x0.length;
  const pv = {
    n: m, x0: Float32Array.from(x0), y0: Float32Array.from(y0), x1: Float32Array.from(x1), y1: Float32Array.from(y1),
    lv: Uint8Array.from(lv), t1: Float64Array.from(t1), total: t, layers, burnSec, burnMM, travelMM, chunks: [],
  };
  // cached paths per chunk: one per power level, one for travel
  for (let c = 0; c * PV_CHUNK < m; c++) {
    const a = c * PV_CHUNK, b = Math.min(m, a + PV_CHUNK);
    pv.chunks.push({ a, b, tEnd: pv.t1[b - 1], paths: null });
  }
  return pv;
}
function pvChunkPaths(pv, ch) {
  if (ch.paths) return ch.paths;
  const burns = [...Array(PV_LEVELS + 1)].map(() => new Path2D()), travel = new Path2D();
  for (let i = ch.a; i < ch.b; i++) {
    const p = pv.lv[i] ? burns[pv.lv[i]] : travel;
    p.moveTo(pv.x0[i], pv.y0[i]); p.lineTo(pv.x1[i], pv.y1[i]);
  }
  return (ch.paths = { burns, travel });
}
/* Index of the first move that ends after time t (binary search). */
function pvIndexAt(pv, t) {
  let lo = 0, hi = pv.n;
  while (lo < hi) { const mid = (lo + hi) >> 1; if (pv.t1[mid] <= t) lo = mid + 1; else hi = mid; }
  return lo;
}
/* Where the head is at time t, and whether it's burning there. */
function pvHeadAt(pv, t) {
  if (!pv.n) return null;
  const i = pvIndexAt(pv, t);
  if (i >= pv.n) return { x: pv.x1[pv.n - 1], y: pv.y1[pv.n - 1], burning: false, i: pv.n };
  const tStart = i ? pv.t1[i - 1] : 0, dur = pv.t1[i] - tStart, k = dur > 0 ? Math.min(1, Math.max(0, (t - tStart) / dur)) : 1;
  return { x: pv.x0[i] + (pv.x1[i] - pv.x0[i]) * k, y: pv.y0[i] + (pv.y1[i] - pv.y0[i]) * k, burning: !!pv.lv[i], i, k };
}
function pvLayerAt(pv, t) {
  let cur = null; for (const l of pv.layers) { if (l.t <= t + 1e-9) cur = l; else break; }
  return cur;
}
/* Draw the preview up to time t. view: {k, ox, oy} (bed mm -> screen px). */
function drawPreview(ctx, pv, t, view, opt) {
  const { k, ox, oy } = view;
  ctx.save();
  ctx.setTransform(ctx.getTransform().multiply(new DOMMatrix([k, 0, 0, k, ox, oy])));   // draw in bed mm
  ctx.lineCap = 'round';
  const px = 1 / k;   // one screen pixel in mm
  const strokeChunk = (paths, partial) => {
    if (opt.travel) { ctx.strokeStyle = 'rgba(120,160,210,.32)'; ctx.lineWidth = px; ctx.stroke(paths.travel); }
    for (let lvl = 1; lvl <= PV_LEVELS; lvl++) {
      ctx.strokeStyle = `rgba(255,${Math.round(150 - lvl * 8)},${Math.round(60 - lvl * 5)},${(0.25 + 0.75 * lvl / PV_LEVELS).toFixed(3)})`;
      ctx.lineWidth = Math.max(px * 1.3, opt.burnWidth || 0); ctx.stroke(paths.burns[lvl]);
    }
  };
  const end = pvIndexAt(pv, t);
  for (const ch of pv.chunks) {
    if (ch.a >= end) break;
    if (ch.b <= end) { strokeChunk(pvChunkPaths(pv, ch)); continue; }
    // the chunk the head is in: draw only up to the head
    const burns = [...Array(PV_LEVELS + 1)].map(() => new Path2D()), travel = new Path2D();
    for (let i = ch.a; i < end; i++) { const p = pv.lv[i] ? burns[pv.lv[i]] : travel; p.moveTo(pv.x0[i], pv.y0[i]); p.lineTo(pv.x1[i], pv.y1[i]); }
    const h = pvHeadAt(pv, t);
    if (h && h.i < pv.n && h.i >= ch.a) { const p = pv.lv[h.i] ? burns[pv.lv[h.i]] : travel; p.moveTo(pv.x0[h.i], pv.y0[h.i]); p.lineTo(h.x, h.y); }
    strokeChunk({ burns, travel });
  }
  ctx.restore();
  // the head
  const h = pvHeadAt(pv, t);
  if (h && t < pv.total) {
    const sx = ox + h.x * k, sy = oy + h.y * k, col = h.burning ? '#3d8bff' : '#3ecf8e';
    ctx.save(); ctx.strokeStyle = col; ctx.lineWidth = 1.6;
    ctx.beginPath(); ctx.moveTo(sx - 9, sy); ctx.lineTo(sx + 9, sy); ctx.moveTo(sx, sy - 9); ctx.lineTo(sx, sy + 9); ctx.stroke();
    ctx.beginPath(); ctx.arc(sx, sy, 4, 0, Math.PI * 2); ctx.stroke(); ctx.restore();
  }
}
