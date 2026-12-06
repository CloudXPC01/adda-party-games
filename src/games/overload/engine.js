// Overload: pure rules engine. No DOM. Deterministic: all randomness comes from a
// seeded generator stored in the state (state.seed), so the same seed + actions = same game.
//
// Card: { id, c, k, n? }   c = pink|sun|sky|lime|wild   k = num|d2|d4|skip|rev|skipall|dump|wild|w6|w10|wr4|roul
// State is JSON only (no Map/Set/undefined). Views treat missing arrays as [].

export const COLORS = ['pink', 'sun', 'sky', 'lime'];
export const DRAW_VALUE = { d2: 2, d4: 4, wr4: 4, w6: 6, w10: 10 };
export const CATCH_MS = 3000;
export const BOT_NAMES = [
  { id: 'bot1', name: 'Tofu (bot)', color: '#4fe0b5' },
  { id: 'bot2', name: 'Zappy (bot)', color: '#c4b1ff' },
  { id: 'bot3', name: 'Mochi (bot)', color: '#ff8a3d' },
];
const MAX_TURNS = 3000; // safety net: a round this long ends on fewest cards

export class IllegalMove extends Error {}
const fail = (msg) => { throw new IllegalMove(msg); };

// ---------------------------------------------------------------- deck
export function buildDeck() {
  const cards = [];
  let id = 0;
  const add = (c, k, n) => cards.push(n == null ? { id: id++, c, k } : { id: id++, c, k, n });
  for (const c of COLORS) {
    add(c, 'num', 0);
    for (let n = 1; n <= 9; n++) { add(c, 'num', n); add(c, 'num', n); }
    add(c, 'd2'); add(c, 'd2'); add(c, 'd4');
    add(c, 'skip'); add(c, 'skip'); add(c, 'rev'); add(c, 'rev');
    add(c, 'skipall'); add(c, 'dump');
  }
  for (let i = 0; i < 4; i++) add('wild', 'wild');
  for (let i = 0; i < 4; i++) add('wild', 'w6');
  for (let i = 0; i < 2; i++) add('wild', 'w10');
  for (let i = 0; i < 4; i++) add('wild', 'wr4');
  for (let i = 0; i < 2; i++) add('wild', 'roul');
  return cards;
}

export const isWild = (card) => card?.c === 'wild';
export const drawValue = (card) => DRAW_VALUE[card?.k] || 0;

const CARD_NAMES = {
  d2: '+2', d4: '+4', skip: 'Skip', rev: 'Reverse', skipall: 'Skip All', dump: 'Colour Dump',
  wild: 'Wild', w6: 'Wild +6', w10: 'Wild +10', wr4: 'Wild Reverse +4', roul: 'Wild Roulette',
};
export function cardName(card, zeroSeven = true) {
  if (!card) return '';
  if (card.k === 'num') {
    if (zeroSeven && card.n === 0) return '0 Spin';
    if (zeroSeven && card.n === 7) return '7 Swap';
    return String(card.n);
  }
  return CARD_NAMES[card.k] || card.k;
}
const COLOR_WORD = { pink: 'pink', sun: 'sun', sky: 'sky', lime: 'lime' };

// ---------------------------------------------------------------- rng
export function rand(s) {
  let t = (s.seed = (s.seed + 0x6d2b79f5) >>> 0);
  t = Math.imul(t ^ (t >>> 15), t | 1);
  t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
  return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
}
function shuffleInPlace(s, arr) {
  for (let i = arr.length - 1; i > 0; i--) {
    const j = Math.floor(rand(s) * (i + 1));
    [arr[i], arr[j]] = [arr[j], arr[i]];
  }
  return arr;
}
const clone = (x) => JSON.parse(JSON.stringify(x));

// ---------------------------------------------------------------- options
export function normOpts(o = {}) {
  const off = (v) => v === false || v === 'off' || v === 0 || v === '0';
  const ko = o.knockout;
  return {
    stacking: !off(o.stacking),
    drawUntil: !off(o.drawUntil),
    knockout: off(ko) ? 0 : (Number(ko) > 0 ? Number(ko) : 25),
    zeroSeven: !off(o.zeroSeven),
    bots: Math.max(0, Math.min(3, Number(o.bots) || 0)),
    hostId: o.hostId || null,
    local: !!o.local,
    catchMs: Number(o.catchMs) > 0 ? Number(o.catchMs) : CATCH_MS,
  };
}

