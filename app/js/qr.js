/* LaserForge: QR codes.
   Loaded as a plain script by index.html (in order); top-level names are shared between the files.

   A QR code is a vector layer (kind 'qr') whose paths are made from its settings in o.qr, so the text can be
   changed later. The dark modules become filled outlines (touching modules merged with Clipper); with
   "invert" the light modules and the quiet zone are burned instead, for dark materials such as slate.
   Encoding is done by qrcode-generator (vendor/qrcode.js), as UTF-8 bytes. */

const QR_DEFAULTS = { text: 'https://', ecc: 'M', quiet: 2, invert: false };
const QR_SIZE = 30;   // mm, for a new QR code

/* Returns {paths, w0, h0, modules} in module units (one module = 1), quiet zone included. */
function qrPaths(opt) {
  const o = { ...QR_DEFAULTS, ...opt };
  qrcode.stringToBytes = qrcode.stringToBytesFuncs['UTF-8'];
  const q = qrcode(0, o.ecc);   // 0: the smallest version that fits
  q.addData(o.text || ' ', 'Byte');
  try { q.make(); } catch (e) { throw new Error('That is too much text for a QR code. Shorten it, or use a lower error correction (L).'); }
  const n = q.getModuleCount(), z = Math.max(0, Math.round(o.quiet)), N = n + 2 * z, rects = [];
  for (let r = 0; r < n; r++) {   // each run of dark modules in a row is one rectangle
    for (let c = 0; c < n;) {
      if (!q.isDark(r, c)) { c++; continue; }
      let e = c; while (e < n && q.isDark(r, e)) e++;
      rects.push(clRect(c + z, r + z, e + z, r + 1 + z)[0]); c = e;
    }
  }
  let shape = clBool(ClipperLib.ClipType.ctUnion, rects);
  if (o.invert) shape = clBool(ClipperLib.ClipType.ctDifference, clRect(0, 0, N, N), shape);
  const paths = clOut(shape).map(p => ({ pts: p.concat([p[0].slice()]), closed: true }));
  return { paths, w0: N, h0: N, modules: n };
}
