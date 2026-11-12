/* LaserForge: the saya (blade sheath) maker.
   Loaded as a plain script by index.html (in order); top-level names are shared between the files.

   From a closed blade outline (bed mm, y down) it builds the three layers of a laminated saya:
     cavity = the blade grown by `clearance`, swept toward the mouth so the blade always slides
              straight out (a choil or finger notch can't trap it);
     outer  = the cavity grown by `wall`, cut off square at the mouth (or its bounding rectangle);
     top and bottom = outer; middle = outer minus the cavity: a U-shaped spacer, open at the mouth.
   Polygon offsets and booleans use Clipper (vendor/clipper.js), on integer microns. */

const SAYA_DEFAULTS = { mouth: 'left', wall: 8, clearance: 0.8, extend: 0, shape: 'follow', gap: 5, pin: true, pinDia: 3.175 };
const CL = 1000;   // Clipper works on integers: 1 unit = 1 micron

const clIn = pts => pts.map(([x, y]) => ({ X: Math.round(x * CL), Y: Math.round(y * CL) }));
const clOut = paths => paths.map(p => p.map(q => [q.X / CL, q.Y / CL]));
function clOffset(paths, mm) {
  const co = new ClipperLib.ClipperOffset(2, 0.01 * CL);   // round corners, within 0.01 mm
  co.AddPaths(paths, ClipperLib.JoinType.jtRound, ClipperLib.EndType.etClosedPolygon);
  const out = new ClipperLib.Paths(); co.Execute(out, mm * CL); return out;
}
function clBool(type, subj, clip) {
  const c = new ClipperLib.Clipper(), out = new ClipperLib.Paths();
  c.AddPaths(subj, ClipperLib.PolyType.ptSubject, true);
  if (clip) c.AddPaths(clip, ClipperLib.PolyType.ptClip, true);
  c.Execute(type, out, ClipperLib.PolyFillType.pftNonZero, ClipperLib.PolyFillType.pftNonZero);
  return out;
}
const clRect = (x0, y0, x1, y1) => [clIn([[x0, y0], [x1, y0], [x1, y1], [x0, y1]])];   // as Paths

/* Turn the drawing so the mouth faces -x (and back again). */
const SAYA_TURN = {
  left: [p => p, p => p],
  right: [([x, y]) => [-x, y], ([x, y]) => [-x, y]],
  top: [([x, y]) => [y, x], ([x, y]) => [y, x]],
  bottom: [([x, y]) => [-y, x], ([x, y]) => [y, -x]],
};

/* Which end is the mouth? The heel end of a blade is taller than the tip end, so compare how tall the
   outline is a little way in from each end of its long axis. */
function guessMouth(pts) {
  const [x0, y0, x1, y1] = bbox(pts), horiz = (x1 - x0) >= (y1 - y0);
  const across = (at) => {   // height (or width) of the outline at one position along its length
    const hits = [];
    for (let i = 0; i < pts.length; i++) {
      const [ax, ay] = pts[i], [bx, by] = pts[(i + 1) % pts.length];
      const [a, b, ca, cb] = horiz ? [ax, bx, ay, by] : [ay, by, ax, bx];
      if ((a <= at) !== (b <= at)) hits.push(ca + (cb - ca) * (at - a) / (b - a));
    }
    return hits.length ? Math.max(...hits) - Math.min(...hits) : 0;
  };
  const [lo, hi] = horiz ? [x0, x1] : [y0, y1], k = (hi - lo) * 0.06;
  const startTaller = across(lo + k) >= across(hi - k);
  return horiz ? (startTaller ? 'left' : 'right') : (startTaller ? 'top' : 'bottom');
}

