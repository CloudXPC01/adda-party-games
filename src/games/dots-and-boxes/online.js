// Dots & Boxes, own phones. The host's phone runs engine.js; every phone renders the public view.
// You can only draw on your own turn. No undo online.
import { icon, svg } from '../../core/dom.js';
import { initials, isDark } from '../../core/players.js';
import { lineInfo, lineCount } from './logic.js';
import { engine } from './engine.js';
import './style.css';

const S = 100;   // viewBox units per box
const PAD = 26;  // paper margin around the dots (also the reach of border hit areas)

export function mountOnline(root, ctx) {
  const { h, ui, sound, haptic } = ctx;
  const meId = ctx.me;

  let alive = true;
  let pub = null;
  let cur = null;            // { key, el, patch, destroy }
  let gameNo = 0;
  let stopHost = null;
  let resultsReady = false;
  let resultsFor = -1;
  let resultsTimer = null;
  let announcedFor = -1;
  const wins = {};
  const offs = [];
  const timeouts = new Set();
  const later = (fn, ms) => { const t = setTimeout(() => { timeouts.delete(t); if (alive) fn(); }, ms); timeouts.add(t); return t; };

  let body = h('div.stage.db-stage');
  const bar = ctx.topbar('Dots & Boxes', { sub: 'Online' });
  root.append(bar, body);

  // ---------- plumbing ----------
  const startHost = () => {
    stopHost = ctx.runHost(engine, { options: { ...ctx.options, hostId: meId, game: gameNo, first: gameNo } });
  };
  if (ctx.isHost) startHost();
  const seatsOf = () => (pub && pub.seats) || [];
  const myIdx = () => seatsOf().findIndex((s) => s.id === meId);
  const myTurn = () => !!pub && pub.phase === 'play' && myIdx() >= 0 && pub.turn === myIdx();

  // Host: when a seated player leaves or comes back, tell the engine (an away seat is played by the bot).
  let roster = null;
  const sentAway = new Set();
  function syncAway() {
    if (!ctx.isHost || !pub || pub.phase !== 'play' || !roster) return;
    for (const s of seatsOf()) {
      if (s.bot || s.id === meId) continue;
      const gone = !roster.get(s.id);
      const key = `${pub.game || 0}:${s.id}:${gone}`;
      if (!!s.away !== gone && !sentAway.has(key)) { sentAway.add(key); ctx.room.send('away', { id: s.id, away: gone }); }
    }
  }
  if (ctx.isHost) {
    offs.push(ctx.room.onPlayers((list) => {
      roster = new Map((list || []).map((p) => [p.id, p.online !== false]));
      sentAway.clear();
      syncAway();
    }));
  }
  offs.push(ctx.room.onState((p) => { pub = p || null; update(); syncAway(); }));


  function playAgain() {
    if (!ctx.isHost) return;
    stopHost?.();
    gameNo = (pub?.game ?? gameNo) + 1;
    startHost();
  }

  function update() {
    if (!alive) return;
    let key = 'wait';
    if (pub) {
      const g = pub.game || 0;
      if (pub.phase !== 'done') { resultsReady = false; resultsFor = -1; clearTimeout(resultsTimer); }
      else if (resultsFor !== g) {
        resultsFor = g;
        resultsReady = false;
        clearTimeout(resultsTimer);
        resultsTimer = later(() => { resultsReady = true; update(); }, 1100);
      }
      key = pub.phase === 'done' && resultsReady ? `r${g}` : `g${g}:${pub.n}`;
    }
    if (!cur || cur.key !== key) {
      cur?.destroy?.();
      cur = key === 'wait' ? buildWait() : key[0] === 'r' ? buildResults() : buildBoard(key);
      body.replaceWith(cur.el);
      body = cur.el;
      cur.enter?.();
    }
    cur.patch?.();
  }

  function buildWait() {
    const el = h('div.stage.db-stage',
      h('div.stk.c-pink.db-banner.stk--slap', { style: { '--r': '-2deg' } }, h('span.print', 'Drawing the board…')));
    return { key: 'wait', el };
  }

  // ---------- the board ----------
  function buildBoard(key) {
    const n = pub.n;
    const W = n * S + 2 * PAD;
    const X = (c) => PAD + c * S;
    const Y = (r) => PAD + r * S;
    const total = lineCount(n);
    const geoms = [];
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
    const board = svg(`<svg class="db-svg" viewBox="0 0 ${W} ${W}" role="group" aria-label="Dots and boxes board">
      <g class="db-boxes"></g>
      <g>${guides}</g>
      <line class="db-halo" x1="0" y1="0" x2="0" y2="0"/>
      <g>${lines}</g>
      <g class="db-preview"><line class="db-pink" x1="0" y1="0" x2="0" y2="0"/><line class="db-pcol" x1="0" y1="0" x2="0" y2="0"/></g>
      <g>${dots}</g>
      <g>${hits}</g>
    </svg>`);
    const boxLayer = board.querySelector('.db-boxes');
    const halo = board.querySelector('.db-halo');
    const preview = board.querySelector('.db-preview');
    const previewInk = preview.querySelector('.db-pink');
    const previewCol = preview.querySelector('.db-pcol');
    const lineGs = [...board.querySelectorAll('.db-line')];
    const hitEls = [...board.querySelectorAll('.db-hit')];
    for (const g of lineGs) g.addEventListener('animationend', () => g.classList.remove('is-new'));

    const strip = h('div.db-strip', { class: seatsOf().length > 2 ? 'db-strip--grid' : '' });
    const banner = h('div.stk.db-banner', { 'aria-live': 'polite', style: { '--r': '0deg' } });
    const wrap = h('div.db-boardwrap', board);
    const el = h('div.stage.db-stage', strip, banner, wrap);

    const fit = () => {
      const w = wrap.clientWidth, hh = wrap.clientHeight;
      const side = Math.max(0, Math.floor(Math.min(w, hh)) - 4);
      board.style.width = `${side}px`;
      board.style.height = `${side}px`;
    };
    const ro = new ResizeObserver(fit);
    ro.observe(wrap);
    fit();

    const painted = new Set();
    const stickers = new Map();
    let seenMoves = null;     // null until the first patch (no sounds or animation for the catch-up draw)
    let wasMine = false;
    let pending = -1;         // pub.moves value when I sent a line; locked until it changes
    let pendingAt = 0;
    let press = null;

    const seatColor = (i) => (seatsOf()[i] || {}).color || '#ffffff';
    const seatName = (i) => (seatsOf()[i] || {}).name || '';

    function stickerEl(b, seat) {
      const r = Math.floor(b / n), c = b % n;
      const cx = PAD + c * S + S / 2, cy = PAD + r * S + S / 2;
      const tilt = ((b * 37) % 9) - 4;
      const half = S / 2 - 16;
      const col = seat.color;
      const txt = isDark(col) ? '#ffffff' : '#141414';
      return svg(`<svg><g transform="translate(${cx} ${cy}) rotate(${tilt})"><g class="db-slap">
      <rect x="${-half}" y="${-half + 4}" width="${half * 2}" height="${half * 2}" rx="14" fill="rgba(60,35,10,0.35)"/>
      <rect x="${-half}" y="${-half}" width="${half * 2}" height="${half * 2}" rx="14" fill="${col}" stroke="#ffffff" stroke-width="6"/>
      <rect x="${-half + 5}" y="${-half + 5}" width="${half * 2 - 10}" height="${half * 2 - 10}" rx="9" fill="none" stroke="rgba(20,20,20,0.3)" stroke-width="1.6"/>
      <text class="db-st-text" x="0" y="2" fill="${txt}">${initials(seat.name)}</text>
    </g></g></svg>`).firstElementChild;
    }

    function paintLine(id, player, animate) {
      const g = lineGs[id];
      g.style.setProperty('--pc', seatColor(player));
      g.classList.add('is-on');
      if (animate) { g.classList.remove('is-new'); void g.getBoundingClientRect(); g.classList.add('is-new'); }
      hitEls[id].classList.add('is-taken');
      painted.add(id);
    }

    function renderStrip() {
      const seats = seatsOf();
      const scores = pub.scores || [];
      strip.replaceChildren(seats.map((p, i) => h('div.stk.db-pl', {
        class: i === pub.turn && pub.phase === 'play' ? 'c-sun is-turn' : 'c-paper', style: { '--r': '0deg' },
      },
      ui.playerChip(p, 32),
      h('div.db-pl__txt',
        h('div.db-pl__name.marker', p.name),
        h('div.db-pl__row',
          h('div.db-pl__score.print', { 'aria-label': `${scores[i] || 0} boxes` }, String(scores[i] || 0)),
          p.id === meId ? h('span.pill.db-you', 'YOU') : p.away ? h('span.pill.db-you', 'AWAY') : null)))));
    }

    function renderBanner() {
      const seats = seatsOf();
      const seat = seats[pub.turn];
      const mine = myTurn();
      let cls = 'c-paper', text = '';
      if (pub.phase === 'done') text = 'All boxes taken';
      else if (!seat) text = '';
      else if (mine) { cls = 'c-lime'; text = pub.again ? 'Your turn again!' : 'Your turn'; }
      else if (seat.bot) text = `${seat.name} is thinking…`;
      else if (seat.away) text = `${seat.name} left · the bot plays for them`;
      else if (myIdx() < 0) text = `Watching · ${seat.name}’s turn`;
      else text = pub.again ? `${seat.name} goes again` : `${seat.name}’s turn`;
      banner.className = `stk db-banner ${cls}${mine ? ' is-mine' : ''}`;
      banner.replaceChildren(h('span.print.db-banner__txt', text));
    }

    function renderHalo() {
      if (pub.last == null || pub.last < 0 || !geoms[pub.last]) { halo.classList.remove('is-on'); return; }
      const g = geoms[pub.last];
      for (const [k, v] of [['x1', g.x1], ['y1', g.y1], ['x2', g.x2], ['y2', g.y2]]) halo.setAttribute(k, v);
      halo.classList.remove('is-on');
      void halo.getBoundingClientRect();
      halo.classList.add('is-on');
    }

    function patch() {
      if (!pub || pub.n !== n) return;
      const first = seenMoves === null;
      const fresh = !first && pub.moves !== seenMoves;
      const ls = pub.lines || [];
      for (let id = 0; id < total; id++) {
        const o = ls[id];
        if (o >= 0 && !painted.has(id)) paintLine(id, o, fresh);
      }
      const bs = pub.boxes || [];
      let newBoxes = 0;
      for (let b = 0; b < n * n; b++) {
        const o = bs[b];
        if (o >= 0 && !stickers.has(b)) {
          const el2 = stickerEl(b, seatsOf()[o] || { color: '#fff', name: '?' });
          if (!fresh) el2.querySelector('.db-slap').classList.remove('db-slap'); else newBoxes++;
          boxLayer.append(el2);
          stickers.set(b, el2);
        }
      }
      if (fresh) {
        sound.play('marker', { volume: 0.7, vary: true });
        if (newBoxes) later(() => { sound.play('sticker', { volume: 0.9, vary: true }); haptic('success'); }, 140);
      }
      if (fresh || first) renderHalo();
      seenMoves = pub.moves;
      if (pending !== -1 && pub.moves !== pending) pending = -1;
      const mine = myTurn();
      if (mine && !wasMine && !first && pub.phase === 'play') { sound.play('pop', { volume: 0.5 }); haptic('select'); }
      wasMine = mine;
      board.classList.toggle('db-locked', !mine);
      renderStrip();
      renderBanner();
    }

    // ---- touch: highlight on down, commit on release over the same line, drag away to cancel
    const canDraw = () => myTurn() && pending === -1;
    const hitAt = (e) => {
      const t = document.elementFromPoint(e.clientX, e.clientY);
      if (!t || !t.classList || !t.classList.contains('db-hit')) return -1;
      return Number(t.dataset.id);
    };
    function showPreview(id) {
      const g = geoms[id];
      for (const e2 of [previewInk, previewCol]) for (const [k, v] of [['x1', g.x1], ['y1', g.y1], ['x2', g.x2], ['y2', g.y2]]) e2.setAttribute(k, v);
      preview.style.setProperty('--pc', seatColor(myIdx()));
      preview.classList.add('is-on');
    }
    const hidePreview = () => preview.classList.remove('is-on');
    function cancelPress() { if (!press) return; press = null; hidePreview(); }
    function onDown(e) {
      if (press || !canDraw()) return;
      const t = e.target;
      if (!t?.classList?.contains('db-hit') || t.classList.contains('is-taken')) return;
      e.preventDefault();
      const id = Number(t.dataset.id);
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
      if (same && canDraw()) {
        pending = pub.moves;
        pendingAt = Date.now();
        ctx.room.send('line', { id });
      }
    }
    board.addEventListener('pointerdown', onDown);
    board.addEventListener('pointermove', onMove);
    board.addEventListener('pointerup', onUp);
    board.addEventListener('pointercancel', cancelPress);
    board.addEventListener('lostpointercapture', cancelPress);
    board.addEventListener('contextmenu', (e) => e.preventDefault());

    // if the host never answered a line (rejected), let the player try again after a moment
    const unlock = setInterval(() => { if (pending !== -1 && Date.now() - pendingAt > 2500) pending = -1; }, 500);

    return { key, el, patch, destroy() { ro.disconnect(); clearInterval(unlock); press = null; } };
  }

  // ---------- results ----------
  function buildResults() {
    const seats = seatsOf();
    const scores = pub.scores || [];
    const ws = pub.winners || [];
    const np = seats.length;
    const sole = ws.length === 1 ? ws[0] : -1;
    if (sole >= 0 && announcedFor !== pub.game) wins[seats[sole].id] = (wins[seats[sole].id] || 0) + 1;
    const first = announcedFor !== pub.game;
    announcedFor = pub.game;
    const iWon = ws.includes(myIdx()) && ws.length < np;
    const iLost = myIdx() >= 0 && !ws.includes(myIdx());
    const headline = sole >= 0
      ? `${seats[sole].name} wins!`
      : ws.length === np ? 'Draw!' : `${ws.map((i) => seats[i].name).join(' & ')} tie!`;
    const sub = sole >= 0 ? `${scores[sole] || 0} of ${pub.total} boxes` : `${scores[ws[0]] || 0} boxes each`;
    const order = seats.map((_, i) => i).sort((a, b) => (scores[b] || 0) - (scores[a] || 0) || a - b);
    const rows = order.map((i, rank) => {
      const p = seats[i];
      return h('div.stk.db-row', { class: ws.includes(i) ? 'c-sun' : 'c-paper', style: { '--r': '0deg' } },
        h('span.db-row__rank.print', String(rank + 1)),
        ui.playerChip(p, 32),
        h('span.db-row__name.marker', p.id === meId ? `${p.name} (you)` : p.name),
        h('span.pill', `${scores[i] || 0} boxes`),
        h('span.db-row__wins', { 'aria-label': `${wins[p.id] || 0} games won` }, icon('crown'), String(wins[p.id] || 0)));
    });
    const tally = seats.map((p) => `${p.name} ${wins[p.id] || 0}`).join('  ·  ');
    const again = ctx.isHost
      ? ui.button('Play again', () => playAgain(), { color: 'sun', size: 'xl', block: true, sfx: 'deal' })
      : ui.button('Waiting for host…', () => {}, { color: 'white', size: 'xl', block: true, disabled: true, sfx: null });
    const el = h('div.scroll.db-resultscroll',
      h('div.stk.db-head.stk--slap', { class: iWon ? 'c-sun' : iLost ? 'c-pink' : 'c-sky', style: { '--r': '-1deg' } },
        h('div.print.db-headline', headline), h('p', sub)),
      h('span.label.on-kraft', 'Games won tonight'),
      h('div.db-rows', rows),
      h('p.db-tally.on-kraft', tally),
      again,
      ui.button('Done', () => ctx.exit(), { color: 'white', block: true }));
    return {
      key: `r${pub.game || 0}`,
      el,
      patch() {},
      destroy() {},
      enter: first ? () => {
        if (iWon) { haptic('success'); later(() => ctx.celebrate({ count: 90 }), 200); }
        else if (iLost) { sound.play('wrong', { volume: 0.6 }); haptic('fail'); }
        else sound.play('pop', { volume: 0.6 });
      } : null,
    };
  }

  update();

  return () => {
    alive = false;
    for (const t of timeouts) clearTimeout(t);
    timeouts.clear();
    for (const off of offs) { try { off?.(); } catch { /* ignore */ } }
    cur?.destroy?.();
    stopHost?.();
  };
}
