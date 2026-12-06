// Dots & Boxes: one phone, tap a line. Bots optional. Rules live in logic.js.
import { icon, svg } from '../../core/dom.js';
import { initials, isDark } from '../../core/players.js';
import {
  SIZES, newGame, applyMove, undoMove, isOver, lineBoxes, lineInfo, lineCount, winners, botMove,
} from './logic.js';
import { mountOnline } from './online.js';
import './style.css';

const S = 100;            // viewBox units per box
const PAD = 26;           // paper margin around the dots (also the outward reach of border hit areas)
const BOT_COLORS = ['#4fe0b5', '#c4b1ff', '#ff8a3d', '#9fe7ff', '#e8e04a'];
const BOT_NAMES = { easy: 'Tofu (bot)', smart: 'Zappy (bot)' };

const hex = (c, fb = '#ffffff') => (/^#[0-9a-f]{3,8}$/i.test(c || '') ? c : fb);
const UNDO_ICON = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M9 5.5L4.5 10 9 14.5"/><path d="M4.5 10H14a5.5 5.5 0 010 11h-3"/></svg>';

export function mount(root, ctx) {
  if (ctx.mode === 'online') return mountOnline(root, ctx);
  const { h, ui, sound, haptic, options } = ctx;
  const n = SIZES.includes(Number(options.size)) ? Number(options.size) : 5;

  // ---- seats: the people picked, plus one bot if asked for (one person alone always gets one)
  let level = ['easy', 'smart'].includes(options.bot) ? options.bot : 'none';
  if (ctx.players.length === 1 && level === 'none') level = 'easy';
  const seats = ctx.players.map((p) => ({ id: p.id, name: p.name, color: hex(p.color), bot: false }));
  if (level !== 'none' && seats.length < 4) {
    const used = new Set(seats.map((s) => s.color.toLowerCase()));
    const color = BOT_COLORS.find((c) => !used.has(c)) || BOT_COLORS[0];
    seats.push({ id: `bot-${level}`, name: BOT_NAMES[level], color, bot: true });
  }
  const np = seats.length;
  const hasBot = seats.some((s) => s.bot);
  const botLevel = hasBot ? level : 'none';
  const wins = {};

  // ---- run state
  let st = null;
  let gameNo = 0;
  let phase = 'play';       // play | over
  let lock = false;
  let lastLine = -1;
  let bonus = false;        // last move completed a box
  let destroyed = false;
  let press = null;         // { pid, id, over }
  const timers = new Set();
  let ro = null;

  const later = (fn, ms) => { const t = setTimeout(() => { timers.delete(t); fn(); }, ms); timers.add(t); return t; };
  const clearTimers = () => { for (const t of timers) clearTimeout(t); timers.clear(); };

  // ---- shell
  let body = h('div.stage');
  const undoBtn = h('button.stk.press.round.c-white', {
    type: 'button', 'aria-label': 'Undo last move', disabled: true,
    onclick: () => { sound.play('tap', { volume: 0.6 }); haptic('tap'); undo(); },
  }, svg(UNDO_ICON));
  root.append(ctx.topbar('Dots & Boxes', { sub: `${n} x ${n} boxes`, right: undoBtn }), body);
  const setBody = (el) => { body.replaceWith(el); body = el; };

  // ---- per-game DOM refs
  let strip, status, wrap, board, lineGs, hitEls, geoms, boxLayer, halo, preview, previewInk, previewCol;
  const stickers = new Map();

  function buildStage() {
    ro?.disconnect();
    stickers.clear();
    strip = h('div.db-strip', { class: np > 2 ? 'db-strip--grid' : '' });
    status = h('div.db-status.marker', { 'aria-live': 'polite' });
    wrap = h('div.db-boardwrap');
    buildBoard();
    wrap.append(board);
    setBody(h('div.stage.db-stage', strip, status, wrap));
    const fit = () => {
      const w = wrap.clientWidth, hh = wrap.clientHeight;
      const side = Math.max(0, Math.floor(Math.min(w, hh)) - 4);
      board.style.width = `${side}px`;
      board.style.height = `${side}px`;
    };
    ro = new ResizeObserver(fit);
    ro.observe(wrap);
    fit();
  }

  function buildBoard() {
    const W = n * S + 2 * PAD;
    const X = (c) => PAD + c * S;
    const Y = (r) => PAD + r * S;
    const total = lineCount(n);
    geoms = [];
    let guides = '', lines = '', hits = '', dots = '';
    for (let id = 0; id < total; id++) {
      const { kind, r, c } = lineInfo(n, id);
      let x1, y1, x2, y2, pts;
      if (kind === 'h') {
        x1 = X(c); x2 = X(c + 1); y1 = y2 = Y(r);
        const xm = (x1 + x2) / 2, up = r === 0 ? PAD : S / 2, down = r === n ? PAD : S / 2;
        pts = `${x1},${y1} ${xm},${y1 - up} ${x2},${y1} ${xm},${y1 + down}`;
      } else {
        y1 = Y(r); y2 = Y(r + 1); x1 = x2 = X(c);
        const ym = (y1 + y2) / 2, lf = c === 0 ? PAD : S / 2, rt = c === n ? PAD : S / 2;
        pts = `${x1},${y1} ${x1 - lf},${ym} ${x1},${y2} ${x1 + rt},${ym}`;
      }
      geoms.push({ x1, y1, x2, y2 });
      const ln = (cls) => `<line class="${cls}" x1="${x1}" y1="${y1}" x2="${x2}" y2="${y2}"/>`;
      guides += ln('db-guide');
      lines += `<g class="db-line">${ln('db-ink')}${ln('db-col')}</g>`;
      hits += `<polygon class="db-hit" data-id="${id}" points="${pts}" role="button" aria-label="${kind === 'h' ? 'Horizontal' : 'Vertical'} line, row ${r + 1}, column ${c + 1}"/>`;
    }
    for (let r = 0; r <= n; r++) for (let c = 0; c <= n; c++) dots += `<circle class="db-dot" cx="${X(c)}" cy="${Y(r)}" r="7.5"/>`;
    board = svg(`<svg class="db-svg" viewBox="0 0 ${W} ${W}" role="group" aria-label="Dots and boxes board">
      <g class="db-boxes"></g>
      <g>${guides}</g>
      <line class="db-halo" x1="0" y1="0" x2="0" y2="0"/>
      <g>${lines}</g>
      <g class="db-preview"><line class="db-pink" x1="0" y1="0" x2="0" y2="0"/><line class="db-pcol" x1="0" y1="0" x2="0" y2="0"/></g>
      <g>${dots}</g>
      <g>${hits}</g>
    </svg>`);
    boxLayer = board.querySelector('.db-boxes');
    halo = board.querySelector('.db-halo');
    preview = board.querySelector('.db-preview');
    previewInk = preview.querySelector('.db-pink');
    previewCol = preview.querySelector('.db-pcol');
    lineGs = [...board.querySelectorAll('.db-line')];
    hitEls = [...board.querySelectorAll('.db-hit')];
    for (const g of lineGs) g.addEventListener('animationend', () => g.classList.remove('is-new'));

    board.addEventListener('pointerdown', onDown);
    board.addEventListener('pointermove', onMove);
    board.addEventListener('pointerup', onUp);
    board.addEventListener('pointercancel', cancelPress);
    board.addEventListener('lostpointercapture', cancelPress);
    board.addEventListener('contextmenu', (e) => e.preventDefault());
  }

  // ---- drawing helpers
  const seatOf = (i) => seats[i];

  function paintLine(id, player, animate) {
    const g = lineGs[id];
    g.style.setProperty('--pc', seatOf(player).color);
    g.classList.add('is-on');
    if (animate) { g.classList.remove('is-new'); void g.getBoundingClientRect(); g.classList.add('is-new'); }
    hitEls[id].classList.add('is-taken');
  }

  function renderLines() {
    for (let id = 0; id < lineCount(n); id++) {
      const o = st.lines[id];
      if (o >= 0) paintLine(id, o, false);
      else { lineGs[id].classList.remove('is-on', 'is-new'); hitEls[id].classList.remove('is-taken'); }
    }
  }

  function stickerEl(b, seat) {
    const r = Math.floor(b / n), c = b % n;
    const cx = PAD + c * S + S / 2, cy = PAD + r * S + S / 2;
    const tilt = ((b * 37) % 9) - 4;
    const half = S / 2 - 16;
    const col = seat.color;
    const txt = isDark(col) ? '#ffffff' : '#141414';
    const el = svg(`<svg><g transform="translate(${cx} ${cy}) rotate(${tilt})"><g class="db-slap">
      <rect x="${-half}" y="${-half + 4}" width="${half * 2}" height="${half * 2}" rx="14" fill="rgba(60,35,10,0.35)"/>
      <rect x="${-half}" y="${-half}" width="${half * 2}" height="${half * 2}" rx="14" fill="${col}" stroke="#ffffff" stroke-width="6"/>
      <rect x="${-half + 5}" y="${-half + 5}" width="${half * 2 - 10}" height="${half * 2 - 10}" rx="9" fill="none" stroke="rgba(20,20,20,0.3)" stroke-width="1.6"/>
      <text class="db-st-text" x="0" y="2" fill="${txt}">${initials(seat.name)}</text>
    </g></g></svg>`).firstElementChild;
    return el;
  }

  function addSticker(b, player, animate) {
    if (stickers.has(b)) return;
    const el = stickerEl(b, seatOf(player));
    if (!animate) el.querySelector('.db-slap').classList.remove('db-slap');
    boxLayer.append(el);
    stickers.set(b, el);
  }

  function renderBoxes() {
    for (let b = 0; b < n * n; b++) {
      const o = st.boxes[b];
      if (o >= 0 && !stickers.has(b)) addSticker(b, o, false);
      else if (o < 0 && stickers.has(b)) { stickers.get(b).remove(); stickers.delete(b); }
      else if (o >= 0 && stickers.has(b)) { stickers.get(b).remove(); stickers.delete(b); addSticker(b, o, false); }
    }
  }

  function renderHalo() {
    if (lastLine < 0) { halo.classList.remove('is-on'); return; }
    const g = geoms[lastLine];
    for (const [k, v] of [['x1', g.x1], ['y1', g.y1], ['x2', g.x2], ['y2', g.y2]]) halo.setAttribute(k, v);
    halo.classList.remove('is-on');
    void halo.getBoundingClientRect();
    halo.classList.add('is-on');
  }

  function renderStrip() {
    strip.replaceChildren(seats.map((p, i) => h('div.stk.db-pl', { class: i === st.turn && phase === 'play' ? 'c-sun is-turn' : 'c-paper', style: { '--r': '0deg' } },
      ui.playerChip(p, 32),
      h('div.db-pl__txt',
        h('div.db-pl__name.marker', p.name),
        h('div.db-pl__score.print', { 'aria-label': `${st.scores[i]} boxes` }, String(st.scores[i]))))));
  }

  function renderStatus() {
    if (phase === 'over') { status.textContent = 'All boxes taken'; return; }
    const p = seatOf(st.turn);
    if (p.bot) status.textContent = `${p.name} is thinking…`;
    else if (bonus) status.textContent = `${p.name} goes again!`;
    else if (!st.history.length) status.textContent = `${p.name} starts`;
    else status.textContent = `${p.name}’s turn`;
  }

  const canUndo = () => phase === 'play' && !!st && (hasBot ? st.history.some((r) => !seatOf(r.player).bot) : st.history.length > 0);
  const updateUndo = () => { undoBtn.disabled = !canUndo(); };

  function renderAll() {
    renderLines();
    renderBoxes();
    renderHalo();
    renderStrip();
    renderStatus();
    updateUndo();
  }

  // ---- play
  function startGame() {
    clearTimers();
    press = null;
    st = newGame(n, np, gameNo % np);
    lastLine = -1;
    bonus = false;
    phase = 'play';
    buildStage();
    renderAll();
    kick();
  }

  /** After any state change: schedule the bot, the results, or hand the board to a human. */
  function kick() {
    if (destroyed) return;
    if (isOver(st)) {
      lock = true;
      later(showResults, 1000);
      return;
    }
    if (seatOf(st.turn).bot) {
      lock = true;
      later(botStep, bonus ? 650 : 850);
    } else lock = false;
  }

  function botStep() {
    if (destroyed || phase !== 'play' || isOver(st)) return;
    const id = botMove(st, botLevel, Math.random);
    if (id >= 0) playMove(id);
  }

  function playMove(id) {
    const rec = applyMove(st, id);
    if (!rec) return;
    lastLine = id;
    bonus = rec.boxes.length > 0;
    paintLine(id, rec.player, true);
    sound.play('marker', { volume: 0.7, vary: true });
    if (rec.boxes.length) {
      rec.boxes.forEach((b) => addSticker(b, rec.player, true));
      later(() => { sound.play('sticker', { volume: 0.9, vary: true }); haptic('success'); }, 140);
    }
    renderHalo();
    renderStrip();
    renderStatus();
    updateUndo();
    kick();
  }

  function undo() {
    if (!canUndo()) return;
    clearTimers();
    if (hasBot) {
      while (st.history.length) {
        const rec = undoMove(st);
        if (!seatOf(rec.player).bot) break;
      }
    } else undoMove(st);
    bonus = false;
    lastLine = st.history.length ? st.history[st.history.length - 1].line : -1;
    renderAll();
    kick();
  }

  // ---- touch: highlight on down, commit on up over the same line, drag away to cancel
  const hitAt = (e) => {
    const el = document.elementFromPoint(e.clientX, e.clientY);
    if (!el || !el.classList || !el.classList.contains('db-hit')) return -1;
    return Number(el.dataset.id);
  };

  function showPreview(id) {
    const g = geoms[id];
    for (const el of [previewInk, previewCol]) for (const [k, v] of [['x1', g.x1], ['y1', g.y1], ['x2', g.x2], ['y2', g.y2]]) el.setAttribute(k, v);
    preview.style.setProperty('--pc', seatOf(st.turn).color);
    preview.classList.add('is-on');
  }
  const hidePreview = () => preview?.classList.remove('is-on');

  function onDown(e) {
    if (lock || phase !== 'play' || press) return;
    const el = e.target;
    if (!el?.classList?.contains('db-hit') || el.classList.contains('is-taken')) return;
    e.preventDefault();
    const id = Number(el.dataset.id);
    press = { pid: e.pointerId, id };
    try { board.setPointerCapture(e.pointerId); } catch { /* not capturable: fine */ }
    showPreview(id);
    haptic('tap');
    sound.play('tap', { volume: 0.35 });
  }

  function onMove(e) {
    if (!press || e.pointerId !== press.pid) return;
    if (hitAt(e) === press.id) showPreview(press.id); else hidePreview();
  }

  function onUp(e) {
    if (!press || e.pointerId !== press.pid) return;
    const { id } = press;
    const same = hitAt(e) === id;
    press = null;
    hidePreview();
    try { board.releasePointerCapture(e.pointerId); } catch { /* ignore */ }
    if (same && !lock && phase === 'play') playMove(id);
  }

  function cancelPress() {
    if (!press) return;
    press = null;
    hidePreview();
  }

  // ---- results
  function showResults() {
    if (destroyed || phase === 'over') return;
    phase = 'over';
    lock = true;
    updateUndo();
    const ws = winners(st);
    const sole = ws.length === 1 ? ws[0] : -1;
    if (sole >= 0) wins[seatOf(sole).id] = (wins[seatOf(sole).id] || 0) + 1;
    const humanWon = ws.length < np && ws.every((i) => !seatOf(i).bot);
    const botWon = ws.length < np && ws.every((i) => seatOf(i).bot);
    const headline = sole >= 0
      ? `${seatOf(sole).name} wins!`
      : ws.length === np ? 'Draw!' : `${ws.map((i) => seatOf(i).name).join(' & ')} tie!`;
    const sub = sole >= 0 ? `${st.scores[sole]} of ${n * n} boxes` : `${st.scores[ws[0]]} boxes each`;
    const order = seats.map((_, i) => i).sort((a, b) => st.scores[b] - st.scores[a] || a - b);
    const rows = order.map((i, rank) => {
      const p = seatOf(i);
      return h('div.stk.db-row', { class: ws.includes(i) ? 'c-sun' : 'c-paper', style: { '--r': '0deg' } },
        h('span.db-row__rank.print', String(rank + 1)),
        ui.playerChip(p, 32),
        h('span.db-row__name.marker', p.name),
        h('span.pill', `${st.scores[i]} boxes`),
        h('span.db-row__wins', { 'aria-label': `${wins[p.id] || 0} games won` }, icon('crown'), String(wins[p.id] || 0)));
    });
    const tally = seats.map((p) => `${p.name} ${wins[p.id] || 0}`).join('  ·  ');
    setBody(h('div.scroll.db-resultscroll',
      h('div.stk.db-head.stk--slap', { class: humanWon ? 'c-sun' : botWon ? 'c-pink' : 'c-sky', style: { '--r': '-1deg' } },
        h('div.print.db-headline', headline), h('p', sub)),
      h('span.label.on-kraft', 'Games won tonight'),
      h('div.db-rows', rows),
      h('p.db-tally.on-kraft', tally),
      ui.button('Play again', () => { gameNo++; startGame(); }, { color: 'sun', size: 'xl', block: true, sfx: 'deal' }),
      ui.button('Done', () => ctx.exit(), { color: 'white', block: true })));
    if (humanWon) { haptic('success'); later(() => ctx.celebrate({ count: 90 }), 200); }
    else if (botWon) { sound.play('wrong', { volume: 0.6 }); haptic('fail'); }
    else sound.play('pop', { volume: 0.6 });
  }

  startGame();

  return () => {
    destroyed = true;
    clearTimers();
    ro?.disconnect();
    press = null;
  };
}
