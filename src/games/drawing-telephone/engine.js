// Drawing Telephone rules. Pure: no DOM, no clock of its own (every time comes from tick's `now` or action.at).
//
// ONLINE (own phones, everyone at once): n players = n chains. Chain c is started by seat c.
//   Round k (0-based): seat p works on chain (p - k) mod n, so chain c's step k is done by seat (c + k) mod n.
//   Round 0 = write a phrase (or keep the dealt random prompt), odd rounds = draw, even rounds > 0 = guess.
//   Rounds = min(n, 8): every chain visits every player at most once, and with 9-12 players a chain
//   stops at 8 steps so the reveal does not drag.
//   A round ends when everyone has submitted, or at deadline + GRACE_MS. Missing entries become placeholders.
//   Then 'reveal': the host steps through chain by chain, step by step; then 'done'.
// ONE PHONE ('local' option): one chain goes round the table in play order. Player k does step k.
//   The timer for a step starts with a 'begin' action (sent when that player has the phone).
import { PROMPTS } from './data.js';
import { sanitizeDrawing, cleanText, asArray } from './strokes.js';

export const GRACE_MS = 2000;
export const MAX_ROUNDS = 8;
export const WRITE_EXTRA_MS = 15000;     // writing a phrase gets the guess time + 15 s
export const TIMEOUT_TEXT = '(ran out of time)';

export const kindOf = (k) => (k === 0 ? 'write' : k % 2 ? 'draw' : 'guess');
export const roundsFor = (n) => Math.max(1, Math.min(n, MAX_ROUNDS));
/** Seat that works on chain c in round k. */
export const seatFor = (c, k, n) => (c + k) % n;
/** Chain that seat p works on in round k. */
export const chainFor = (p, k, n) => (((p - k) % n) + n) % n;

const pickOne = (v, allowed, dflt) => (allowed.includes(Number(v)) ? Number(v) : dflt);

function shuffled(arr, rng) {
  const a = arr.slice();
  for (let i = a.length - 1; i > 0; i--) {
    const j = Math.floor(rng() * (i + 1));
    [a[i], a[j]] = [a[j], a[i]];
  }
  return a;
}

export function durFor(state, k) {
  const kind = kindOf(k);
  return kind === 'draw' ? state.drawMs : kind === 'guess' ? state.guessMs : state.writeMs;
}

const steps = (ch) => asArray(ch?.steps) || [];
const seatOf = (state, id) => state.pl.findIndex((p) => p.id === id);

/** Who does step k of chain c. */
export function workerOf(state, c, k) {
  if (state.local) return state.pl[k]?.id ?? null;
  return state.pl[seatFor(c, k, state.n)]?.id ?? null;
}

/** Which chain this player works on this round, or -1. */
export function chainOf(state, id) {
  const seat = seatOf(state, id);
  if (seat < 0) return -1;
  if (state.local) return state.round === seat ? 0 : -1;
  return chainFor(seat, state.round, state.n);
}

export function submittedIds(state) {
  if (state.phase !== 'play') return [];
  const out = [];
  state.chains.forEach((ch, c) => {
    if (steps(ch).length > state.round) out.push(workerOf(state, c, state.round));
  });
  return out.filter(Boolean);
}

function setStep(state, c, k, step) {
  const chains = state.chains.slice();
  const st = steps(chains[c]).slice();
  st[k] = step;
  chains[c] = { ...chains[c], steps: st };
  return { ...state, chains };
}

function makeStep(kind, by, payload) {
  if (kind === 'draw') {
    const d = sanitizeDrawing(payload.d);
    if (!d) return null;
    return d.length ? { k: 'draw', by, d } : { k: 'draw', by };
  }
  const t = cleanText(payload.text);
  if (!t) return null;
  return { k: kind, by, t };
}

