// Spin the Bottle: a real 3D glass bottle (three.js, lazy) on the kraft board, name stickers on a ring,
// flick or tap Spin, exponential friction, the neck picks a player. Optional Truth or Dare afterwards.
import { isDark } from '../../core/players.js';
import { createBottle3D } from './bottle3d.js';
import {
  TAU, KY, wrapPi, pickIndex, stepSpin, crossings, flickVelocity, launchSpeed, buttonSpeed, ringLayout,
  FRICTION, STOP_OMEGA, MIN_FLICK,
} from './spin.js';
import './style.css';

const SVG_BOTTLE = `<svg viewBox="0 0 60 220" xmlns="http://www.w3.org/2000/svg" aria-hidden="true" focusable="false">
<ellipse cx="34" cy="122" rx="24" ry="92" fill="rgba(58,32,8,.28)"/>
<rect x="23" y="4" width="14" height="9" rx="2" fill="#ff4fa3" stroke="#141414" stroke-width="2"/>
<path d="M25 13H35V70C35 84 52 92 52 112V196C52 207 46 213 38 213H22C14 213 8 207 8 196V112C8 92 25 84 25 70Z" fill="#35b862" stroke="#0d4f27" stroke-width="3"/>
<rect x="8" y="124" width="44" height="50" fill="#fffdf8" stroke="#141414" stroke-width="2"/>
<rect x="8" y="138" width="44" height="18" fill="#ff4fa3"/>
<path d="M17 120V190" stroke="#fff" stroke-width="3" stroke-linecap="round" opacity=".45"/>
</svg>`;