/** Humans + bots, capped at 6 seats. */
export function seatPlayers(humans, opts) {
  const list = (humans || []).map((p) => ({ id: String(p.id), name: String(p.name || 'Player'), color: p.color || '#ffffff', bot: false }));
  const room = Math.max(0, 6 - list.length);
  for (const b of BOT_NAMES.slice(0, Math.min(opts.bots, room))) list.push({ ...b, bot: true });
  return list;
}

// ---------------------------------------------------------------- helpers (operate on a draft)
const hand = (s, pid) => (s.hands[pid] = s.hands[pid] || []);
const isOut = (s, pid) => (s.out || []).includes(pid);
export const activePlayers = (s) => s.players.filter((p) => !isOut(s, p.id));
const idxOf = (s, pid) => s.players.findIndex((p) => p.id === pid);
export const topCard = (s) => s.discard[s.discard.length - 1] || null;
export const turnId = (s) => s.players[s.turn]?.id || null;

export function nextIdx(s, from, steps = 1, dir = s.dir) {
  const n = s.players.length;
  let i = from;
  let guard = 0;
  while (steps > 0 && guard++ < n * 8) {
    i = (i + dir + n) % n;
    if (!isOut(s, s.players[i].id)) steps--;
  }
  return i;
}

function event(s, t, extra = {}) {
  s.seq = (s.seq || 0) + 1;
  s.events = [...(s.events || []), { seq: s.seq, t, ...extra }].slice(-10);
}
function say(s, line) { s.log = [...(s.log || []), line].slice(-3); }
const nameOf = (s, pid) => s.players.find((p) => p.id === pid)?.name || 'Someone';

/** Can this player legally play this card right now? */
export function canPlay(s, pid, card) {
  if (!card || s.phase === 'over' || s.phase === 'roulette') return false;
  if (turnId(s) !== pid) return false;
  if (s.phase === 'drawn' && card.id !== s.drawnId) return false;
  if (s.pending) return s.opts.stacking && drawValue(card) >= s.pending.last;
  if (isWild(card)) return true;
  if (card.c === s.color) return true;
  const top = topCard(s);
  if (!top) return true;
  if (card.k !== top.k) return false;
  return card.k !== 'num' || card.n === top.n;
}

function reshuffle(s) {
  if (s.discard.length <= 1) return false;
  const top = s.discard.pop();
  s.deck = shuffleInPlace(s, [...s.discard, ...s.deck]);
  s.discard = [top];
  event(s, 'shuffle');
  return true;
}

function drawOne(s, pid) {
  if (!s.deck.length) reshuffle(s);
  const c = s.deck.pop();
  if (!c) return null;
  hand(s, pid).push(c);
  return c;
}

function giveCards(s, pid, n) {
  let got = 0;
  for (let i = 0; i < n; i++) { if (!drawOne(s, pid)) break; got++; }
  return got;
}

function knockOut(s, pid) {
  const h = hand(s, pid);
  s.deck = [...h, ...s.deck]; // bottom of the deck = start of the array (we draw with pop)
  s.hands[pid] = [];
  s.out = [...(s.out || []), pid];
  if (s.lastCard?.pid === pid) s.lastCard = null;
  event(s, 'knockout', { by: pid, n: h.length });
  say(s, `${nameOf(s, pid)} is Overloaded and out!`);
}

/** Knock out anyone at or over the limit. Returns true if the round ended. */
function checkKnockouts(s) {
  const limit = s.opts.knockout;
  if (!limit || s.phase === 'over') return false;
  for (let k = 0; k < s.players.length; k++) {
    const i = (s.turn + k) % s.players.length;
    const p = s.players[i];
    if (isOut(s, p.id) || hand(s, p.id).length < limit) continue;
    if (activePlayers(s).length <= 1) break;
    knockOut(s, p.id);
  }
  const left = activePlayers(s);
  if (left.length <= 1) { endRound(s, left[0]?.id || null, 'standing'); return true; }
  return false;
}

