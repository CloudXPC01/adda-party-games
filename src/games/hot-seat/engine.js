// Hot Seat, own phones. Pure: no DOM, no clock of its own (time comes from action.at and tick(now)).
// Each round one player sits in the hot seat and secretly picks their true answer to a 4-option question.
// Everyone else guesses it. Reveal: +1 per right guesser, and the hot-seat player gets +1 per right guesser.
import { QUESTIONS } from './data.js';

export const PICK_MS = 25000;
export const REVEAL_MS = 9000;
export const MAX_SKIPS_BUFFER = 6;

function shuffle(arr, rng) {
  const a = arr.slice();
  for (let i = a.length - 1; i > 0; i--) {
    const j = Math.floor(rng() * (i + 1));
    [a[i], a[j]] = [a[j], a[i]];
  }
  return a;
}

const seatOf = (state) => state.pl[state.round % state.pl.length];
const guessersOf = (state) => state.pl.filter((p) => p.id !== seatOf(state).id);

function everyoneIn(state) {
  if (state.pick == null) return false;
  return guessersOf(state).every((p) => p.id in state.guesses);
}

function toReveal(state, at) {
  const seat = seatOf(state);
  const right = state.pick == null ? [] : guessersOf(state).filter((p) => state.guesses[p.id] === state.pick).map((p) => p.id);
  const hits = { ...state.hits };
  const gain = { ...state.gain };
  for (const id of right) hits[id] = (hits[id] || 0) + 1;
  gain[seat.id] = (gain[seat.id] || 0) + right.length;
  const last = state.round + 1 >= state.total;
  return {
    ...state, phase: 'reveal', endsAt: null, hits, gain,
    reveal: { seatId: seat.id, pick: state.pick, guesses: state.guesses, right, snoozed: state.pick == null },
    nextAt: at + REVEAL_MS, last,
  };
}

function advance(state) {
  if (state.last) return { ...state, phase: 'done', endsAt: null, nextAt: null, pick: null, guesses: {}, reveal: null };
  return { ...state, phase: 'pick', round: state.round + 1, pick: null, guesses: {}, reveal: null, endsAt: null, nextAt: null, last: false };
}

export function scoreOf(state, id) { return (state.hits[id] || 0) + (state.gain[id] || 0); }

/** Awards for the final screen. Each is { ids, n } or null when nobody earned any. */
export function awardsFor(pl, hits, gain) {
  const best = (map) => {
    const max = Math.max(0, ...pl.map((p) => map[p.id] || 0));
    if (max <= 0) return null;
    return { ids: pl.filter((p) => (map[p.id] || 0) === max).map((p) => p.id), n: max };
  };
  return { openBook: best(gain), mindReader: best(hits) };
}

