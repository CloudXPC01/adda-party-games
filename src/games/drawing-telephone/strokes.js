// Drawing Telephone: the drawing format. Pure, no DOM (the engine validates with it, draw.js renders with it).
//
// A drawing is an array of strokes: [{ c, w, p }]
//   c  colour index 0..5 (ink, pink, sun, sky, lime, tang)
//   w  width index 0..1 (thin, thick)
//   p  "x,y,x,y,..." integer points in a 0..1000 square, simplified at capture time
// JSON only. Firebase drops empty arrays, so a missing drawing means [] (a blank page).

export const SPACE = 1000;
export const COLOR_COUNT = 6;
export const WIDTH_COUNT = 2;
export const WIDTHS = [9, 24];           // stroke width in the 0..1000 space
export const MIN_DIST = 5;               // points closer than this to the last kept point are dropped
export const RDP_EPS = 1.6;              // max deviation (0..1000 units) when straightening a finished stroke
export const MAX_DRAW_BYTES = 40000;     // JSON length of the stroke array
export const MAX_STROKES = 800;
export const MAX_POINTS = 1500;          // points per stroke
export const MAX_TEXT = 80;

export const quant = (v) => Math.max(0, Math.min(SPACE, Math.round(Number(v) || 0)));

/** Drops points closer than minDist to the last kept point. Keeps the first and the last point. flat = [x,y,x,y,...] */
export function simplify(flat, minDist = MIN_DIST) {
  if (!Array.isArray(flat) || flat.length < 4) return Array.isArray(flat) ? flat.slice(0, 2) : [];
  const out = [flat[0], flat[1]];
  const d2 = minDist * minDist;
  for (let i = 2; i < flat.length; i += 2) {
    const dx = flat[i] - out[out.length - 2];
    const dy = flat[i + 1] - out[out.length - 1];
    if (dx * dx + dy * dy >= d2) out.push(flat[i], flat[i + 1]);
  }
  const lx = flat[flat.length - 2]; const ly = flat[flat.length - 1];
  if (out[out.length - 2] !== lx || out[out.length - 1] !== ly) out.push(lx, ly);
  return out;
}

/** Ramer-Douglas-Peucker: drops points that lie within eps of the line between their neighbours. */
export function straighten(flat, eps = RDP_EPS) {
  const n = Array.isArray(flat) ? flat.length / 2 : 0;
  if (n < 3) return Array.isArray(flat) ? flat.slice() : [];
  const keep = new Uint8Array(n);
  keep[0] = 1; keep[n - 1] = 1;
  const stack = [[0, n - 1]];
  while (stack.length) {
    const [a, b] = stack.pop();
    const ax = flat[a * 2]; const ay = flat[a * 2 + 1];
    const dx = flat[b * 2] - ax; const dy = flat[b * 2 + 1] - ay;
    const len = Math.hypot(dx, dy);
    let worst = -1; let at = -1;
    for (let i = a + 1; i < b; i++) {
      const px = flat[i * 2] - ax; const py = flat[i * 2 + 1] - ay;
      // closed loop (ends meet): measure from the end point instead of a zero-length line
      const d = len ? Math.abs(px * dy - py * dx) / len : Math.hypot(px, py);
      if (d > worst) { worst = d; at = i; }
    }
    if (worst > eps) { keep[at] = 1; stack.push([a, at], [at, b]); }
  }
  const out = [];
  for (let i = 0; i < n; i++) if (keep[i]) out.push(flat[i * 2], flat[i * 2 + 1]);
  return out;
}

export const encodePoints = (flat) => flat.map(quant).join(',');

export function decodePoints(p) {
  if (typeof p !== 'string' || !p) return [];
  return p.split(',').map((n) => Number(n) || 0);
}

export const strokesBytes = (strokes) => JSON.stringify(strokes || []).length;
export const pointCount = (strokes) => (strokes || []).reduce((n, s) => n + Math.floor(decodePoints(s.p).length / 2), 0);

/** Firebase can hand back an array as an object with numeric keys; missing means empty. */
export function asArray(v) {
  if (v == null) return [];
  if (Array.isArray(v)) return v;
  if (typeof v === 'object') return Object.keys(v).filter((k) => /^\d+$/.test(k)).sort((a, b) => a - b).map((k) => v[k]);
  return null;
}

const POINTS_RE = /^\d{1,4}(,\d{1,4})*$/;

/** Returns a clean stroke array, or null when the drawing is invalid or too big. */
export function sanitizeDrawing(raw) {
  const list = asArray(raw);
  if (!list || list.length > MAX_STROKES) return null;
  const out = [];
  for (const s of list) {
    if (!s || typeof s !== 'object') return null;
    const { c, w, p } = s;
    if (!Number.isInteger(c) || c < 0 || c >= COLOR_COUNT) return null;
    if (!Number.isInteger(w) || w < 0 || w >= WIDTH_COUNT) return null;
    if (typeof p !== 'string' || p.length > MAX_POINTS * 10 || !POINTS_RE.test(p)) return null;
    const nums = p.split(',');
    if (nums.length % 2 || nums.length / 2 > MAX_POINTS) return null;
    if (nums.some((n) => Number(n) > SPACE)) return null;
    out.push({ c, w, p });
  }
  if (strokesBytes(out) > MAX_DRAW_BYTES) return null;
  return out;
}

/** Collapses whitespace and trims. Returns null when empty or longer than MAX_TEXT. */
export function cleanText(s) {
  if (typeof s !== 'string') return null;
  const t = s.replace(/\s+/g, ' ').trim();
  if (!t || t.length > MAX_TEXT) return null;
  return t;
}
