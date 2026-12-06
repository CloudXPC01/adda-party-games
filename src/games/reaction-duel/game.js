// Reaction Duel: 2-4 people, one phone, one pad each. Fastest tap (by event timestamp) wins the round.
import './style.css';

const PLAYERS = [
  { name: 'Sky', color: 'var(--sky)' },
  { name: 'Orange', color: 'var(--tang)' },
  { name: 'Lilac', color: 'var(--lilac)' },
  { name: 'White', color: 'var(--white)' },
];
const WORDS = [
  { w: 'GREEN', c: '#1fae4b' },
  { w: 'RED', c: '#e5263a' },
  { w: 'BLUE', c: '#2f5bff' },
];
const TYPES = ['classic', 'stroop', 'beep'];
const rnd = (a, b) => a + Math.random() * (b - a);
const rint = (a, b) => Math.floor(rnd(a, b + 1));

export function mount(root, ctx) {
  const { h, ui, sound, haptic, options } = ctx;
  const n = Math.max(2, Math.min(4, Number(options.players) || 2));
  const best = Number(options.best) || 5;
  const need = Math.ceil(best / 2);

  const wins = Array(n).fill(0);
  const out = new Set();
  const timers = new Set();
  let phase = 'idle';     // ready | wait | go | result | over
  let round = 0, prevType = '', type = 'classic';
  let goAt = 0, taps = [], collect = null, bestMs = null, destroyed = false;

  const sched = (fn, ms) => { const t = setTimeout(() => { timers.delete(t); if (!destroyed) fn(); }, ms); timers.add(t); return t; };
  const clearTimers = () => { for (const t of timers) clearTimeout(t); timers.clear(); collect = null; };

  // ---- layout ----
  const board = h('div.rd-board', { class: n === 2 ? 'rd-board--two' : 'rd-board--q' });
  const pads = [];
  const cell = (i) => {
    if (n === 2) return { row: i === 0 ? 2 : 1, col: 1, flip: i === 1 };
    if (n === 3) return i === 2 ? { row: 1, col: '1 / span 2', flip: true } : { row: 2, col: i + 1, flip: false };
    return { row: i < 2 ? 2 : 1, col: (i % 2) + 1, flip: i >= 2 };
  };
  for (let i = 0; i < n; i++) {
    const c = cell(i);
    const el = {};
    el.name = h('div.rd-name.marker', PLAYERS[i].name);
    el.pips = h('div.rd-pips');
    el.msg = h('div.rd-msg');
    el.word = h('div.rd-word', { hidden: true });
    el.dots = h('div.rd-dots', { hidden: true });
    el.sub = h('div.rd-sub');
    el.in = h('div.rd-in', el.name, el.pips, el.word, el.dots, el.msg, el.sub);
    el.root = h('div.stk.press.rd-pad', {
      class: c.flip ? 'rd-pad--flip' : '',
      role: 'button',
      'aria-label': `${PLAYERS[i].name} pad`,
      style: { '--c': PLAYERS[i].color, gridRow: String(c.row), gridColumn: String(c.col) },
      onpointerdown: (e) => { e.preventDefault(); onTap(i, e.timeStamp); },
    }, el.in);
    pads.push(el);
    board.append(el.root);
  }
  const center = h('div.stk.rd-center.c-ink', '');
  board.append(center);
  root.append(ctx.topbar('Reaction Duel', { sub: `Best of ${best}` }), h('div.stage', board));

  function renderPips() {
    pads.forEach((p, i) => {
      p.pips.replaceChildren(...Array.from({ length: need }, (_, k) => h('span.rd-pip', { class: k < wins[i] ? 'rd-pip--on' : '' })));
    });
  }
  function setAll(msg, sub = '') { for (const p of pads) { p.msg.textContent = msg; p.sub.textContent = sub; } }
  function setCenter(text, cls) {
    center.textContent = text;
    center.className = `stk rd-center ${cls}`;
    if (cls.includes('rd-center--go')) { center.classList.remove('rd-center--go'); void center.offsetWidth; center.classList.add('rd-center--go'); }
  }
  function showWord(w) {
    for (const p of pads) {
      p.word.hidden = !w;
      if (w) { p.word.textContent = w.w; p.word.style.color = w.c; }
    }
  }
  function setDots(count, total) {
    for (const p of pads) {
      p.dots.hidden = total == null;
      if (total != null) p.dots.replaceChildren(...Array.from({ length: total }, (_, k) => h('span.rd-dot', { class: k < count ? 'rd-dot--on' : '' })));
    }
  }
  function resetPads() {
    for (const p of pads) { p.root.classList.remove('rd-bad', 'rd-win'); }
    showWord(null); setDots(0, null);
  }

  // ---- round flow ----
  function startRound() {
    if (destroyed) return;
    clearTimers(); taps = []; out.clear(); resetPads();
    round++;
    do { type = TYPES[rint(0, TYPES.length - 1)]; } while (type === prevType && round > 1);
    prevType = type;
    phase = 'ready';
    renderPips();
    const info = {
      classic: ['Quick draw', 'Tap when the middle says GO'],
      stroop: ['Colour trap', 'Tap only when GREEN is written in green'],
      beep: ['Count the beeps', 'Tap on the last beep'],
    }[type];
    setAll(info[0], info[1]);
    setCenter(`R${round}`, 'c-ink');
    sound.play('tick', { volume: 0.5 });
    sched(beginWait, round === 1 ? 2400 : 1700);
  }

  function beginWait() {
    phase = 'wait';
    setAll('Wait…', '');
    setCenter('…', 'c-ink');
    if (type === 'classic') sched(goNow, rnd(1500, 5000));
    else if (type === 'stroop') runStroop();
    else runBeeps();
  }

  function runStroop() {
    setAll('', 'Not yet…');
    const decoys = rint(2, 4);
    let k = 0, prev = '';
    const next = () => {
      if (phase !== 'wait') return;
      if (k++ >= decoys) {
        const t = WORDS[0];
        showWord({ w: t.w, c: t.c });
        goNow();
        return;
      }
      let w;
      do { w = { w: WORDS[rint(0, 2)].w, c: WORDS[rint(0, 2)].c }; }
      while ((w.w === 'GREEN' && w.c === WORDS[0].c) || `${w.w}${w.c}` === prev);
      prev = `${w.w}${w.c}`;
      showWord(w);
      sound.play('tick', { volume: 0.35 });
      sched(next, rnd(750, 1050));
    };
    sched(next, rnd(700, 1100));
  }

  function runBeeps() {
    const total = rint(3, 5);
    let k = 0;
    setDots(0, total);
    setAll('', `Beep ${total} is the one`);
    const next = () => {
      if (phase !== 'wait') return;
      k++;
      setDots(k, total);
      if (k >= total) { goNow(); return; }
      sound.play('tick', { volume: 0.7 });
      sched(next, 650);
    };
    sched(next, rnd(800, 1200));
  }

  function goNow() {
    if (phase !== 'wait') return;
    phase = 'go';
    taps = [];
    goAt = performance.now();
    setCenter('GO', 'c-lime rd-center--go');
    for (const p of pads) { if (!out.has(pads.indexOf(p))) { p.msg.textContent = 'TAP!'; p.sub.textContent = ''; } }
    sound.play('pop', { volume: 0.9 });
    haptic('tick');
    sched(() => { if (phase === 'go') endRound(null, null); }, 4000);
  }

  function onTap(i, ts) {
    if (out.has(i)) return;
    if (phase === 'wait') {
      out.add(i);
      const p = pads[i];
      p.root.classList.remove('rd-bad'); void p.root.offsetWidth; p.root.classList.add('rd-bad');
      p.msg.textContent = 'Too early!'; p.sub.textContent = ''; p.word.hidden = true;
      sound.play('wrong'); haptic('fail');
      const left = [...Array(n).keys()].filter((k) => !out.has(k));
      if (left.length === 1) endRound(left[0], null, true);
      return;
    }
    if (phase === 'go') {
      if (taps.some((t) => t.i === i)) return;
      taps.push({ i, ts });
      if (!collect) collect = sched(resolveGo, 70);
    }
  }

  function resolveGo() {
    collect = null;
    taps.sort((a, b) => a.ts - b.ts);
    const w = taps[0];
    endRound(w.i, Math.max(1, Math.round(w.ts - goAt)), false);
  }

  function endRound(winner, ms, byDefault) {
    if (phase === 'result' || phase === 'over') return;
    clearTimers();
    phase = 'result';
    if (winner == null) {
      setAll('Too slow!', 'Nobody tapped');
      setCenter('–', 'c-ink');
      sound.play('wrong', { volume: 0.5 });
      sched(startRound, 1800);
      return;
    }
    wins[winner]++;
    renderPips();
    pads.forEach((p, i) => {
      if (i === winner) {
        p.msg.textContent = '+1';
        p.sub.textContent = byDefault ? 'Others jumped the gun' : `${ms} ms`;
        p.root.classList.remove('rd-win'); void p.root.offsetWidth; p.root.classList.add('rd-win');
      } else if (!out.has(i)) { p.msg.textContent = 'Too slow'; p.sub.textContent = ''; }
    });
    if (!byDefault && ms != null && (bestMs == null || ms < bestMs)) bestMs = ms;
    setCenter(byDefault ? '+1' : `${ms}`, 'c-lime');
    sound.play('correct', { volume: 0.8 }); haptic('success');
    if (wins[winner] >= need) sched(() => showOver(winner), 1500);
    else sched(startRound, 2300);
  }

  function showOver(winner) {
    phase = 'over';
    const over = h('div.rd-over', h('div.stk.paper.rd-card', { style: { '--c': 'var(--paper)' } },
      h('span.label', 'Match over'),
      h('div.marker', `${PLAYERS[winner].name} wins!`),
      h('div', { style: { display: 'flex', gap: '8px', flexWrap: 'wrap', justifyContent: 'center' } },
        ...PLAYERS.slice(0, n).map((p, i) => h('span.pill', `${p.name} ${wins[i]}`))),
      bestMs != null ? h('p', `Fastest tap: ${bestMs} ms`) : null,
      h('div.btn-row',
        ui.button('Play again', () => { over.remove(); restart(); }, { color: 'sun' }),
        ui.button('Done', () => ctx.exit(), { color: 'white' }))));
    board.append(over);
    ctx.celebrate({ count: 110 });
  }

  function restart() { wins.fill(0); round = 0; prevType = ''; bestMs = null; startRound(); }

  setAll('', '');
  renderPips();
  startRound();

  return () => { destroyed = true; clearTimers(); };
}