function placeholder(state, c, k) {
  const by = workerOf(state, c, k);
  const kind = kindOf(k);
  if (kind === 'write') return { k: 'write', by, t: state.dealt[by] || 'Mystery doodle', auto: true };
  if (kind === 'guess') return { k: 'guess', by, t: TIMEOUT_TEXT, skip: true };
  return { k: 'draw', by, skip: true };
}

function advance(state, now) {
  let s = state;
  s.chains.forEach((ch, c) => {
    if (steps(ch).length <= s.round) s = setStep(s, c, s.round, placeholder(s, c, s.round));
  });
  const round = s.round + 1;
  if (round >= s.rounds) return { ...s, phase: 'reveal', round, deadline: null, rv: { c: 0, s: 0 } };
  return { ...s, round, deadline: s.local ? null : now + durFor(s, round) };
}

/** Nearest earlier step that is useful input for round k: a phrase to draw, or a drawing to guess. */
export function prevFor(state, c, k) {
  const st = steps(state.chains[c]);
  const want = kindOf(k);
  for (let j = k - 1; j >= 0; j--) {
    const x = st[j];
    if (!x || x.skip) continue;
    if (want === 'draw' && x.k !== 'draw' && x.t) return { k: x.k, t: x.t };
    if (want === 'guess' && x.k === 'draw' && asArray(x.d)?.length) return { k: 'draw', d: asArray(x.d) };
  }
  return null;
}

function publicStep(x) {
  const o = { k: x.k, by: x.by };
  if (x.t) o.t = x.t;
  if (x.k === 'draw' && asArray(x.d)?.length) o.d = asArray(x.d);
  if (x.skip) o.skip = true;
  if (x.auto) o.auto = true;
  return o;
}

function lastText(ch) {
  const st = steps(ch);
  for (let j = st.length - 1; j > 0; j--) if (st[j] && st[j].k === 'guess' && !st[j].skip && st[j].t) return st[j].t;
  return '';
}