export function makeEngine({ rng = Math.random, pool = QUESTIONS } = {}) {
  return {
    init(players, options = {}) {
      const pl = (players || []).map((p) => ({ id: p.id, name: p.name, color: p.color }));
      const laps = Math.floor(Number(options.rounds));
      const lapN = laps >= 1 && laps <= 5 ? laps : 1;
      const secs = Number(options.timer);
      const pickMs = (secs >= 5 && secs <= 120 ? secs : PICK_MS / 1000) * 1000;
      const total = Math.max(1, pl.length) * lapN;
      const base = Array.isArray(options.deck) && options.deck.length ? options.deck : shuffle(pool, rng);
      const deck = base.slice(0, total + MAX_SKIPS_BUFFER);
      return {
        phase: 'pick', round: 0, total, deck, pl, hostId: options.hostId || null, pickMs,
        pick: null, guesses: {}, endsAt: null, nextAt: null, reveal: null, last: false,
        hits: {}, gain: {}, played: 0,
      };
    },

    reduce(state, action) {
      if (!action || !state) return state;
      const { from, type, payload, at } = action;
      if (typeof at !== 'number' || !Number.isFinite(at)) return state;
      const host = from === state.hostId;

      if (type === 'pick') {
        if (state.phase !== 'pick' || state.pick != null || from !== seatOf(state).id) return state;
        const i = payload && payload.i;
        if (!Number.isInteger(i) || i < 0 || i > 3) return state;
        if (state.endsAt != null && at > state.endsAt) return state;
        const next = { ...state, pick: i };
        return everyoneIn(next) ? toReveal(next, at) : next;
      }
      if (type === 'guess') {
        if (state.phase !== 'pick' || from === seatOf(state).id || from in state.guesses) return state;
        if (!state.pl.some((p) => p.id === from)) return state;
        const i = payload && payload.i;
        if (!Number.isInteger(i) || i < 0 || i > 3) return state;
        if (state.endsAt != null && at > state.endsAt) return state;
        const next = { ...state, guesses: { ...state.guesses, [from]: i } };
        return everyoneIn(next) ? toReveal(next, at) : next;
      }
      if (type === 'close') {
        if (state.phase !== 'pick' || !host) return state;
        return toReveal(state, at);
      }
      if (type === 'skip') {
        if (state.phase !== 'pick' || !host || state.round + 1 >= state.deck.length) return state;
        const deck = state.deck.slice();
        const [cur] = deck.splice(state.round, 1);
        deck.push(cur);
        return { ...state, deck, pick: null, guesses: {}, endsAt: null };
      }
      if (type === 'next') {
        if (state.phase !== 'reveal' || !host) return state;
        return advance(state);
      }
      if (type === 'finish') {
        if (state.phase === 'done' || !host) return state;
        return { ...state, phase: 'done', endsAt: null, nextAt: null, pick: null, guesses: {}, reveal: null, ended: 'early' };
      }
      return state;
    },

    tick(state, now) {
      if (!state) return state;
      if (state.phase === 'pick') {
        if (state.endsAt == null) return { ...state, endsAt: now + state.pickMs };
        if (now >= state.endsAt) return toReveal(state, state.endsAt);
      }
      if (state.phase === 'reveal' && state.nextAt != null && now >= state.nextAt) return advance(state);
      return state;
    },

    publicView(state) {
      if (!state) return null;
      const players = state.pl.map((p) => ({ id: p.id, name: p.name, color: p.color, score: scoreOf(state, p.id) }));
      const base = { phase: state.phase, round: state.round, total: state.total, players, hostId: state.hostId };
      const seat = seatOf(state);
      const cur = state.deck[state.round];
      if (state.phase === 'pick') {
        const answered = Object.keys(state.guesses);
        if (state.pick != null) answered.push(seat.id);
        return {
          ...base, seatId: seat.id, q: cur.q, o: cur.o, answered, endsAt: state.endsAt, pickMs: state.pickMs,
          canSkip: state.round + 1 < state.deck.length,
        };
      }
      if (state.phase === 'reveal') {
        return { ...base, seatId: seat.id, q: cur.q, o: cur.o, reveal: state.reveal, nextAt: state.nextAt, last: state.last };
      }
      const rank = state.pl
        .map((p) => ({ id: p.id, score: scoreOf(state, p.id), hits: state.hits[p.id] || 0, gain: state.gain[p.id] || 0 }))
        .sort((a, b) => b.score - a.score || b.hits - a.hits);
      const top = rank.length ? rank[0].score : 0;
      const winners = rank.filter((r) => r.score === top).map((r) => r.id);
      return {
        ...base, rank, winners, awards: awardsFor(state.pl, state.hits, state.gain),
        ended: state.ended || null, rounds: state.round + (state.ended === 'early' ? 0 : 1),
      };
    },

    privateView(state, playerId) {
      if (!state || state.phase !== 'pick') return null;
      if (playerId === seatOf(state).id) return { seat: true, pick: state.pick };
      return { seat: false, guess: state.guesses[playerId] ?? null };
    },
  };
}

export const engine = makeEngine();
export default engine;
