// Mind Reader: the paper dial (SVG). Shared by the one-phone game and the own-phone mode.
import { svg } from '../../core/dom.js';
import { ZONES } from './logic.js';

const CX = 150; const CY = 152; const R = 138;
const pt = (val, r) => { const a = Math.PI * (1 - val / 100); return [CX + r * Math.cos(a), CY - r * Math.sin(a)]; };
const f = (n) => n.toFixed(1);
const sv = (inner) => svg(`<svg xmlns="http://www.w3.org/2000/svg">${inner}</svg>`).firstElementChild;
function wedge(center, half, r) {
  const [x1, y1] = pt(center - half, r); const [x2, y2] = pt(center + half, r);
  return `M${CX} ${CY} L${f(x1)} ${f(y1)} A${r} ${r} 0 0 1 ${f(x2)} ${f(y2)} Z`;
}

export function makeDial() {
  let ticks = '';
  for (let v = 0; v <= 100; v += 5) {
    const major = v % 10 === 0;
    const [x1, y1] = pt(v, R - (major ? 17 : 11)); const [x2, y2] = pt(v, R - 4);
    ticks += `<line x1="${f(x1)}" y1="${f(y1)}" x2="${f(x2)}" y2="${f(y2)}"/>`;
  }
  const el = svg(`<svg class="mr-svg" viewBox="0 0 300 172" role="slider" tabindex="0" aria-valuemin="0" aria-valuemax="100" aria-valuenow="50" aria-label="Spectrum dial. Drag the needle.">
    <path class="mr-disc" d="M${CX - R} ${CY} A${R} ${R} 0 0 1 ${CX + R} ${CY} Z"/>
    <g class="mr-zone"></g>
    <g class="mr-ticks">${ticks}</g>
    <g class="mr-needles"></g>
    <circle class="mr-pivot" cx="${CX}" cy="${CY}" r="12"/>
  </svg>`);
  const zoneG = el.querySelector('.mr-zone');
  const needlesG = el.querySelector('.mr-needles');
  let value = 50; let enabled = false; let onChange = null; let userNeedle = null;

  const needleEl = (color, ghost = false) => sv(`<g class="mr-needle${ghost ? ' mr-needle--ghost' : ''}"><line x1="${CX}" y1="${CY}" x2="${CX}" y2="${CY - R + 22}"/><circle cx="${CX}" cy="${CY - R + 16}" r="${ghost ? 11 : 14}" style="fill:${color}"/></g>`);
  const rot = (g, v) => g.setAttribute('transform', `rotate(${f((v - 50) * 1.8)} ${CX} ${CY})`);

  function setValue(v, silent) {
    value = Math.max(0, Math.min(100, v));
    if (userNeedle) rot(userNeedle, value);
    el.setAttribute('aria-valuenow', String(Math.round(value)));
    if (!silent) onChange?.(value);
  }
  const toValue = (e) => {
    const r = el.getBoundingClientRect();
    const x = (e.clientX - r.left) * (300 / r.width) - CX;
    const y = CY - (e.clientY - r.top) * (172 / r.height);
    if (y <= 0) return x >= 0 ? 100 : 0;
    return (1 - Math.atan2(y, x) / Math.PI) * 100;
  };
  let dragging = false;
  el.addEventListener('pointerdown', (e) => { if (!enabled) return; e.preventDefault(); dragging = true; el.setPointerCapture?.(e.pointerId); setValue(toValue(e)); });
  el.addEventListener('pointermove', (e) => { if (dragging && enabled) setValue(toValue(e)); });
  const end = () => { dragging = false; };
  el.addEventListener('pointerup', end); el.addEventListener('pointercancel', end);
  el.addEventListener('keydown', (e) => {
    if (!enabled) return;
    if (e.key === 'ArrowLeft') { e.preventDefault(); setValue(value - 2); }
    if (e.key === 'ArrowRight') { e.preventDefault(); setValue(value + 2); }
  });

  return {
    el,
    get value() { return value; },
    get dragging() { return dragging; },
    /** Move the needle without firing onChange (remote updates). */
    set(v) { setValue(v, true); },
    /** Draw the target zone (4 / 3 / 2 bands with their points). */
    showZone(t, pop = false) {
      zoneG.replaceChildren();
      zoneG.classList.toggle('mr-pop', pop);
      const bands = [[ZONES.edge, 'var(--sky)', '2', 13], [ZONES.near, 'var(--lime)', '3', 7.25], [ZONES.bullseye, 'var(--sun)', '4', 0]];
      for (const [half, fill] of bands) zoneG.append(sv(`<path d="${wedge(t, half, R - 2)}" style="fill:${fill}"/>`));
      const mk = (txt, v) => { const [x, y] = pt(v, R - 38); return sv(`<text x="${f(x)}" y="${f(y + 5)}" text-anchor="middle">${txt}</text>`); };
      zoneG.append(mk('4', t), mk('3', t - 7.25), mk('3', t + 7.25), mk('2', t - 13), mk('2', t + 13));
    },
    hideZone() { zoneG.replaceChildren(); },
    /** The draggable needle. */
    useNeedle(color = 'var(--white)', start = 50) {
      needlesG.replaceChildren();
      userNeedle = needleEl(color); needlesG.append(userNeedle); setValue(start, true);
    },
    enable(on, cb) { enabled = on; onChange = cb || null; el.classList.toggle('mr-live', on); },
    /** Reveal-time needles: [{val, color}] */
    setNeedles(list) {
      needlesG.replaceChildren(); userNeedle = null;
      list.forEach((n, i) => { const g = needleEl(n.color, list.length > 1); rot(g, n.val); g.style.animationDelay = `${i * 150}ms`; needlesG.append(g); });
    },
    clearNeedles() { needlesG.replaceChildren(); userNeedle = null; },
  };
}