/** makeEngine({ getPool, rng }) lets tests inject prompts and randomness. */
export function makeEngine({ getPool = () => PROMPTS, rng = Math.random } = {}) {
  return {
    /**
     * options: { draw: 45|60|90, guess: 20|30|45, start: 'random'|'own', local: bool, host: id, custom: [text] }
     */
    init(players, options = {}) {
      const pl = (players || []).map((p) => ({ id: String(p.id), name: String(p.name || '?'), color: p.color || '#ffffff' }));
      const n = pl.length;
      const local = !!options.local;
      const guessMs = pickOne(options.guess, [20, 30, 45], 30) * 1000;
      const custom = (Array.isArray(options.custom) ? options.custom : []).map(cleanText).filter(Boolean);
      const pool = [...new Set([...(getPool() || []), ...custom].map(cleanText).filter(Boolean))];
      const deck = shuffled(pool.length ? pool : ['Mystery doodle'], rng);
      const dealt = {};
      (local ? pl.slice(0, 1) : pl).forEach((p, i) => { dealt[p.id] = deck[i % deck.length]; });
      return {
        gid: Math.floor(rng() * 2176782336).toString(36) || 'g0',
        local,
        phase: n ? (local ? 'play' : 'ready') : 'done',
        pl,
        n,
        rounds: roundsFor(n),
        round: 0,
        deadline: null,
        drawMs: pickOne(options.draw, [45, 60, 90], 60) * 1000,
        guessMs,
        writeMs: guessMs + WRITE_EXTRA_MS,
        start: options.start === 'own' ? 'own' : 'random',
        host: options.host && pl.some((p) => p.id === options.host) ? options.host : (pl[0]?.id ?? null),
        dealt,
        chains: (local ? pl.slice(0, 1) : pl).map((p) => ({ owner: p.id, steps: [] })),
        rv: null,
      };
    },

    reduce(state, action) {
      if (!state || !action) return state;
      const { from, type, at } = action;
      const payload = action.payload && typeof action.payload === 'object' ? action.payload : {};
      if (typeof at !== 'number' || !Number.isFinite(at)) return state;
      if (seatOf(state, from) < 0) return state;

      if (type === 'begin') {
        if (!state.local || state.phase !== 'play' || state.deadline != null) return state;
        if (payload.r !== state.round || workerOf(state, 0, state.round) !== from) return state;
        return { ...state, deadline: at + durFor(state, state.round) };
      }

      if (type === 'submit') {
        if (state.phase !== 'play' || state.deadline == null) return state;
        if (payload.r !== state.round || payload.kind !== kindOf(state.round)) return state;
        if (at > state.deadline + GRACE_MS) return state;
        const c = chainOf(state, from);
        if (c < 0 || steps(state.chains[c]).length > state.round) return state;
        const step = makeStep(payload.kind, from, payload);
        if (!step) return state;
        const next = setStep(state, c, state.round, step);
        if (next.chains.every((ch) => steps(ch).length > next.round)) return advance(next, at);
        return next;
      }

      if (type === 'next' || type === 'skipChain' || type === 'prevChain') {
        if (state.phase !== 'reveal') return state;
        if (!state.local && from !== state.host) return state;
        const { c, s } = state.rv;
        if (Number.isInteger(payload.c) && payload.c !== c) return state; // stale double tap
        if (Number.isInteger(payload.s) && payload.s !== s) return state;
        const len = steps(state.chains[c]).length;
        const last = state.chains.length - 1;
        if (type === 'next') {
          if (s < len - 1) return { ...state, rv: { c, s: s + 1 } };
          if (c < last) return { ...state, rv: { c: c + 1, s: 0 } };
          return { ...state, phase: 'done', rv: null };
        }
        if (type === 'skipChain') {
          if (c < last) return { ...state, rv: { c: c + 1, s: 0 } };
          return { ...state, phase: 'done', rv: null };
        }
        if (c > 0) return { ...state, rv: { c: c - 1, s: steps(state.chains[c - 1]).length - 1 } };
        return state;
      }
      return state;
    },

    tick(state, now) {
      if (!state) return state;
      if (state.phase === 'ready') return { ...state, phase: 'play', deadline: now + durFor(state, 0) };
      if (state.phase === 'play' && state.deadline != null && now > state.deadline + GRACE_MS) return advance(state, now);
      return state;
    },

    publicView(state) {
      if (!state) return null;
      const base = { gid: state.gid, phase: state.phase, local: state.local, pl: state.pl, rounds: state.rounds, n: state.chains.length, start: state.start };
      if (state.phase === 'play') {
        const v = { ...base, round: state.round, kind: kindOf(state.round), deadline: state.deadline ?? 0, done: submittedIds(state) };
        if (state.local) v.worker = workerOf(state, 0, state.round);
        return v;
      }
      if (state.phase === 'reveal') {
        const { c, s } = state.rv;
        const ch = state.chains[c];
        return { ...base, c, s, len: steps(ch).length, chain: { owner: ch.owner, steps: steps(ch).slice(0, s + 1).map(publicStep) } };
      }
      if (state.phase === 'done') {
        return { ...base, sum: state.chains.map((ch) => ({ owner: ch.owner, first: steps(ch)[0]?.t || '', last: lastText(ch) })) };
      }
      return base;
    },

    privateView(state, playerId) {
      if (!state || state.phase !== 'play') return null;
      const c = chainOf(state, playerId);
      if (c < 0) return null;
      const r = state.round;
      const kind = kindOf(r);
      const submitted = steps(state.chains[c]).length > r;
      const v = { gid: state.gid, r, rounds: state.rounds, kind, deadline: state.deadline ?? 0, submitted };
      if (submitted) return v;
      if (kind === 'write') v.dealt = state.dealt[playerId] || '';
      else v.prev = prevFor(state, c, r) || { none: true };
      return v;
    },
  };
}

export const engine = makeEngine();
export default engine;