function endRound(s, winnerId, reason) {
  s.phase = 'over';
  s.winner = winnerId;
  s.reason = reason;
  s.pending = null;
  s.lastCard = null;
  s.drawnId = null;
  s.botDue = null;
  if (winnerId) s.wins = { ...(s.wins || {}), [winnerId]: ((s.wins || {})[winnerId] || 0) + 1 };
  const outOrder = s.out || [];
  const alive = s.players.filter((p) => !isOut(s, p.id) && p.id !== winnerId)
    .sort((a, b) => hand(s, a.id).length - hand(s, b.id).length);
  const order = [
    ...(winnerId ? [winnerId] : []),
    ...alive.map((p) => p.id),
    ...[...outOrder].reverse(),
  ];
  s.standings = order.map((id) => ({ id, n: hand(s, id).length, out: isOut(s, id) }));
  event(s, 'win', { by: winnerId, reason });
  if (winnerId) say(s, reason === 'empty' ? `${nameOf(s, winnerId)} emptied their hand!` : reason === 'standing' ? `${nameOf(s, winnerId)} is the last one standing!` : `${nameOf(s, winnerId)} wins on fewest cards.`);
}

function endOnFewest(s, reason) {
  const alive = activePlayers(s).slice().sort((a, b) => hand(s, a.id).length - hand(s, b.id).length);
  endRound(s, alive[0]?.id || null, reason);
}

function advance(s, steps = 1) {
  s.turn = nextIdx(s, s.turn, steps);
  s.phase = 'play';
  s.drawnId = null;
  s.botDue = null;
  s.turns = (s.turns || 0) + 1;
  if (s.turns > MAX_TURNS) endOnFewest(s, 'timeout');
}

function closeWindow(s) { if (s.lastCard) s.lastCard = null; }

function openWindow(s, pid, called) {
  const others = activePlayers(s).filter((p) => p.id !== pid && p.bot);
  const botCatchAt = !called && others.length && rand(s) < 0.75 ? s.clock + 900 + Math.floor(rand(s) * 1500) : null;
  s.lastCard = { pid, at: s.clock, called: !!called, botCatchAt };
  if (called) { event(s, 'last', { by: pid }); say(s, `${nameOf(s, pid)}: "Last card!"`); }
}

// ---------------------------------------------------------------- init
export function newRound(players, options, { seed, round = 1, wins = {} } = {}) {
  const opts = normOpts(options);
  const s = {
    v: 1,
    opts,
    seed: (seed ?? Math.floor(Math.random() * 4294967296)) >>> 0,
    round,
    players,
    hands: {},
    deck: [],
    discard: [],
    color: null,
    dir: 1,
    turn: 0,
    phase: 'play',
    pending: null,
    drawnId: null,
    out: [],
    lastCard: null,
    passStreak: 0,
    turns: 0,
    clock: 0,
    log: [],
    events: [],
    seq: 0,
    winner: null,
    reason: null,
    standings: [],
    wins: { ...wins },
    botDue: null,
  };
  if (players.length < 2) { s.phase = 'invalid'; return s; }
  s.deck = shuffleInPlace(s, buildDeck());
  const start = (round - 1) % players.length;
  for (let r = 0; r < 7; r++) {
    for (let k = 0; k < players.length; k++) hand(s, players[(start + k) % players.length].id).push(s.deck.pop());
  }
  // starting card must be a number card; others go back into the deck
  for (;;) {
    const c = s.deck.pop();
    if (c.k === 'num') { s.discard.push(c); s.color = c.c; break; }
    s.deck.splice(Math.floor(rand(s) * s.deck.length), 0, c);
  }
  s.turn = start;
  event(s, 'deal');
  say(s, `Round ${round}. ${players[start].name} starts.`);
  return s;
}

function init(humans, options = {}) {
  const opts = normOpts(options);
  return newRound(seatPlayers(humans, opts), options, { seed: options.seed });
}

