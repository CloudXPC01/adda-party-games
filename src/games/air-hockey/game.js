// Air Hockey: one phone flat on the table, one thumb each. Canvas 2D, fixed-step physics.
import { svg } from '../../core/dom.js';
import './style.css';

const W = 100;                 // world width; world height follows the container aspect
const PUCK_R = 4.6;
const MALLET_R = 8.6;
const GOAL_W = 38;
const MAX_PUCK = 330;
const MAX_MALLET = 1700;
const DT = 1 / 240;
const WALL_E = 0.88;
const MALLET_E = 0.92;
const PINK = '#ff4fa3', SKY = '#7fd1ff', INK = '#141414', SUN = '#ffd23f';
const clamp = (v, a, b) => Math.max(a, Math.min(b, v));

export function mount(root, ctx) {
  const { h, ui, sound, haptic, options } = ctx;
  const target = Number(options.target) || 7;

  const canvas = h('canvas.ah-canvas');
  const g = canvas.getContext('2d');
  const scoreTop = h('div.stk.ah-score.ah-score--top', '0');
  const scoreBot = h('div.stk.ah-score.ah-score--bot', '0');
  const hintTop = h('div.ah-hint.ah-hint--top.marker', 'Drag your mallet');
  const hintBot = h('div.ah-hint.ah-hint--bot.marker', 'Drag your mallet');
  const flashTop = h('span.stk.print.ah-flash__top', { hidden: true });
  const flashBot = h('span.stk.print.ah-flash__bot', { hidden: true });
  const flash = h('div.ah-flash', flashTop, flashBot);
  const wrap = h('div.ah-wrap', canvas, scoreTop, scoreBot, hintTop, hintBot, flash);

  const pauseBtn = h('button.stk.press.round.c-white.ah-pause', {
    type: 'button', 'aria-label': 'Pause',
    onclick: () => { sound.play('tap', { volume: 0.6 }); haptic('tap'); pause(); },
  }, svg('<svg viewBox="0 0 24 24" fill="currentColor" aria-hidden="true"><rect x="6" y="5" width="4" height="14" rx="1.4"/><rect x="14" y="5" width="4" height="14" rx="1.4"/></svg>'));

  root.append(ctx.topbar('Air Hockey', { sub: `First to ${target}`, right: pauseBtn }), h('div.stage', wrap));

  // ---- state ----
  let unit = 3, Hh = 150, dpr = 1;
  const puck = { x: 50, y: 75, vx: 0, vy: 0 };
  const mallets = [0, 1].map((i) => ({ i, x: 50, y: 0, tx: 50, ty: 0, vx: 0, vy: 0, pid: null, touched: false }));
  const scores = [0, 0];
  let phase = 'play';       // play | goal | over
  let paused = false;
  let raf = 0, last = 0, acc = 0;
  const timers = new Set();
  let lastWall = 0, lastHit = 0;
  const events = { hit: 0, wall: 0 };
  let closePause = null;
  let destroyed = false;

  const later = (fn, ms) => { const t = setTimeout(() => { timers.delete(t); fn(); }, ms); timers.add(t); return t; };

  function limits(i) {
    return i === 0
      ? { x0: MALLET_R, x1: W - MALLET_R, y0: MALLET_R, y1: Hh / 2 - MALLET_R }
      : { x0: MALLET_R, x1: W - MALLET_R, y0: Hh / 2 + MALLET_R, y1: Hh - MALLET_R };
  }
  function setTarget(m, x, y) {
    const l = limits(m.i);
    m.tx = clamp(x, l.x0, l.x1); m.ty = clamp(y, l.y0, l.y1);
  }
  function home(m) { m.x = 50; m.y = m.i === 0 ? Hh * 0.14 : Hh * 0.86; m.tx = m.x; m.ty = m.y; m.vx = m.vy = 0; }

  function serve(conceder) {
    puck.x = 50; puck.y = conceder === 0 ? Hh * 0.34 : Hh * 0.66; puck.vx = puck.vy = 0;
    for (const m of mallets) if (m.pid === null) home(m);
    phase = 'play';
  }

  function resize() {
    const w = wrap.clientWidth, hh = wrap.clientHeight;
    if (!w || !hh) return;
    const oldH = Hh;
    unit = w / W; Hh = hh / unit;
    dpr = Math.min(2, window.devicePixelRatio || 1);
    canvas.width = Math.round(w * dpr); canvas.height = Math.round(hh * dpr);
    if (oldH !== Hh && mallets[0].y) {
      const k = Hh / oldH;
      for (const m of mallets) { m.y *= k; setTarget(m, m.tx, m.ty * k); m.x = clamp(m.x, MALLET_R, W - MALLET_R); }
      puck.y *= k;
    }
  }

  // ---- physics ----
  function step(dt) {
    for (const m of mallets) {
      const k = 1 - Math.exp(-dt * 42);
      let dx = (m.tx - m.x) * k, dy = (m.ty - m.y) * k;
      const d = Math.hypot(dx, dy), maxD = MAX_MALLET * dt;
      if (d > maxD) { dx *= maxD / d; dy *= maxD / d; }
      m.vx = dx / dt; m.vy = dy / dt; m.x += dx; m.y += dy;
    }
    if (phase !== 'play') return;
    puck.x += puck.vx * dt; puck.y += puck.vy * dt;
    const f = Math.exp(-0.22 * dt);
    puck.vx *= f; puck.vy *= f;

    // side walls
    if (puck.x < PUCK_R) { puck.x = PUCK_R; if (puck.vx < 0) { events.wall = Math.max(events.wall, -puck.vx); puck.vx = -puck.vx * WALL_E; } }
    else if (puck.x > W - PUCK_R) { puck.x = W - PUCK_R; if (puck.vx > 0) { events.wall = Math.max(events.wall, puck.vx); puck.vx = -puck.vx * WALL_E; } }
    // end walls with goal mouths
    const inMouth = Math.abs(puck.x - W / 2) < GOAL_W / 2 - 1;
    if (puck.y < PUCK_R) {
      if (inMouth) { if (puck.y < 0.5) { goal(1); return; } }
      else { puck.y = PUCK_R; if (puck.vy < 0) { events.wall = Math.max(events.wall, -puck.vy); puck.vy = -puck.vy * WALL_E; } }
    } else if (puck.y > Hh - PUCK_R) {
      if (inMouth) { if (puck.y > Hh - 0.5) { goal(0); return; } }
      else { puck.y = Hh - PUCK_R; if (puck.vy > 0) { events.wall = Math.max(events.wall, puck.vy); puck.vy = -puck.vy * WALL_E; } }
    }

    for (const m of mallets) {
      let dx = puck.x - m.x, dy = puck.y - m.y;
      let dist = Math.hypot(dx, dy);
      const minD = PUCK_R + MALLET_R;
      if (dist < minD) {
        if (dist < 1e-4) { dx = 0; dy = m.i === 0 ? 1 : -1; dist = 1; }
        const nx = dx / dist, ny = dy / dist;
        puck.x = m.x + nx * minD; puck.y = m.y + ny * minD;
        const vn = (puck.vx - m.vx) * nx + (puck.vy - m.vy) * ny;
        if (vn < 0) {
          puck.vx -= (1 + MALLET_E) * vn * nx; puck.vy -= (1 + MALLET_E) * vn * ny;
          events.hit = Math.max(events.hit, -vn);
        }
      }
    }
    const sp = Math.hypot(puck.vx, puck.vy);
    if (sp > MAX_PUCK) { puck.vx *= MAX_PUCK / sp; puck.vy *= MAX_PUCK / sp; }
  }

  function goal(scorer) {
    if (phase !== 'play') return;
    scores[scorer]++;
    const bump = scorer === 0 ? scoreTop : scoreBot;
    bump.textContent = String(scores[scorer]);
    bump.classList.remove('stk--slap'); void bump.offsetWidth; bump.classList.add('stk--slap');
    puck.vx = puck.vy = 0;
    if (scores[scorer] >= target) { phase = 'over'; sound.play('correct'); haptic('success'); later(showOver, 500); return; }
    phase = 'goal';
    sound.play('correct', { volume: 0.9 }); haptic('heavy');
    const conceder = scorer === 0 ? 1 : 0;
    for (const el of [flashTop, flashBot]) {
      el.textContent = 'GOAL!'; el.style.background = scorer === 0 ? 'var(--pink)' : 'var(--sky)'; el.hidden = false;
      el.classList.remove('stk--slap'); void el.offsetWidth; el.classList.add('stk--slap');
    }
    later(() => { flashTop.hidden = true; flashBot.hidden = true; serve(conceder); }, 1000);
  }

  function showOver() {
    if (destroyed) return;
    const w = scores[0] >= target ? 0 : 1;
    const name = w === 0 ? 'Pink' : 'Sky';
    const mk = (cls) => h(`div.ah-over__title${cls}`,
      h('div.stk.print', { style: { background: w === 0 ? 'var(--pink)' : 'var(--sky)', '--r': '-2deg' } }, `${name} wins!`),
      h('span.pill', `${scores[0]} - ${scores[1]}`));
    const over = h('div.ah-over', mk('.ah-over__title--top'),
      h('div.ah-over__btns',
        ui.button('Play again', () => { over.remove(); reset(); }, { color: 'sun', size: 'xl', block: true }),
        ui.button('Done', () => ctx.exit(), { color: 'white', block: true })),
      mk(''));
    wrap.append(over);
    ctx.celebrate({ count: 110 });
  }

  function reset() {
    scores[0] = scores[1] = 0; scoreTop.textContent = '0'; scoreBot.textContent = '0';
    for (const m of mallets) if (m.pid === null) home(m);
    serve(Math.random() < 0.5 ? 0 : 1);
  }

  function pause() {
    if (paused || phase === 'over') return;
    paused = true;
    closePause = ui.sheet('Paused', (close) => h('div', { style: { display: 'flex', flexDirection: 'column', gap: '16px' } },
      h('p', `${scores[0]} - ${scores[1]}. The puck is frozen.`),
      ui.button('Resume', close, { color: 'sun', block: true })), { onClose: () => { paused = false; last = performance.now(); closePause = null; } });
  }

  // ---- input ----
  const world = (e) => { const r = canvas.getBoundingClientRect(); return { x: (e.clientX - r.left) / unit, y: (e.clientY - r.top) / unit }; };
  function onDown(e) {
    if (paused || phase === 'over') return;
    e.preventDefault();
    const p = world(e);
    const m = mallets[p.y < Hh / 2 ? 0 : 1];
    if (m.pid !== null) return;
    m.pid = e.pointerId; m.touched = true;
    try { canvas.setPointerCapture(e.pointerId); } catch { /* ignore */ }
    setTarget(m, p.x, p.y);
    (m.i === 0 ? hintTop : hintBot).hidden = true; // each side's hint goes once that player grabs their mallet
  }
  function onMove(e) {
    const m = mallets.find((x) => x.pid === e.pointerId);
    if (!m) return;
    e.preventDefault();
    const evs = e.getCoalescedEvents ? e.getCoalescedEvents() : [];
    const p = world(evs.length ? evs[evs.length - 1] : e);
    setTarget(m, p.x, p.y);
  }
  function onUp(e) {
    const m = mallets.find((x) => x.pid === e.pointerId);
    if (m) { m.pid = null; m.tx = m.x; m.ty = m.y; }
  }
  canvas.addEventListener('pointerdown', onDown);
  canvas.addEventListener('pointermove', onMove);
  canvas.addEventListener('pointerup', onUp);
  canvas.addEventListener('pointercancel', onUp);

  // ---- drawing ----
  function disc(x, y, r, fill) { g.beginPath(); g.arc(x, y, r, 0, Math.PI * 2); g.fillStyle = fill; g.fill(); }
  function drawMallet(m, color) {
    disc(m.x + 0.9, m.y + 1.5, MALLET_R + 1.2, 'rgba(60,35,10,.32)');
    disc(m.x, m.y, MALLET_R + 1.2, '#fff');
    disc(m.x, m.y, MALLET_R - 0.4, color);
    g.lineWidth = 1; g.strokeStyle = 'rgba(20,20,20,.35)';
    g.beginPath(); g.arc(m.x, m.y, MALLET_R * 0.62, 0, Math.PI * 2); g.stroke();
    disc(m.x, m.y, MALLET_R * 0.34, 'rgba(255,255,255,.55)');
  }
  function draw() {
    g.setTransform(dpr * unit, 0, 0, dpr * unit, 0, 0);
    g.clearRect(0, 0, W, Hh);
    g.fillStyle = '#d9b88d'; g.fillRect(0, 0, W, Hh);
    // printed rink
    g.lineJoin = 'round'; g.lineCap = 'round';
    g.strokeStyle = 'rgba(255,253,248,.92)'; g.lineWidth = 0.9;
    g.beginPath(); g.roundRect(2.4, 2.4, W - 4.8, Hh - 4.8, 9); g.stroke();
    g.beginPath(); g.moveTo(2.4, Hh / 2); g.lineTo(W - 2.4, Hh / 2); g.stroke();
    g.beginPath(); g.arc(W / 2, Hh / 2, 13, 0, Math.PI * 2); g.stroke();
    disc(W / 2, Hh / 2, 1.6, 'rgba(255,253,248,.92)');
    g.beginPath(); g.arc(W / 2, 0, GOAL_W / 2 + 6, 0, Math.PI); g.stroke();
    g.beginPath(); g.arc(W / 2, Hh, GOAL_W / 2 + 6, Math.PI, Math.PI * 2); g.stroke();
    // goal slots
    g.fillStyle = '#3a250f';
    g.beginPath(); g.roundRect(W / 2 - GOAL_W / 2, -4, GOAL_W, 8.5, [0, 0, 5, 5]); g.fill();
    g.beginPath(); g.roundRect(W / 2 - GOAL_W / 2, Hh - 4.5, GOAL_W, 8.5, [5, 5, 0, 0]); g.fill();
    g.fillStyle = PINK; g.fillRect(W / 2 - GOAL_W / 2, 0, GOAL_W, 1.3);
    g.fillStyle = SKY; g.fillRect(W / 2 - GOAL_W / 2, Hh - 1.3, GOAL_W, 1.3);
    // mallets and puck
    drawMallet(mallets[0], PINK);
    drawMallet(mallets[1], SKY);
    if (phase === 'play') {
      disc(puck.x + 0.7, puck.y + 1.2, PUCK_R + 1.1, 'rgba(60,35,10,.35)');
      disc(puck.x, puck.y, PUCK_R + 1.1, '#fff');
      disc(puck.x, puck.y, PUCK_R, INK);
      disc(puck.x, puck.y, PUCK_R * 0.4, SUN);
    }
  }

  function frame(now) {
    raf = requestAnimationFrame(frame);
    let dt = (now - last) / 1000; last = now;
    if (dt > 0.05) dt = 0.05;
    if (!paused && phase !== 'over') {
      acc += dt;
      let n = 0;
      while (acc >= DT && n++ < 14) { step(DT); acc -= DT; }
      if (n >= 14) acc = 0;
      if (events.hit) {
        if (now - lastHit > 45) { sound.play('puck', { volume: clamp(0.3 + events.hit / 260, 0.3, 1), vary: true }); haptic('tap'); lastHit = now; }
        events.hit = 0;
      }
      if (events.wall) {
        if (events.wall > 25 && now - lastWall > 90) { sound.play('wall', { volume: clamp(0.2 + events.wall / 400, 0.2, 0.7), vary: true }); lastWall = now; }
        events.wall = 0;
      }
    } else acc = 0;
    draw();
  }

  const ro = new ResizeObserver(resize);
  ro.observe(wrap);
  resize();
  for (const m of mallets) home(m);
  serve(Math.random() < 0.5 ? 0 : 1);
  last = performance.now();
  raf = requestAnimationFrame(frame);

  return () => {
    destroyed = true;
    cancelAnimationFrame(raf);
    ro.disconnect();
    for (const t of timers) clearTimeout(t);
    timers.clear();
    canvas.removeEventListener('pointerdown', onDown);
    canvas.removeEventListener('pointermove', onMove);
    canvas.removeEventListener('pointerup', onUp);
    canvas.removeEventListener('pointercancel', onUp);
    paused = false;
    try { closePause?.(); } catch { /* ignore */ }
  };
}
