// Drawing Telephone: canvas pad, static render and stroke-by-stroke replay. Coordinates live in a 0..1000 square.
import { SPACE, WIDTHS, MIN_DIST, MAX_POINTS, MAX_STROKES, MAX_DRAW_BYTES, quant, straighten, encodePoints, decodePoints, strokesBytes } from './strokes.js';

const FALLBACK = { ink: '#141414', pink: '#ff4fa3', sun: '#ffd23f', sky: '#7fd1ff', lime: '#b8f06a', tang: '#ff8a3d' };
export const COLOR_NAMES = ['ink', 'pink', 'sun', 'sky', 'lime', 'tang'];
let palette = null;
/** Colours come from the app tokens so the drawing matches the stickers. */
export function colors() {
  if (!palette) {
    const cs = getComputedStyle(document.documentElement);
    palette = COLOR_NAMES.map((n) => cs.getPropertyValue(`--${n}`).trim() || FALLBACK[n]);
  }
  return palette;
}

const DPR = () => Math.min(2, window.devicePixelRatio || 1);
const reduced = () => matchMedia('(prefers-reduced-motion: reduce)').matches;

/** Sizes the canvas to side x side CSS px (backing store DPR-aware, capped at 2) and maps 0..1000 onto it. */
export function sizeCanvas(canvas, side) {
  side = Math.max(1, Math.floor(side));
  const px = Math.round(side * DPR());
  canvas.style.width = `${side}px`;
  canvas.style.height = `${side}px`;
  if (canvas.width !== px) canvas.width = px;
  if (canvas.height !== px) canvas.height = px;
  return side;
}

function prep(canvas) {
  const g = canvas.getContext('2d');
  const k = canvas.width / SPACE;
  g.setTransform(k, 0, 0, k, 0, 0);
  g.lineCap = 'round';
  g.lineJoin = 'round';
  return g;
}

/** Draws flat points [x,y,...] as a smooth line (quadratic curves through the midpoints). */
function pathPoints(g, pts, color, width) {
  const n = pts.length / 2;
  if (n < 1) return;
  g.strokeStyle = color; g.fillStyle = color; g.lineWidth = width;
  if (n === 1) { g.beginPath(); g.arc(pts[0], pts[1], width / 2, 0, Math.PI * 2); g.fill(); return; }
  g.beginPath();
  g.moveTo(pts[0], pts[1]);
  if (n === 2) { g.lineTo(pts[2], pts[3]); g.stroke(); return; }
  for (let i = 1; i < n - 1; i++) {
    const x = pts[i * 2]; const y = pts[i * 2 + 1];
    g.quadraticCurveTo(x, y, (x + pts[i * 2 + 2]) / 2, (y + pts[i * 2 + 3]) / 2);
  }
  g.lineTo(pts[(n - 1) * 2], pts[(n - 1) * 2 + 1]);
  g.stroke();
}

/** Renders strokes; `budget` = how many points to draw in total (for replays). */
export function render(canvas, strokes, budget = Infinity) {
  const g = prep(canvas);
  g.clearRect(0, 0, SPACE, SPACE);
  const pal = colors();
  let left = budget;
  for (const s of strokes || []) {
    if (left <= 0) break;
    let pts = s._pts || decodePoints(s.p);
    const n = pts.length / 2;
    if (n > left) pts = pts.slice(0, left * 2);
    left -= n;
    pathPoints(g, pts, pal[s.c] || pal[0], WIDTHS[s.w] || WIDTHS[0]);
  }
}

export const totalPoints = (strokes) => (strokes || []).reduce((a, s) => a + (s._pts || decodePoints(s.p)).length / 2, 0);

/**
 * Replays a drawing stroke by stroke over ~ms. Driven by the caller's frame loop:
 * returns step(now) -> true while running, false when finished.
 */
export function replayer(canvas, strokes, ms = 2000) {
  const list = (strokes || []).map((s) => ({ ...s, _pts: decodePoints(s.p) }));
  const total = totalPoints(list);
  let t0 = null;
  if (reduced() || !total) { render(canvas, list); return () => false; }
  return (now) => {
    if (t0 == null) t0 = now;
    const f = Math.min(1, (now - t0) / ms);
    render(canvas, list, Math.ceil(total * f));
    return f < 1;
  };
}

/**
 * Drawing pad on a canvas. Points are quantized into 0..1000 and simplified while you draw.
 * opts: { onStart(), onChange(strokes), onFull() }
 */