export function mount(root, ctx) {
  const { h, ui, sound, haptic, options } = ctx;
  const players = ctx.players.length >= 2
    ? ctx.players
    : [1, 2].map((i) => ({ id: `p${i}`, name: `Player ${i}`, color: i === 1 ? '#ff4fa3' : '#ffd23f' }));
  const n = players.length;
  const tod = options?.then === 'tod';
  const counts = players.map(() => 0);

  let disposed = false;
  let phase = 'idle'; // idle | spin | result
  let angle = Math.random() * TAU;
  let omega = 0, lastT = 0, raf = 0, lastTick = 0;
  let L = null, size = null, gl = null, spinSnd = null, winIdx = -1, drag = null;
  let prompts = null;
  const used = new Set();
  const timers = new Set();
  const later = (fn, ms) => { const id = setTimeout(() => { timers.delete(id); fn(); }, ms); timers.add(id); return id; };

  if (tod) import('../truth-or-dare/data.js').then((m) => { prompts = m.PROMPTS; }).catch(() => {});

  // ---------- DOM ----------
  const ringEl = h('div.sb-ring');
  const svgEl = h('div.sb-svg', { html: SVG_BOTTLE });
  const glHost = h('div.sb-gl');
  const slots = players.map((p, i) => {
    const face = n <= 5
      ? h('div.stk.sb-pill', { class: isDark(p.color) ? 'sb-pill--dark' : '', style: { '--c': p.color, '--r': '0deg' } }, h('span.marker', p.name))
      : ui.playerChip(p, 46);
    const badge = h('span.sb-badge', { style: { display: 'none' } }, '0');
    const el = h('div.sb-slot.stk--slap', { style: { '--r': `${(i % 2 ? 1 : -1) * (1 + (i % 3))}deg`, animationDelay: `${i * 40}ms` } }, face, badge);
    return { el, face, badge };
  });
  const arena = h('div.sb-arena', { role: 'group', 'aria-label': 'Bottle. Swipe it to flick.' }, ringEl, glHost, svgEl, ...slots.map((s) => s.el));
  const card = h('div.sb-card.paper', { hidden: true });
  const field = h('div.sb-field', arena, card);
  const strip = h('div.sb-strip', { 'aria-live': 'polite' });
  const btn = ui.button('Spin', () => { if (phase !== 'spin') startSpin(buttonSpeed(Math.random(), Math.random())); }, { color: 'sun', size: 'xl', block: true });
  root.append(ctx.topbar('Spin the Bottle'), h('div.stage.sb-stage', field, strip, btn));

  const setBtn = (label, disabled) => { btn.querySelector('span').textContent = label; btn.disabled = disabled; };

  function setStrip(kind, p) {
    if (kind === 'win') {
      strip.replaceChildren(h('div.sb-winrow.stk--slap', ui.playerChip(p, 40), h('span.tape.marker.sb-name', p.name)));
    } else {
      const text = { hint: 'Swipe the bottle to flick it, or tap Spin', spin: 'Round and round...', weak: 'Flick it faster, or tap Spin' }[kind];
      strip.replaceChildren(h('p.sb-hint', text));
    }
  }
  setStrip('hint');

  // ---------- drawing ----------
  function draw() {
    if (gl) gl.setAngle(angle);
    else svgEl.style.transform = `scale(1, ${KY}) rotate(${angle}rad)`;
  }
  const requestFrame = () => { if (!raf && !disposed) raf = requestAnimationFrame(frame); };

  function layout() {
    const W = arena.clientWidth, H = arena.clientHeight;
    if (!W || !H || disposed) return;
    size = { W, H };
    L = ringLayout(W, H, n);
    const cx = W / 2, cy = H / 2;
    slots.forEach((s, i) => {
      const p = L.slots[i];
      s.el.style.width = `${L.boxW}px`;
      s.el.style.height = `${L.boxH}px`;
      s.el.style.left = `${cx + p.x - L.boxW / 2}px`;
      s.el.style.top = `${cy + p.y - L.boxH / 2}px`;
      if (!L.pill) s.face.style.setProperty('--size', `${L.boxW}px`);
    });
    Object.assign(ringEl.style, { width: `${L.rx * 2}px`, height: `${L.ry * 2}px`, left: `${cx - L.rx}px`, top: `${cy - L.ry}px` });
    const bh = L.ppu * 1.5 * (220 / 202), bw = (bh * 60) / 220;
    Object.assign(svgEl.style, { width: `${bw}px`, height: `${bh}px`, left: `${cx - bw / 2}px`, top: `${cy - bh / 2}px` });
    gl?.resize(W, H, L.ppu);
    draw();
  }
  const ro = new ResizeObserver(layout);
  ro.observe(arena);

  // WebGL is optional: the SVG bottle works until (or instead of) it
  createBottle3D(glHost, {
    onLost: () => { gl?.dispose(); gl = null; svgEl.style.display = ''; draw(); },
  }).then((view) => {
    if (disposed) { view.dispose(); return; }
    gl = view;
    svgEl.style.display = 'none';
    if (size && L) gl.resize(size.W, size.H, L.ppu);
    draw();
  }).catch(() => { /* keep the SVG bottle */ });

  // ---------- spinning ----------
  const rateFor = (w) => 0.55 + 0.75 * Math.min(1, Math.abs(w) / 30);

  function startSpin(w) {
    clearResult();
    phase = 'spin';
    omega = w;
    lastT = performance.now();
    setBtn('Spinning', true);
    setStrip('spin');
    spinSnd?.stop();
    spinSnd = sound.play('spin', { loop: true, volume: 0.55, rate: rateFor(w) });
    haptic('tap');
    requestFrame();
  }

  function frame(now) {
    raf = 0;
    if (disposed) return;
    if (phase === 'spin') {
      const dt = Math.max(0, (now - lastT) / 1000);
      lastT = now;
      const old = angle;
      const s = stepSpin(omega, dt, FRICTION);
      angle += s.dAngle;
      omega = s.omega;
      if (Math.abs(omega) < 14 && crossings(old, angle, n) > 0 && now - lastTick > 70) {
        lastTick = now;
        sound.play('tick', { volume: 0.4, rate: 0.9 + Math.min(0.4, Math.abs(omega) / 20) });
        haptic('tick');
      }
      const pr = spinSnd?._src?.playbackRate;
      if (pr) pr.value = rateFor(omega);
      if (Math.abs(omega) < STOP_OMEGA) finish();
    }
    draw();
    if (phase === 'spin') requestFrame();
  }

  function finish() {
    omega = 0;
    phase = 'result';
    spinSnd?.stop();
    spinSnd = null;
    winIdx = pickIndex(angle, n);
    counts[winIdx]++;
    const b = slots[winIdx].badge;
    b.textContent = String(counts[winIdx]);
    b.style.display = '';
    slots.forEach((s, i) => s.el.classList.toggle('sb-win', i === winIdx));
    field.classList.add('sb-has-win');
    sound.play('pop', { volume: 0.8 });
    later(() => sound.play('sticker', { volume: 0.6 }), 120);
    haptic('success');
    setStrip('win', players[winIdx]);
    setBtn('Spin again', false);
    if (tod) later(showCard, 1900); // let everyone see where it landed before the card covers the bottle
  }

  function clearResult() {
    timers.forEach(clearTimeout);
    timers.clear();
    winIdx = -1;
    slots.forEach((s) => s.el.classList.remove('sb-win'));
    field.classList.remove('sb-has-win');
    card.hidden = true;
    card.replaceChildren();
    if (phase !== 'spin') setStrip('hint');
  }

  // ---------- Truth or Dare ----------
  function slapCard() {
    card.classList.remove('stk--slap');
    void card.offsetWidth;
    card.classList.add('stk--slap');
    sound.play('sticker', { volume: 0.6 });
  }

  function showCard() {
    if (disposed || phase !== 'result' || winIdx < 0) return;
    const p = players[winIdx];
    card.replaceChildren(
      ui.playerChip(p, 56),
      h('div.marker.sb-card__name', p.name),
      h('p.sb-card__q', 'Truth or Dare?'),
      h('div.sb-btnrow',
        ui.button('Truth', () => reveal('truth'), { color: 'sky', size: 'xl' }),
        ui.button('Dare', () => reveal('dare'), { color: 'pink', size: 'xl' })),
    );
    card.hidden = false;
    slapCard();
  }

  function pickPrompt(kind) {
    if (!prompts) return null;
    const pool = prompts.filter((x) => x.kind === kind && x.level === 1 && !x.phone);
    let fresh = pool.filter((x) => !used.has(x.id));
    if (!fresh.length) { pool.forEach((x) => used.delete(x.id)); fresh = pool; }
    const item = fresh[Math.floor(Math.random() * fresh.length)];
    if (item) used.add(item.id);
    return item;
  }

  function reveal(kind) {
    const item = pickPrompt(kind);
    if (!item) { ui.toast('Prompts are still loading'); return; }
    const p = players[winIdx >= 0 ? winIdx : 0];
    card.replaceChildren(
      h('div.sb-card__row', ui.playerChip(p, 40), h('div.marker.sb-card__name.sb-card__name--sm', p.name)),
      h('span.stk.sb-kind', { class: kind === 'truth' ? 'c-sky' : 'c-pink' }, kind === 'truth' ? 'Truth' : 'Dare'),
      h('p.sb-prompt', item.text),
      ui.button('Another', () => reveal(kind), { color: 'white', size: 'sm' }),
    );
    slapCard();
    haptic('select');
  }

  // ---------- flick ----------
  function pointerPos(e) {
    const r = arena.getBoundingClientRect();
    const dx = e.clientX - (r.left + r.width / 2);
    const dy = (e.clientY - (r.top + r.height / 2)) / KY; // undo the board tilt
    return { a: Math.atan2(dx, -dy), d: Math.hypot(dx, dy) };
  }
  const onDown = (e) => {
    if (phase === 'spin' || drag || e.target.closest?.('.sb-card')) return;
    e.preventDefault();
    arena.setPointerCapture?.(e.pointerId);
    const { a, d } = pointerPos(e);
    drag = { id: e.pointerId, p: d >= 14 ? a : null, acc: 0, moved: 0, samples: [] };
  };
  const onMove = (e) => {
    if (!drag || e.pointerId !== drag.id) return;
    const { a, d } = pointerPos(e);
    if (d < 14) return; // too close to the pivot: angle is noise
    if (drag.p == null) { drag.p = a; return; }
    const dd = wrapPi(a - drag.p);
    drag.p = a;
    drag.acc += dd;
    drag.moved += Math.abs(dd);
    angle += dd;
    drag.samples.push({ t: e.timeStamp, a: drag.acc });
    while (drag.samples.length > 2 && e.timeStamp - drag.samples[0].t > 250) drag.samples.shift();
    if (drag.moved > 0.08 && phase === 'result') { phase = 'idle'; clearResult(); setBtn('Spin', false); }
    requestFrame();
  };
  const onUp = (e) => {
    if (!drag || e.pointerId !== drag.id) return;
    const d0 = drag;
    drag = null;
    if (e.type === 'pointercancel') return;
    const w = flickVelocity(d0.samples, e.timeStamp);
    if (Math.abs(w) >= MIN_FLICK) startSpin(launchSpeed(w, Math.random()));
    else if (d0.moved > 0.3) setStrip('weak');
  };
  arena.addEventListener('pointerdown', onDown);
  arena.addEventListener('pointermove', onMove);
  arena.addEventListener('pointerup', onUp);
  arena.addEventListener('pointercancel', onUp);

  return () => {
    disposed = true;
    cancelAnimationFrame(raf);
    timers.forEach(clearTimeout);
    timers.clear();
    ro.disconnect();
    arena.removeEventListener('pointerdown', onDown);
    arena.removeEventListener('pointermove', onMove);
    arena.removeEventListener('pointerup', onUp);
    arena.removeEventListener('pointercancel', onUp);
    spinSnd?.stop();
    spinSnd = null;
    gl?.dispose();
    gl = null;
  };
}
