// Overload: one phone (pass it round, bots play themselves) or own phones (host runs the engine).
import engine, { reduce, publicView, privateView, cardName, COLORS, isWild } from './engine.js';
import { cardFace, cardBack, COLOR_LABEL } from './cards.js';
import { icon, svg } from '../../core/dom.js';
import './style.css';

const SORT_C = { pink: 0, sun: 1, sky: 2, lime: 3, wild: 4 };
const SORT_K = ['num', 'd2', 'd4', 'skip', 'rev', 'skipall', 'dump', 'wild', 'roul', 'wr4', 'w6', 'w10'];
const sortHand = (cards) => cards.slice().sort((a, b) => (SORT_C[a.c] - SORT_C[b.c])
  || (SORT_K.indexOf(a.k) - SORT_K.indexOf(b.k)) || ((a.n ?? 0) - (b.n ?? 0)) || (a.id - b.id));
const DIR_SVG = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.6" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M4 14a8 8 0 0 1 14.5-4.6"/><path d="M19.5 4.5v5h-5"/><path d="M4 19h12"/></svg>';
// [they, you] forms so the result line reads right for the winner's own phone
const REASON = { empty: ['emptied their hand', 'emptied your hand'], standing: ['is the last one standing', 'are the last one standing'], timeout: ['had the fewest cards', 'had the fewest cards'], stuck: ['had the fewest cards', 'had the fewest cards'] };