export function createPad(canvas, opts = {}) {
  const strokes = []; // [{c, w, p, _pts}]
  let color = 0;
  let width = 0;
  let active = null; // { id, pts: [] }
  let enabled = true;
  let bytes = 2;
  const pal = colors();

  const toSpace = (e) => {
    const r = canvas.getBoundingClientRect();
    return [quant(((e.clientX - r.left) / r.width) * SPACE), quant(((e.clientY - r.top) / r.height) * SPACE)];
  };
  const clean = () => strokes.map(({ c, w, p }) => ({ c, w, p }));
  const changed = () => { bytes = strokesBytes(clean()); opts.onChange?.(strokes); };
  const redraw = () => render(canvas, strokes);

  // incremental: draw only the newest curve piece
  function drawTail(pts) {
    const g = prep(canvas);
    const n = pts.length / 2;
    g.strokeStyle = pal[color]; g.fillStyle = pal[color]; g.lineWidth = WIDTHS[width];
    if (n === 1) { g.beginPath(); g.arc(pts[0], pts[1], WIDTHS[width] / 2, 0, Math.PI * 2); g.fill(); return; }
    const P = (i) => [pts[i * 2], pts[i * 2 + 1]];
    const mid = (a, b) => [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2];
    g.beginPath();
    if (n === 2) { const a = P(0); const m = mid(P(0), P(1)); g.moveTo(a[0], a[1]); g.lineTo(m[0], m[1]); }
    else {
      const s = mid(P(n - 3), P(n - 2)); const c = P(n - 2); const e = mid(P(n - 2), P(n - 1));
      g.moveTo(s[0], s[1]); g.quadraticCurveTo(c[0], c[1], e[0], e[1]);
    }
    g.stroke();
  }

  function finish() {
    if (!active) return;
    const pts = active.pts;
    active = null;
    if (pts.length >= 2) {
      const flat = straighten(pts);
      strokes.push({ c: color, w: width, p: encodePoints(flat), _pts: flat });
      changed();
    }
    redraw();
  }

  const down = (e) => {
    if (!enabled || active) return;
    if (e.button != null && e.button > 0) return;
    e.preventDefault();
    if (strokes.length >= MAX_STROKES || bytes > MAX_DRAW_BYTES - 2500) { opts.onFull?.(); return; }
    try { canvas.setPointerCapture(e.pointerId); } catch { /* ignore */ }
    const [x, y] = toSpace(e);
    active = { id: e.pointerId, pts: [x, y], bytes: 20 };
    drawTail(active.pts);
    opts.onStart?.();
  };
  const move = (e) => {
    if (!active || e.pointerId !== active.id) return;
    e.preventDefault();
    const evs = e.getCoalescedEvents?.() || [e];
    for (const ev of evs.length ? evs : [e]) {
      const [x, y] = toSpace(ev);
      const pts = active.pts;
      const dx = x - pts[pts.length - 2]; const dy = y - pts[pts.length - 1];
      if (dx * dx + dy * dy < MIN_DIST * MIN_DIST) continue;
      pts.push(x, y);
      active.bytes += 8;
      drawTail(pts);
      if (pts.length / 2 >= MAX_POINTS || bytes + active.bytes > MAX_DRAW_BYTES - 500) { finish(); opts.onFull?.(); return; }
    }
  };
  const up = (e) => { if (active && e.pointerId === active.id) finish(); };

  canvas.addEventListener('pointerdown', down);
  canvas.addEventListener('pointermove', move);
  canvas.addEventListener('pointerup', up);
  canvas.addEventListener('pointercancel', up);
  canvas.addEventListener('lostpointercapture', up);

  return {
    get strokes() { return clean(); },
    get count() { return strokes.length; },
    setColor(i) { color = i; },
    setWidth(i) { width = i; },
    undo() { finish(); strokes.pop(); changed(); redraw(); },
    clear() { active = null; strokes.length = 0; changed(); redraw(); },
    /** Called after the canvas is resized. */
    redraw,
    set enabled(v) { enabled = !!v; if (!v) finish(); },
    destroy() {
      active = null;
      canvas.removeEventListener('pointerdown', down);
      canvas.removeEventListener('pointermove', move);
      canvas.removeEventListener('pointerup', up);
      canvas.removeEventListener('pointercancel', up);
      canvas.removeEventListener('lostpointercapture', up);
    },
  };
}