// ---------------------------------------------------------------- actions
function applyPlay(s, a) {
  const pid = a.from;
  const p = a.payload || {};
  if (s.phase !== 'play' && s.phase !== 'drawn') fail('not now');
  if (turnId(s) !== pid) fail('not your turn');
  const h = hand(s, pid);
  const at = h.findIndex((c) => c.id === p.cardId);
  if (at < 0) fail('no such card');
  const card = h[at];
  if (!canPlay(s, pid, card)) fail('cannot play that');
  if (isWild(card) && card.k !== 'roul' && !COLORS.includes(p.color)) fail('pick a colour');
  const isSwap = s.opts.zeroSeven && card.k === 'num' && card.n === 7;
  let target = null;
  if (isSwap && h.length > 1) {
    target = p.target;
    if (!target || target === pid || isOut(s, target) || idxOf(s, target) < 0) fail('pick someone to swap with');
  }

  closeWindow(s);
  s.passStreak = 0;
  h.splice(at, 1);
  s.discard.push(card);
  if (!isWild(card)) s.color = card.c;
  else if (card.k !== 'roul') s.color = p.color;
  event(s, 'play', { by: pid, card, color: s.color, target });
  say(s, `${nameOf(s, pid)} played ${cardName(card, s.opts.zeroSeven)}${isWild(card) && card.k !== 'roul' ? ` (${COLOR_WORD[s.color]})` : ''}.`);

  if (!h.length) { endRound(s, pid, 'empty'); return; }

  const actorIdx = s.turn;
  const dv = drawValue(card);
  if (dv) {
    if (card.k === 'wr4') s.dir = -s.dir;
    if (s.opts.stacking) {
      const total = (s.pending?.total || 0) + dv;
      s.pending = { total, last: dv };
      advance(s, 1);
      event(s, 'stack', { by: pid, target: turnId(s), n: total });
    } else {
      const victimIdx = nextIdx(s, actorIdx, 1);
      const vid = s.players[victimIdx].id;
      const got = giveCards(s, vid, dv);
      event(s, 'take', { by: vid, n: got });
      say(s, `${nameOf(s, vid)} draws ${got} and is skipped.`);
      s.turn = victimIdx;
      if (checkKnockouts(s)) return;
      advance(s, 1);
    }
  } else if (card.k === 'skip') {
    advance(s, 2);
  } else if (card.k === 'rev') {
    if (activePlayers(s).length === 2) advance(s, 2);
    else { s.dir = -s.dir; advance(s, 1); }
  } else if (card.k === 'skipall') {
    s.phase = 'play'; s.drawnId = null; s.botDue = null; s.turns = (s.turns || 0) + 1;
    say(s, `Everyone is skipped. ${nameOf(s, pid)} goes again.`);
  } else if (card.k === 'dump') {
    const same = h.filter((c) => c.c === card.c);
    if (same.length) {
      s.hands[pid] = h.filter((c) => c.c !== card.c);
      s.discard.splice(s.discard.length - 1, 0, ...same); // under the dump card
      event(s, 'dump', { by: pid, n: same.length, color: card.c });
      say(s, `${nameOf(s, pid)} dumped ${same.length} more ${COLOR_WORD[card.c]} card${same.length > 1 ? 's' : ''}.`);
    }
    if (!hand(s, pid).length) { endRound(s, pid, 'empty'); return; }
    advance(s, 1);
  } else if (card.k === 'roul') {
    s.color = null;
    s.turn = nextIdx(s, actorIdx, 1);
    s.phase = 'roulette';
    s.drawnId = null;
    s.botDue = null;
    s.turns = (s.turns || 0) + 1;
  } else if (s.opts.zeroSeven && card.k === 'num' && card.n === 0) {
    const act = activePlayers(s);
    const next = {};
    for (const q of act) next[s.players[nextIdx(s, idxOf(s, q.id), 1)].id] = hand(s, q.id);
    for (const q of act) s.hands[q.id] = next[q.id] || [];
    event(s, 'spin', { by: pid, dir: s.dir });
    say(s, 'Spin! Every hand moves on.');
    advance(s, 1);
  } else if (isSwap && target) {
    const mine = hand(s, pid);
    s.hands[pid] = hand(s, target);
    s.hands[target] = mine;
    event(s, 'swap', { by: pid, target });
    say(s, `${nameOf(s, pid)} swapped hands with ${nameOf(s, target)}.`);
    advance(s, 1);
  } else {
    advance(s, 1);
  }
  if (s.phase === 'over') return;
  if (checkKnockouts(s)) return;
  if (!isOut(s, pid) && hand(s, pid).length === 1) openWindow(s, pid, p.last === true);
}