export function mount(root, ctx) {
  const { h, ui, sound, haptic } = ctx;
  const online = ctx.mode === 'online';
  const clock = () => (online ? ctx.room.now() : performance.now());

  let alive = true;
  const timeouts = new Set();
  const later = (fn, ms) => { const t = setTimeout(() => { timeouts.delete(t); if (alive) fn(); }, ms); timeouts.add(t); };
  const offs = [];

  let state = null; // local only: full engine state
  let pub = null; // public view (local: derived from state; online: from the room)
  let mine = null; // online only: my private view
  // local pass-the-phone
  let viewer = null; // human whose hand is on screen (null = hands hidden)
  let curtainUp = false;
  let passingFor = null;
  let soloId = null; // set when exactly one human is playing (nothing to hide)
  // ui memory
  let armedLast = false;
  let lastSeq = -1;
  let lastTurnSeen = null;
  let lastTopId = null;
  let knownIds = new Set();
  let knownFor = null;
  let scrolledDrawn = null;
  let overKey = null;
  let view = null; // 'msg' | 'play' | 'over'
  let handSig = '';
  let actSig = '';
  let sheetClose = null;

  const stage = h('div.stage.ol-stage');
  root.append(ctx.topbar('Overload', { sub: 'Round 1' }), stage);
  const setSub = (r) => { const t = root.querySelector('.topbar__title small'); if (r && t) t.textContent = `Round ${r}`; };

  // persistent play layout (re-filled on every change so scroll position and animations survive)
  const strip = h('div.ol-strip');
  const turnLine = h('div.ol-turnline');
  const pileBtn = h('button.ol-pile', { type: 'button', onclick: () => onPile() });
  const discardBox = h('div.ol-discard');
  const info = h('div.ol-info');
  const logLine = h('p.ol-log', { 'aria-live': 'polite' });
  const tableEl = h('div.ol-table', turnLine, h('div.ol-piles', pileBtn, discardBox, info), logLine);
  const handEl = h('div.ol-hand');
  const actionsEl = h('div.ol-actions');

  // ---------- helpers ----------
  const player = (id) => pub?.players?.find((p) => p.id === id) || null;
  const nameOf = (id) => player(id)?.name || 'Someone';
  const zs = () => pub?.opts?.zeroSeven !== false;
  const meId = () => (online ? ctx.me : viewer);
  const myView = () => {
    if (online) return mine && player(ctx.me) ? mine : null;
    return viewer && state ? privateView(state, viewer) : null;
  };
  const toast = (text, color = 'paper') => ui.toast(text, { color });
  const nextActive = (fromId) => {
    const ps = pub.players;
    const n = ps.length;
    let i = ps.findIndex((p) => p.id === fromId);
    for (let k = 0; k < n; k++) {
      i = (i + pub.dir + n) % n;
      if (!ps[i].out && ps[i].id !== fromId) return ps[i].id;
    }
    return null;
  };
  const closeSheet = () => { const c = sheetClose; sheetClose = null; c?.(); };

  // ---------- actions ----------
  function act(type, payload = null, from = null) {
    if (online) { ctx.room.send(type, payload); return; }
    const who = from ?? viewer;
    if (!who || !state) return;
    const next = reduce(state, { from: who, type, payload, at: clock() });
    if (next === state) { sound.play('wrong', { volume: 0.4 }); toast('Not right now'); return; }
    state = next;
    sync();
  }

  function onPile() {
    const me = meId();
    if (!pub || pub.turn !== me || pub.phase !== 'play') return;
    haptic('tap');
    act(pub.pending ? 'take' : 'draw');
  }

  function onCard(card) {
    const v = myView();
    const me = meId();
    if (!v || !pub || pub.turn !== me || !(v.playable || []).includes(card.id)) return;
    const payload = { cardId: card.id };
    if (armedLast && (v.hand || []).length === 2) payload.last = true;
    const stillMine = () => alive && pub && pub.turn === me && (myView()?.playable || []).includes(card.id);
    if (isWild(card) && card.k !== 'roul') {
      pickColour((v.hand || []).filter((c) => c.id !== card.id)).then((color) => {
        if (color && stillMine()) { armedLast = false; act('play', { ...payload, color }); }
      });
      return;
    }
    if (zs() && card.k === 'num' && card.n === 7 && (v.hand || []).length > 1) {
      pickTarget(me).then((target) => {
        if (target && stillMine()) { armedLast = false; act('play', { ...payload, target }); }
      });
      return;
    }
    armedLast = false;
    act('play', payload);
  }

  function pickColour(rest) {
    return new Promise((resolve) => {
      closeSheet();
      let picked = false;
      const count = (c) => rest.filter((x) => x.c === c).length;
      sheetClose = ui.sheet('Pick a colour', (close) => h('div.ol-colours', COLORS.map((c, i) =>
        h(`button.stk.press.ol-colour.c-${c}`, {
          type: 'button',
          style: { '--r': `${i % 2 ? 1.5 : -1.5}deg` },
          onclick: () => { picked = true; sound.play('sticker', { volume: 0.6 }); haptic('select'); close(); resolve(c); },
        }, h('span.print', COLOR_LABEL[c]), h('span.ol-colour__n', count(c) ? `you hold ${count(c)}` : 'none in your hand')))),
      { tapeText: 'Wild', onClose: () => { sheetClose = null; if (!picked) resolve(null); } });
    });
  }

  function pickTarget(me) {
    return new Promise((resolve) => {
      closeSheet();
      let picked = false;
      const opps = pub.players.filter((p) => p.id !== me && !p.out);
      sheetClose = ui.sheet('Swap hands with…', (close) => h('div.ol-targets', opps.map((p, i) =>
        h('button.stk.press.c-white.ol-target', {
          type: 'button',
          style: { '--r': `${(i % 3) - 1}deg` },
          onclick: () => { picked = true; sound.play('tap', { volume: 0.6 }); haptic('select'); close(); resolve(p.id); },
        }, ui.playerChip(p, 38), h('span.marker', p.name), h('span.pill', `${p.n} ${p.n === 1 ? 'card' : 'cards'}`)))),
      { tapeText: '7 Swap', onClose: () => { sheetClose = null; if (!picked) resolve(null); } });
    });
  }

  // ---------- events -> toasts, sounds, haptics ----------
  function processEvents() {
    if (!pub) return;
    if (lastSeq < 0) { lastSeq = pub.seq || 0; if (pub.phase === 'play') sound.play('shuffle', { volume: 0.6 }); return; }
    const fresh = (pub.events || []).filter((e) => e.seq > lastSeq);
    lastSeq = Math.max(lastSeq, pub.seq || 0);
    const notes = [];
    const me = meId();
    for (const e of fresh) {
      switch (e.t) {
        case 'deal': sound.play('shuffle', { volume: 0.6 }); notes.push([`Round ${pub.round}. Fresh hands.`, 'sun']); break;
        case 'play': {
          sound.play('sticker', { volume: 0.6, vary: true }); haptic('tap');
          const k = e.card?.k;
          if (k === 'skip') { sound.play('whoosh', { volume: 0.5 }); notes.push([`Skip! ${nameOf(nextActive(e.by))} misses a turn.`, 'sky']); }
          else if (k === 'rev') { sound.play('whoosh', { volume: 0.5 }); notes.push([pub.players.filter((p) => !p.out).length === 2 ? `Reverse! ${nameOf(e.by)} goes again.` : 'Reverse! Play flips direction.', 'sky']); }
          else if (k === 'skipall') { sound.play('whoosh', { volume: 0.5 }); notes.push([`Skip All! ${nameOf(e.by)} goes again.`, 'sky']); }
          else if (k === 'roul') { sound.play('flip', { volume: 0.6 }); notes.push([`Roulette! ${nameOf(nextActive(e.by))} calls a colour and flips till they hit it.`, 'pink']); }
          else if (k === 'wild' && e.color) notes.push([`${nameOf(e.by)} picked ${COLOR_LABEL[e.color]}.`, e.color]);
          break;
        }
        case 'stack':
          sound.play('whoosh', { volume: 0.5 });
          if (e.target === me) haptic('heavy');
          notes.push([e.target === me ? `+${e.n} coming at you! Stack it or take it.` : `+${e.n} on ${nameOf(e.target)}. Stack it or take it.`, 'pink']);
          break;
        case 'take': sound.play('deal', { volume: 0.6 }); notes.push([`${nameOf(e.by)} takes ${e.n}.`, e.n >= 4 ? 'pink' : 'paper']); break;
        case 'draw': sound.play('deal', { volume: 0.45, vary: true }); break;
        case 'shuffle': sound.play('shuffle', { volume: 0.5 }); notes.push(['Discards shuffled back into the deck.', 'paper']); break;
        case 'spin': sound.play('whoosh', { volume: 0.6 }); haptic('select'); notes.push(['0 Spin! Every hand moves on.', 'sky']); break;
        case 'swap': sound.play('shuffle', { volume: 0.6 }); haptic('select'); notes.push([`7 Swap! ${nameOf(e.by)} swapped hands with ${nameOf(e.target)}.`, 'sky']); break;
        case 'dump': sound.play('shuffle', { volume: 0.5 }); notes.push([`Colour Dump! ${nameOf(e.by)} dumped ${e.n} more ${COLOR_LABEL[e.color] || ''} card${e.n > 1 ? 's' : ''}.`, e.color || 'paper']); break;
        case 'roulette': sound.play('peel', { volume: 0.6 }); notes.push([`${nameOf(e.by)} called ${COLOR_LABEL[e.color] || 'a colour'} and flipped ${e.n}.`, e.n >= 4 ? 'pink' : (e.color || 'paper')]); break;
        case 'knockout': sound.play('boom', { volume: 0.7 }); haptic('boom'); notes.push([`${nameOf(e.by)} hit ${pub.opts?.knockout || 'the limit'} cards. Overloaded, out!`, 'pink']); break;
        case 'catch': sound.play('wrong', { volume: 0.7 }); haptic('fail'); notes.push([`${nameOf(e.by)} caught ${nameOf(e.target)}! +${e.n}`, 'pink']); break;
        case 'last': sound.play('pop', { volume: 0.7 }); haptic('select'); notes.push([`${nameOf(e.by)}: "Last card!"`, 'sun']); break;
        default: break;
      }
    }
    notes.slice(-3).forEach(([text, color]) => toast(text, color));
  }

  // ---------- local driver ----------
  function sync() {
    pub = publicView(state);
    afterPub();
  }

  function afterPub() {
    processEvents();
    if (!online) driveLocal();
    const me = meId();
    if (pub && pub.turn !== me) armedLast = false;
    if (sheetClose && pub && pub.turn !== me) closeSheet();
    if (pub && pub.phase !== 'over' && pub.turn === me && lastTurnSeen !== me && (online || soloId)) {
      sound.play('pop', { volume: 0.45 }); haptic('select');
    }
    lastTurnSeen = pub?.turn ?? null;
    render();
  }

  function driveLocal() {
    if (!state || !pub || pub.phase === 'over' || pub.phase === 'invalid') return;
    if (soloId) { viewer = soloId; return; }
    const cur = player(pub.turn);
    if (!cur) return;
    if (cur.bot) { viewer = null; return; }
    if (viewer === cur.id) return;
    viewer = null;
    schedulePass(cur);
  }

  function schedulePass(p) {
    if (passingFor === p.id) return;
    passingFor = p.id;
    // a short beat so everyone sees the last play land (and a player who forgot can still shout Last card!)
    later(async () => {
      if (passingFor !== p.id) return;
      if (!pub || pub.turn !== p.id || pub.phase === 'over') { passingFor = null; return; }
      curtainUp = true;
      const note = pub.phase === 'roulette' ? 'Roulette! You call a colour. Everyone else, look away.'
        : pub.pending ? `+${pub.pending.total} is coming at you. Everyone else, look away.` : 'Everyone else, look away.';
      await ui.passPhone(p, { note });
      curtainUp = false;
      if (!alive || passingFor !== p.id) return;
      passingFor = null;
      viewer = p.id;
      // the catch window restarts now that the next person can see the table
      const lc = state.lastCard;
      if (lc && !lc.called && lc.pid !== p.id) state = reduce(state, { from: p.id, type: 'reveal', payload: null, at: clock() });
      sync();
    }, 900);
  }

  function startLocal() {
    state = engine.init(ctx.players, { ...ctx.options, local: true });
    const humans = state.players.filter((p) => !p.bot);
    soloId = humans.length === 1 ? humans[0].id : null;
    viewer = soloId;
    sync();
  }

  const loop = setInterval(() => {
    if (!alive || online || !state || curtainUp) return;
    const next = engine.tick(state, clock());
    if (next !== state) { state = next; sync(); }
  }, 200);

  // ---------- online wiring ----------
  let stopHost = null;
  if (online) {
    if (ctx.isHost) stopHost = ctx.runHost(engine, { options: { ...ctx.options, hostId: ctx.me } });
    offs.push(ctx.room.onState((p) => { pub = p || null; afterPub(); }));
    offs.push(ctx.room.onPriv((m) => { mine = m || null; render(); }));
  }

  // ---------- rendering ----------
  function render() {
    if (!alive) return;
    if (!pub) { showMsg('Dealing…'); return; }
    setSub(pub.round);
    if (pub.phase === 'invalid') {
      showMsg('Overload needs at least 2 seats. Add a bot in the options, or another player.', true);
      return;
    }
    if (pub.phase === 'over') { showResults(); return; }
    if (view !== 'play') {
      view = 'play';
      overKey = null;
      stage.replaceChildren(strip, tableEl, handEl, actionsEl);
      handSig = ''; actSig = '';
    }
    renderStrip();
    renderTable();
    renderHand();
    renderActions();
  }

  function showMsg(text, withDone = false) {
    view = 'msg';
    stage.replaceChildren(h('div.ol-center',
      h('div.marker.on-kraft.ol-msg', text),
      withDone ? ui.button('Done', () => ctx.exit(), { color: 'white', block: true }) : null));
  }

  function renderStrip() {
    const list = online ? pub.players.filter((p) => p.id !== ctx.me) : pub.players;
    const n = list.length;
    strip.style.setProperty('--cols', String(n <= 3 ? Math.max(1, n) : n === 4 ? 2 : 3));
    strip.replaceChildren(...list.map((p) => {
      const turn = p.id === pub.turn;
      const badge = p.out ? h('span.pill.ol-pill--pink', 'OUT')
        : p.n === 1 ? h('span.pill.ol-pill--pink', 'LAST')
          : h('span.pill', h('i.ol-mini'), String(p.n));
      return h('div.stk.ol-seat', {
        class: p.out ? 'c-paper ol-seat--out' : turn ? 'c-sun ol-seat--turn' : 'c-white',
        'aria-current': turn ? 'true' : null,
        'aria-label': `${p.name}: ${p.out ? 'out' : `${p.n} ${p.n === 1 ? 'card' : 'cards'}`}${turn ? ', playing now' : ''}`,
      }, ui.playerChip(p, 26), h('div.ol-seat__txt', h('span.ol-seat__name', p.name), badge));
    }));
  }

  function turnText() {
    const me = meId();
    const tp = player(pub.turn);
    const isMe = !!me && pub.turn === me;
    if (!online && !soloId && !viewer && tp && !tp.bot) return [`Pass the phone to ${tp.name}`, false];
    if (pub.phase === 'roulette') return [isMe ? 'Roulette! Call a colour' : `${tp?.name} is calling a colour`, isMe];
    if (pub.pending) return [isMe ? `+${pub.pending.total} at you: stack or take` : `${tp?.name} faces +${pub.pending.total}`, isMe];
    if (pub.phase === 'drawn' && isMe) return ['Play the new card or keep it', true];
    if (isMe) return ['Your turn', true];
    return [tp?.bot ? `${tp.name} is thinking…` : `${tp?.name || 'Someone'}’s turn`, false];
  }

  function renderTable() {
    const [text, isMe] = turnText();
    turnLine.replaceChildren(h('span.tape.marker.ol-turn', { class: isMe ? 'is-me' : '' }, text));

    const me = meId();
    const meP = player(me);
    const canDraw = !!me && meP && !meP.out && pub.turn === me && pub.phase === 'play';
    pileBtn.disabled = !canDraw;
    pileBtn.setAttribute('aria-label', canDraw ? (pub.pending ? `Take ${pub.pending.total} cards` : 'Draw from the deck') : `Deck, ${pub.deck} cards`);
    pileBtn.replaceChildren(cardBack({ size: 'lg' }), h('span.pill.ol-pile__n', String(pub.deck)));

    const top = pub.top;
    if ((top?.id ?? null) !== lastTopId) {
      const first = lastTopId === null;
      lastTopId = top?.id ?? null;
      discardBox.replaceChildren(top ? cardFace(top, { size: 'lg', zeroSeven: zs(), cls: first ? '' : 'ol-slap' }) : null);
    }

    const color = pub.color;
    info.replaceChildren(
      h('div.stk.ol-swatch', { class: color ? `c-${color}` : 'c-white', 'aria-label': `Colour: ${color ? COLOR_LABEL[color] : 'being picked'}` },
        h('span.label', 'Colour'), h('span.print', color ? COLOR_LABEL[color] : '?')),
      h('div.ol-dir', { class: pub.dir < 0 ? 'is-rev' : '' }, svg(DIR_SVG), h('span.label', pub.dir < 0 ? 'Reversed' : 'Forward')),
      pub.pending ? h('div.stk.c-pink.ol-stackbox', h('span.print', `+${pub.pending.total}`), h('span.label', 'Stack')) : null,
    );
    logLine.textContent = (pub.log || []).slice(-1)[0] || '';
  }

  function note(text) {
    const sig = `note:${text}`;
    if (sig === handSig) return;
    handSig = sig;
    handEl.className = 'ol-hand ol-hand--note';
    knownFor = null;
    handEl.replaceChildren(h('div.ol-note',
      h('div.ol-note__backs', cardBack({ size: 'sm' }), cardBack({ size: 'sm' }), cardBack({ size: 'sm' })),
      h('span.marker.ol-note__txt', text)));
  }

  function renderHand() {
    const me = meId();
    const v = myView();
    if (!v) {
      if (online) { note(player(ctx.me) ? 'Dealing your hand…' : 'You are watching this round'); return; }
      const tp = player(pub.turn);
      note(tp && !tp.bot ? `Hands hidden. ${tp.name} is up next.` : 'Hands hidden while the bots play.');
      return;
    }
    const meP = player(me);
    if (meP?.out) { note('Overloaded! You are out this round.'); return; }
    const cards = sortHand(v.hand || []);
    const playable = new Set(v.playable || []);
    const myTurn = pub.turn === me;
    const sig = JSON.stringify([me, myTurn, cards.map((c) => c.id), v.playable || [], v.drawnId || null]);
    if (sig === handSig && knownFor === me) return;
    handSig = sig;
    if (knownFor !== me) { knownIds = new Set(); knownFor = me; }
    const scroll = handEl.scrollLeft;
    handEl.className = `ol-hand ${myTurn ? 'ol-hand--turn' : 'ol-hand--idle'}`;
    let fresh = 0;
    let drawnBtn = null;
    const kids = cards.map((c) => {
      const ok = myTurn && playable.has(c.id);
      const isNew = !knownIds.has(c.id);
      const b = h('button.ol-cardbtn', {
        type: 'button',
        class: [ok && 'is-ok', v.drawnId === c.id && 'is-drawn', isNew && 'is-new'].filter(Boolean).join(' '),
        style: isNew ? { '--i': String(fresh++) } : null,
        disabled: !ok,
        'aria-label': `${COLOR_LABEL[c.c]} ${cardName(c, zs())}${ok ? ', playable' : ''}`,
        onclick: () => onCard(c),
      }, cardFace(c, { size: 'md', zeroSeven: zs() }));
      if (v.drawnId === c.id) drawnBtn = b;
      return b;
    });
    handEl.replaceChildren(...kids);
    handEl.scrollLeft = scroll;
    knownIds = new Set(cards.map((c) => c.id));
    if (drawnBtn && scrolledDrawn !== v.drawnId) {
      scrolledDrawn = v.drawnId;
      const left = drawnBtn.offsetLeft - (handEl.clientWidth - drawnBtn.offsetWidth) / 2;
      handEl.scrollTo({ left: Math.max(0, left), behavior: 'smooth' });
    }
  }

  function catcherFor(pid) {
    if (online) {
      const meP = player(ctx.me);
      return meP && !meP.out && ctx.me !== pid ? ctx.me : null;
    }
    if (soloId) return soloId !== pid ? soloId : null;
    if (viewer) return viewer !== pid ? viewer : null;
    // hands hidden (between turns): credit the next human after them
    const ps = pub.players;
    const start = ps.findIndex((p) => p.id === pid);
    for (let k = 1; k < ps.length; k++) {
      const q = ps[(start + k) % ps.length];
      if (!q.bot && !q.out) return q.id;
    }
    return null;
  }

  function renderActions() {
    const me = meId();
    const v = myView();
    const meP = player(me);
    const myTurn = !!v && !!meP && !meP.out && pub.turn === me;
    const sig = JSON.stringify([me, viewer, myTurn, pub.turn, pub.phase, pub.pending, pub.lastCard, meP?.out,
      (v?.hand || []).length, (v?.playable || []).length, armedLast, soloId]);
    if (sig === actSig) return;
    actSig = sig;
    const kids = [];

    const lc = pub.lastCard;
    if (lc && !lc.called) {
      const lp = player(lc.pid);
      const canCall = online ? lc.pid === ctx.me : (!!lp && !lp.bot && (soloId ? lc.pid === soloId : (!viewer || viewer === lc.pid)));
      if (canCall) {
        const self = online || soloId || viewer === lc.pid;
        const b = ui.button(self ? 'Last card!' : `${lp.name}: Last card!`, () => act('last', null, lc.pid), { color: 'sun', block: true, sfx: null });
        b.classList.add('ol-pulse');
        kids.push(b);
      }
      const catcher = catcherFor(lc.pid);
      if (catcher && lp) kids.push(ui.button(`Catch ${lp.name}!`, () => act('catch', null, catcher), { color: 'pink', block: true, sub: '+2 for them', sfx: null }));
    }

    if (myTurn) {
      const playable = v.playable || [];
      if (pub.phase === 'roulette') {
        kids.push(h('div.ol-roul', COLORS.map((c) => ui.button(COLOR_LABEL[c], () => act('roulette', { color: c }), { color: c, size: 'sm', sfx: 'flip' }))));
      } else if (pub.phase === 'drawn') {
        kids.push(ui.button('Keep it', () => act('keep'), { color: 'white', block: true, sub: 'or tap the new card' }));
      } else if (pub.pending) {
        kids.push(ui.button(`Take +${pub.pending.total}`, () => act('take'), { color: 'pink', block: true }));
      } else {
        kids.push(ui.button('Draw', () => act('draw'), {
          color: playable.length ? 'white' : 'sun', block: true,
          sub: playable.length ? null : (pub.opts?.drawUntil ? 'till you can play' : 'one card'),
        }));
      }
      if ((v.hand || []).length === 2 && playable.length && pub.phase !== 'roulette') {
        kids.push(armedLast
          ? ui.button('Called!', () => { armedLast = false; render(); }, { color: 'lime', block: true, sub: 'tap to undo' })
          : ui.button('Last card!', () => { armedLast = true; sound.play('pop', { volume: 0.6 }); haptic('select'); render(); }, { color: 'sun', block: true, sub: 'call it, then play', sfx: null }));
      }
    } else if (!kids.length) {
      const tp = player(pub.turn);
      let text = '';
      if (meP?.out) text = 'Watch the rest of the round.';
      else if (tp?.bot) text = `${tp.name} is thinking…`;
      else if (online) text = `Waiting for ${tp?.name || 'the next player'}…`;
      else if (!viewer && tp) text = `Passing to ${tp.name}…`;
      kids.push(h('p.ol-wait.on-kraft', text));
    }
    actionsEl.replaceChildren(...kids);
  }

  function showResults() {
    const key = `${pub.round}`;
    if (view === 'over' && overKey === key) return;
    view = 'over';
    const fresh = overKey !== key;
    overKey = key;
    closeSheet();
    const w = player(pub.winner);
    const iWon = online ? pub.winner === ctx.me : !!w && !w.bot;
    const headline = !w ? 'No winner' : online && pub.winner === ctx.me ? 'You win!' : `${w.name} wins!`;
    const meWon = online && pub.winner === ctx.me;
    const reason = w ? `${meWon ? 'You' : w.name} ${(REASON[pub.reason] || ['won', 'won'])[meWon ? 1 : 0]}.` : 'Nobody could finish this one.';
    const standings = (pub.standings && pub.standings.length ? pub.standings : pub.players.map((p) => ({ id: p.id, n: p.n, out: p.out })));
    const rows = standings.map((s, i) => {
      const p = player(s.id) || { name: '?' };
      return h('div.ol-row', { class: s.id === pub.winner ? 'ol-row--win' : '' },
        h('span.ol-row__rank', String(i + 1)),
        ui.playerChip(p, 32),
        h('span.ol-row__name', p.name),
        s.out ? h('span.pill.ol-pill--pink', 'OUT') : h('span.pill', s.id === pub.winner ? 'WIN' : `${s.n} left`),
        h('span.ol-row__wins', { 'aria-label': `${p.wins || 0} round wins` }, icon('crown'), String(p.wins || 0)));
    });
    const canAgain = online ? ctx.me === pub.host : true;
    stage.replaceChildren(
      h('div.ol-results',
        h('div.stk.ol-head.stk--slap', { class: iWon ? 'c-sun' : w?.bot ? 'c-pink' : 'c-sky' },
          h('div.print.ol-headline', headline), h('p', reason)),
        h('span.label.on-kraft', 'This round'),
        h('div.ol-rows', rows),
        h('p.ol-log', 'Crowns = rounds won tonight.')),
      canAgain
        ? ui.button('Play again', () => { if (online) act('again'); else act('again', null, pub.players[0].id); }, { color: 'sun', size: 'xl', block: true, sfx: 'deal' })
        : h('p.ol-wait.on-kraft', 'Waiting for the host to deal again…'),
      ui.button('Done', () => ctx.exit(), { color: 'white', block: true }),
    );
    if (!fresh) return;
    if (!online && !soloId) viewer = null;
    knownFor = null;
    if (iWon) { haptic('success'); later(() => ctx.celebrate({ count: 90 }), 250); } else if (w?.bot) { sound.play('wrong', { volume: 0.6 }); haptic('fail'); } else { sound.play('pop', { volume: 0.6 }); }
  }

  // ---------- go ----------
  if (online) render(); else startLocal();

  return () => {
    alive = false;
    clearInterval(loop);
    timeouts.forEach(clearTimeout); timeouts.clear();
    offs.forEach((o) => { try { o?.(); } catch { /* ignore */ } });
    try { stopHost?.(); } catch { /* ignore */ }
    try { closeSheet(); } catch { /* ignore */ }
    document.querySelectorAll('.curtain').forEach((c) => c.remove());
  };
}
