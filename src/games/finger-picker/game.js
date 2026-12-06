// Reference game: shows the full game contract with the smallest amount of code.
import { shuffle } from '../../core/dom.js';
import './style.css';

const COLORS = ['#ff4fa3', '#ffd23f', '#7fd1ff', '#b8f06a', '#ff8a3d', '#c4b1ff', '#4fe0b5', '#ffffff', '#ffb3c7', '#e8e04a'];

export function mount(root, ctx) {
  const { h, ui, sound, haptic, options } = ctx;
  const touches = new Map(); // pointerId -> { x, y, el, color }
  let settleTimer = null;
  let phase = 'wait'; // wait | settling | done
  const isTouch = matchMedia('(pointer: coarse)').matches;

  const hint = h('div.fp-hint', h('div.marker', isTouch ? 'Everyone, put a finger down' : 'Click to place fingers'), h('p', options.pick === 'teams' ? 'Splits into two teams' : options.pick === 'order' ? 'Picks a playing order' : 'Picks one person'));
  const pad = h('div.fp-pad', { 'aria-label': 'Touch area' }, hint);
  const again = ui.button('Again', () => reset(), { color: 'sun', size: 'xl', block: true });
  again.hidden = true;
  const pickNow = isTouch ? null : ui.button('Pick now', () => decide(), { color: 'white', block: true });

  root.append(ctx.topbar('Finger Picker'), h('div.stage', pad, again, pickNow));

  function place(id, x, y) {
    const color = COLORS[touches.size % COLORS.length];
    const el = h('div.fp-dot.stk--slap', { style: { '--c': color, left: `${x}px`, top: `${y}px` } });
    pad.append(el);
    touches.set(id, { x, y, el, color });
    sound.play('sticker', { volume: 0.5, vary: true });
    haptic('tap');
    hint.hidden = true;
  }

  function arm() {
    clearTimeout(settleTimer);
    pad.classList.remove('fp-spin');
    if (phase === 'done') return;
    if (touches.size >= 2) {
      phase = 'settling';
      settleTimer = setTimeout(() => { pad.classList.add('fp-spin'); sound.play('tick'); settleTimer = setTimeout(decide, 1100); }, 1200);
    } else phase = 'wait';
  }

  function decide() {
    if (touches.size < 2) { ui.toast('Need at least 2 fingers'); return; }
    phase = 'done';
    clearTimeout(settleTimer);
    pad.classList.remove('fp-spin');
    const list = shuffle([...touches.values()]);
    if (options.pick === 'teams') {
      list.forEach((t, i) => { t.el.classList.add(i % 2 ? 'fp-team-b' : 'fp-team-a'); t.el.textContent = i % 2 ? 'B' : 'A'; });
      sound.play('pop'); haptic('success');
    } else if (options.pick === 'order') {
      list.forEach((t, i) => { setTimeout(() => { t.el.textContent = String(i + 1); t.el.classList.add('fp-num'); sound.play('pop', { rate: 1 + i * 0.06 }); haptic('tap'); }, i * 260); });
    } else {
      const [win, ...rest] = list;
      rest.forEach((t) => t.el.classList.add('stk--peel'));
      win.el.classList.add('fp-win');
      ctx.celebrate({ count: 90 });
    }
    again.hidden = false;
  }

  function reset() {
    for (const t of touches.values()) t.el.remove();
    touches.clear();
    phase = 'wait';
    hint.hidden = false;
    again.hidden = true;
  }

  const rect = () => pad.getBoundingClientRect();
  pad.addEventListener('pointerdown', (e) => {
    if (phase === 'done') return;
    e.preventDefault();
    const r = rect();
    if (!isTouch) {
      // mouse: click toggles a virtual finger
      const hit = [...touches.entries()].find(([, t]) => Math.hypot(t.x - (e.clientX - r.left), t.y - (e.clientY - r.top)) < 40);
      if (hit) { hit[1].el.remove(); touches.delete(hit[0]); } else place(`m${Date.now()}`, e.clientX - r.left, e.clientY - r.top);
      arm();
      return;
    }
    pad.setPointerCapture?.(e.pointerId);
    place(e.pointerId, e.clientX - r.left, e.clientY - r.top);
    arm();
  });
  pad.addEventListener('pointermove', (e) => {
    const t = touches.get(e.pointerId);
    if (!t || phase === 'done') return;
    const r = rect();
    t.x = e.clientX - r.left; t.y = e.clientY - r.top;
    t.el.style.left = `${t.x}px`; t.el.style.top = `${t.y}px`;
  });
  const lift = (e) => {
    if (!isTouch || phase === 'done') return;
    const t = touches.get(e.pointerId);
    if (!t) return;
    t.el.remove(); touches.delete(e.pointerId);
    if (!touches.size) hint.hidden = false;
    arm();
  };
  pad.addEventListener('pointerup', lift);
  pad.addEventListener('pointercancel', lift);

  return () => clearTimeout(settleTimer);
}