function applyDraw(s, a) {
  const pid = a.from;
  if (turnId(s) !== pid) fail('not your turn');
  if (s.pending) return applyTake(s, a);
  if (s.phase !== 'play') fail('not now');
  closeWindow(s);
  let drew = 0;
  let found = null;
  for (;;) {
    const c = drawOne(s, pid);
    if (!c) break;
    drew++;
    if (canPlay(s, pid, c)) { found = c; break; }
    if (s.opts.knockout && hand(s, pid).length >= s.opts.knockout) break;
    if (!s.opts.drawUntil) break;
  }
  if (drew) { event(s, 'draw', { by: pid, n: drew }); say(s, `${nameOf(s, pid)} drew ${drew}.`); }
  else say(s, `Nothing left to draw. ${nameOf(s, pid)} passes.`);
  if (checkKnockouts(s)) return;
  if (isOut(s, pid)) { advance(s, 1); return; }
  if (found) { s.phase = 'drawn'; s.drawnId = found.id; s.botDue = null; s.passStreak = 0; return; }
  s.passStreak = drew ? 0 : (s.passStreak || 0) + 1;
  if (s.passStreak >= activePlayers(s).length * 2) { endOnFewest(s, 'stuck'); return; }
  advance(s, 1);
}

function applyKeep(s, a) {
  if (turnId(s) !== a.from || s.phase !== 'drawn') fail('not now');
  closeWindow(s);
  say(s, `${nameOf(s, a.from)} kept it.`);
  advance(s, 1);
}

function applyTake(s, a) {
  const pid = a.from;
  if (turnId(s) !== pid || !s.pending || s.phase !== 'play') fail('nothing to take');
  closeWindow(s);
  const got = giveCards(s, pid, s.pending.total);
  s.pending = null;
  s.passStreak = 0;
  event(s, 'take', { by: pid, n: got });
  say(s, `${nameOf(s, pid)} takes ${got}.`);
  if (checkKnockouts(s)) return;
  advance(s, 1);
}

function applyRoulette(s, a) {
  const pid = a.from;
  const color = a.payload?.color;
  if (s.phase !== 'roulette' || turnId(s) !== pid) fail('not now');
  if (!COLORS.includes(color)) fail('pick a colour');
  closeWindow(s);
  let n = 0;
  for (;;) {
    const c = drawOne(s, pid);
    if (!c) break;
    n++;
    if (c.c === color) break;
    if (s.opts.knockout && hand(s, pid).length >= s.opts.knockout) break;
  }
  s.color = color;
  s.passStreak = 0;
  event(s, 'roulette', { by: pid, n, color });
  say(s, `${nameOf(s, pid)} called ${COLOR_WORD[color]} and flipped ${n} card${n === 1 ? '' : 's'}.`);
  if (checkKnockouts(s)) return;
  advance(s, 1);
}

function applyLast(s, a) {
  const lc = s.lastCard;
  if (!lc || lc.called || lc.pid !== a.from) fail('nothing to call');
  s.lastCard = { ...lc, called: true, botCatchAt: null };
  event(s, 'last', { by: a.from });
  say(s, `${nameOf(s, a.from)}: "Last card!"`);
}

function applyCatch(s, a) {
  const lc = s.lastCard;
  if (!lc || lc.called || lc.pid === a.from) fail('nothing to catch');
  if (isOut(s, a.from) || idxOf(s, a.from) < 0) fail('not playing');
  if (hand(s, lc.pid).length !== 1) { s.lastCard = null; fail('too late'); }
  if (s.clock - lc.at > s.opts.catchMs) fail('too late');
  s.lastCard = null;
  const got = giveCards(s, lc.pid, 2);
  event(s, 'catch', { by: a.from, target: lc.pid, n: got });
  say(s, `${nameOf(s, a.from)} caught ${nameOf(s, lc.pid)}! +${got}.`);
  checkKnockouts(s);
}