/* blade: closed outline [[x,y],...] in bed mm. Returns {outer:[pts...], middle:[pts...], cavity:[pts...]} in bed mm. */
function makeSaya(blade, opt) {
  const o = { ...SAYA_DEFAULTS, ...opt }, [turn, back] = SAYA_TURN[o.mouth] || SAYA_TURN.left;
  const b = ClipperLib.Clipper.SimplifyPolygon(clIn(blade.map(turn)), ClipperLib.PolyFillType.pftNonZero);
  if (!b.length) throw new Error('The blade outline needs to be a closed shape.');
  const pts = clOut(b).flat(), [minX, minY, maxX, maxY] = bbox(pts);
  const L = (maxX - minX) + o.wall + o.clearance + o.extend + 20;
  // sweep the blade toward the mouth: add a long, thin bar pointing at -x to every point of the outline
  const bar = clRect(-L, -0.001, 0, 0.001)[0];
  let swept = clBool(ClipperLib.ClipType.ctUnion, b);   // the blade itself, plus…
  for (const p of b) swept = clBool(ClipperLib.ClipType.ctUnion, swept, ClipperLib.Clipper.MinkowskiSum(bar, p, true));
  const cavity = clOffset(swept, o.clearance);
  const mouthX = minX - o.extend, far = maxX + o.clearance + o.wall + 1, big = (maxY - minY) + 2 * (o.wall + o.clearance) + 50;
  let outer = clBool(ClipperLib.ClipType.ctIntersection, clOffset(cavity, o.wall), clRect(mouthX, minY - big, far, maxY + big));
  if (o.shape === 'rect') { const [a, c, d, e] = bbox(clOut(outer).flat()); outer = clRect(a, c, d, e); }
  const middle = clBool(ClipperLib.ClipType.ctDifference, outer, cavity);
  const toBed = paths => clOut(paths).map(p => p.map(back)).filter(p => p.length > 2).map(p => p.concat([p[0]]));
  // Retention pin: in the choil / finger notch, at the spot with the most room. A notch is empty space the
  // sweep filled in that has blade on the handle side of it too (so a rounded heel corner, which has only
  // handle beside it, doesn't count). The pin goes in after the blade, which then can't come out past it.
  let pin = null, pinRoom = 0;
  if (o.pin && o.pinDia > 0) {
    const grown = clOffset(b, o.clearance), outline = clOut(b).map(p => p.concat([p[0]]));
    const bladeTowardMouth = (x, y) => outline.some(r => r.some((q, i) => {   // does a line toward the mouth cross the blade?
      if (!i) return false; const [ax, ay] = r[i - 1], [bx, by] = q;
      if ((ay <= y) === (by <= y)) return false;
      const xc = ax + (bx - ax) * (y - ay) / (by - ay); return xc < x; }));
    const space = clBool(ClipperLib.ClipType.ctIntersection, clBool(ClipperLib.ClipType.ctDifference, cavity, grown), clRect(minX, minY - big, far, maxY + big));
    for (const poly of clOut(space)) {
      const ring = poly.concat([poly[0]]), [a, c, d, e] = bbox(poly), step = 0.2;
      for (let x = a; x <= d; x += step) for (let y = c; y <= e; y += step) {
        if (!pointInPoly([x, y], poly) || !bladeTowardMouth(x, y)) continue;
        let m = Infinity;   // room = distance to the nearest edge of the space
        for (let i = 0; i < ring.length - 1 && m > pinRoom; i++) {
          const [ax, ay] = ring[i], [bx, by] = ring[i + 1], L = (bx - ax) ** 2 + (by - ay) ** 2;
          const t = L ? Math.max(0, Math.min(1, ((x - ax) * (bx - ax) + (y - ay) * (by - ay)) / L)) : 0;
          m = Math.min(m, Math.hypot(x - ax - t * (bx - ax), y - ay - t * (by - ay)));
        }
        if (m > pinRoom) { pinRoom = m; pin = [x, y]; }
      }
    }
    if (pinRoom < o.pinDia / 2) pin = null;   // no notch big enough for the pin
    else pin = back(pin);
  }
  return { outer: toBed(outer), middle: toBed(middle), cavity: toBed(cavity), pin, pinRoom };
}