function applyReveal(s) {
  // one-phone only: the catch window restarts when the next person sees the table
  if (!s.opts.local || !s.lastCard || s.lastCard.called) fail('nothing');
  s.lastCard = { ...s.lastCard, at: s.clock };
}

function applyAgain(s, a) {
  if (s.phase !== 'over') fail('round still running');
  if (s.opts.hostId && a.from !== s.opts.hostId) fail('only the host');
  const next = newRound(s.players, s.opts, { seed: s.seed, round: s.round + 1, wins: s.wins });
  next.opts = s.opts;
  next.seq = s.seq; // keep event numbers increasing so clients never miss one
  next.events = [];
  event(next, 'deal');
  return next;
}

/** Applies an action and throws IllegalMove if it is not allowed. Never mutates the input. */
export function applyStrict(state, action) {
  const s = clone(state);
  if (typeof action.at === 'number') s.clock = Math.max(s.clock || 0, action.at);
  const from = action.from;
  if (action.type !== 'again' && idxOf(s, from) < 0) fail('not in this game');
  if (s.phase === 'over' && action.type !== 'again') fail('round over');
  if (s.phase === 'invalid') fail('not enough players');
  switch (action.type) {
    case 'play': applyPlay(s, action); break;
    case 'draw': applyDraw(s, action); break;
    case 'take': applyTake(s, action); break;
    case 'keep': applyKeep(s, action); break;
    case 'roulette': applyRoulette(s, action); break;
    case 'last': applyLast(s, action); break;
    case 'catch': applyCatch(s, action); break;
    case 'reveal': applyReveal(s); break;
    case 'again': return applyAgain(s, action);
    default: fail('unknown action');
  }
  return s;
}

export function reduce(state, action) {
  try { return applyStrict(state, action); } catch (e) {
    if (e instanceof IllegalMove) return state;
    throw e;
  }
}

// ---------------------------------------------------------------- bots
const countColor = (cards, c) => cards.filter((x) => x.c === c).length;
function mostHeld(cards, s) {
  let best = null; let n = -1;
  for (const c of COLORS) { const k = countColor(cards, c); if (k > n) { n = k; best = c; } }
  return n > 0 ? best : COLORS[Math.floor(rand(s) * 4)];
}
function leastHeld(cards) {
  let best = COLORS[0]; let n = Infinity;
  for (const c of COLORS) { const k = countColor(cards, c); if (k < n) { n = k; best = c; } }
  return best;
}

function botPlay(s, pid, card) {
  const h = hand(s, pid);
  const payload = { cardId: card.id };
  if (isWild(card) && card.k !== 'roul') payload.color = mostHeld(h.filter((c) => c.id !== card.id), s);
  if (s.opts.zeroSeven && card.k === 'num' && card.n === 7 && h.length > 1) {
    const opp = activePlayers(s).filter((p) => p.id !== pid).sort((a, b) => hand(s, a.id).length - hand(s, b.id).length);
    payload.target = opp[0].id;
  }
  if (h.length === 2) payload.last = rand(s) >= 0.15; // forgets 15% of the time
  return { type: 'play', payload };
}

/** Picks a legal action for a bot. Uses (and advances) the state's rng, so call it on a draft. */
export function botChoose(s, pid) {
  const h = hand(s, pid);
  if (s.phase === 'roulette') return { type: 'roulette', payload: { color: leastHeld(h) } };
  const playable = h.filter((c) => canPlay(s, pid, c));
  if (s.pending) {
    if (!playable.length) return { type: 'take' };
    playable.sort((a, b) => drawValue(a) - drawValue(b) || Number(isWild(a)) - Number(isWild(b)));
    return botPlay(s, pid, playable[0]);
  }
  if (s.phase === 'drawn') return playable[0] ? botPlay(s, pid, playable[0]) : { type: 'keep' };
  if (!playable.length) return { type: 'draw' };

  const me = s.turn;
  const opp = activePlayers(s).filter((p) => p.id !== pid);
  const count = (id) => hand(s, id).length;
  const fewest = Math.min(...opp.map((p) => count(p.id)));
  const nextId = s.players[nextIdx(s, me, 1)].id;
  const prevId = s.players[nextIdx(s, me, 1, -s.dir)].id;
  const myAfter = h.length - 1;
  let best = null; let bestScore = -Infinity;
  for (const c of playable) {
    let sc = isWild(c) ? 0 : 10;
    sc += countColor(h, c.c) * 2;
    const dv = drawValue(c);
    if (dv) {
      const victim = c.k === 'wr4' ? prevId : nextId;
      if (count(victim) === fewest || count(victim) <= 3) sc += 20 + dv;
      else sc += isWild(c) ? -4 : 4;
    }
    if (c.k === 'skip' || c.k === 'rev' || c.k === 'skipall') sc += count(nextId) <= 2 ? 12 : 4;
    if (c.k === 'skipall') sc += 3;
    if (c.k === 'dump') sc += 6 * (countColor(h, c.c) - 1);
    if (s.opts.zeroSeven && c.k === 'num' && c.n === 7 && myAfter > 0) sc += fewest < myAfter ? 25 : -15;
    if (s.opts.zeroSeven && c.k === 'num' && c.n === 0) sc += count(prevId) < myAfter ? 15 : -10;
    if (isWild(c) && h.length <= 2) sc += 15; // emergency: finish with it
    sc += rand(s) * 2;
    if (sc > bestScore) { bestScore = sc; best = c; }
  }
  return botPlay(s, pid, best);
}

function tick(state, now) {
  if (!state || state.phase === 'over' || state.phase === 'invalid') return state;
  let s = state;
  const draft = () => { if (s === state) { s = clone(state); } return s; };
  // catch window closes after catchMs
  if (s.lastCard && now - s.lastCard.at > s.opts.catchMs) { draft().lastCard = null; }
  // a bot catches someone who forgot
  const lc = s.lastCard;
  if (lc && !lc.called && lc.botCatchAt != null && now >= lc.botCatchAt) {
    const catcher = activePlayers(s).find((p) => p.bot && p.id !== lc.pid);
    if (catcher) { s = applyStrict(s, { type: 'catch', from: catcher.id, at: now }); return s; }
    draft().lastCard = { ...lc, botCatchAt: null };
  }
  const cur = s.players[s.turn];
  if (!cur?.bot) return s;
  if (s.botDue == null) {
    const d = draft();
    d.clock = Math.max(d.clock || 0, now);
    d.botDue = now + 800 + Math.floor(rand(d) * 700);
    return s;
  }
  if (now < s.botDue) return s;
  const d = draft();
  d.clock = Math.max(d.clock || 0, now);
  const act = botChoose(d, cur.id);
  const next = applyStrict(d, { ...act, from: cur.id, at: now });
  if (next.players[next.turn]?.id === cur.id) next.botDue = null;
  return next;
}

// ---------------------------------------------------------------- views
export function publicView(s) {
  if (!s) return null;
  return {
    v: 1,
    phase: s.phase,
    round: s.round,
    turn: turnId(s),
    dir: s.dir,
    color: s.color,
    top: topCard(s),
    deck: s.deck.length,
    pile: s.discard.length,
    pending: s.pending,
    players: s.players.map((p) => ({ id: p.id, name: p.name, color: p.color, bot: !!p.bot, n: (s.hands[p.id] || []).length, out: isOut(s, p.id), wins: (s.wins || {})[p.id] || 0 })),
    lastCard: s.lastCard ? { pid: s.lastCard.pid, called: s.lastCard.called } : null,
    log: s.log,
    events: s.events,
    seq: s.seq,
    winner: s.winner,
    reason: s.reason,
    standings: s.standings,
    drawnBy: s.phase === 'drawn' ? turnId(s) : null,
    opts: { stacking: s.opts.stacking, drawUntil: s.opts.drawUntil, knockout: s.opts.knockout, zeroSeven: s.opts.zeroSeven },
    host: s.opts.hostId,
  };
}

export function privateView(s, pid) {
  if (!s) return null;
  const h = s.hands[pid] || [];
  return {
    hand: h,
    playable: h.filter((c) => canPlay(s, pid, c)).map((c) => c.id),
    drawnId: s.phase === 'drawn' && turnId(s) === pid ? s.drawnId : null,
  };
}

export const engine = { init, reduce, publicView, privateView, tick };
export default engine;
