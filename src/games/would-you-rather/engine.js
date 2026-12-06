// Would You Rather rules. Pure: no DOM, no clock of its own.
//   online (own phones): everyone picks A or B secretly; the reveal shows the split and who picked what.
//   manual (one phone):  show of hands, someone enters how many hands went up for A ('tally').
// The smaller side has to defend its pick. Stats track who agreed with the group.
import { PAIRS } from './data.js';

export const PICK_MS = 30000;
export const DEFEND_MS = 20000;
export const CALM_MS = 6000;

function weightedSample(items, n, weightOf, rng) {
  const bag = items.slice();
  const out = [];
  while (out.length < n && bag.length) {
    let total = 0;
    for (const it of bag) total += weightOf(it);
    let r = rng() * total;
    let k = 0;
    for (; k < bag.length - 1; k++) { r -= weightOf(bag[k]); if (r < 0) break; }
    out.push(bag[k]);
    bag.splice(k, 1);
  }
  return out;
}

/** Pairs at the chosen heat weigh 4, lower heat 1, custom 6. Unused first. count 0 = endless (everything). */
export function buildDeck(pool, { heat = 2, count = 10, used = [], custom = [], rng = Math.random } = {}) {
  const extra = (custom || []).map((c, i) => ({ id: `c:${i}:${String(c.a).slice(0, 8)}`, level: heat, a: String(c.a), b: String(c.b), custom: true }));
  const fits = [...pool.filter((p) => p.level <= heat), ...extra];
  const usedSet = new Set(used || []);
  const weight = (p) => (p.custom ? 6 : p.level === heat ? 4 : 1);
  const want = count > 0 ? Math.min(count, fits.length) : fits.length;
  const first = weightedSample(fits.filter((p) => !usedSet.has(p.id)), want, weight, rng);
  const rest = first.length < want ? weightedSample(fits.filter((p) => usedSet.has(p.id)), want - first.length, weight, rng) : [];
  return [...first, ...rest].map((p) => ({ id: p.id, level: p.level, a: p.a, b: p.b }));
}

/** Parses a custom card "Option one | Option two" (also accepts " or "). Returns {a,b} or null. */
export function parsePair(text) {
  const t = String(text || '');
  const parts = t.includes('|') ? t.split('|') : t.split(/\s+or\s+/i);
  if (parts.length < 2) return null;
  const a = parts[0].trim(); const b = parts.slice(1).join(' or ').trim();
  return a && b ? { a, b } : null;
}

/** Splits picks into {a, b}, and finds the smaller side (null on a tie, or when one side is empty). */
export function split(picks) {
  let a = 0; let b = 0;
  for (const v of Object.values(picks || {})) { if (v === 'a') a++; else if (v === 'b') b++; }
  return { a, b, minority: minorityOf(a, b) };
}
export function minorityOf(a, b) {
  if (a === b || a === 0 || b === 0) return null;
  return a < b ? 'a' : 'b';
}

function toReveal(state, at, manualCounts) {
  let a; let b; let picks = {};
  if (manualCounts) { a = manualCounts.a; b = manualCounts.b; } else { ({ a, b } = split(state.picks)); picks = { ...state.picks }; }
  const minority = minorityOf(a, b);
  const defenders = minority ? Object.keys(picks).filter((id) => picks[id] === minority) : [];
  const stats = { ...state.stats };
  if (!manualCounts) {
    for (const id of Object.keys(picks)) {
      const s = { ...(stats[id] || { agree: 0, minor: 0, played: 0 }) };
      s.played += 1;
      if (minority) { if (picks[id] === minority) s.minor += 1; else s.agree += 1; }
      stats[id] = s;
    }
  }
  const reveal = { a, b, minority, picks, defenders };
  const calm = !minority;
  return {
    ...state, phase: 'reveal', stats, result: reveal,
    log: [...state.log, { a: state.deck[state.round].a, b: state.deck[state.round].b, na: a, nb: b }],
    nextAt: state.manual ? null : at + (calm ? CALM_MS : state.defendMs), endsAt: null,
  };
}

function advance(state) {
  if (state.round + 1 >= state.deck.length) return { ...state, phase: 'done', picks: {}, endsAt: null, nextAt: null };
  return { ...state, phase: 'pick', round: state.round + 1, picks: {}, result: null, endsAt: null, nextAt: null };
}

export function makeEngine({ rng = Math.random, pool = PAIRS } = {}) {
  return {
    init(players, options = {}) {
      const pl = (players || []).map((p) => ({ id: p.id, name: p.name, color: p.color }));
      const heat = Number(options.heat) || 2;
      const rounds = Number(options.rounds ?? 10);
      const deck = Array.isArray(options.deck) && options.deck.length
        ? options.deck
        : buildDeck(pool, { heat, count: rounds, used: options.used, custom: options.custom, rng });
      const stats = {};
      for (const p of pl) stats[p.id] = { agree: 0, minor: 0, played: 0 };
      return {
        phase: 'pick', round: 0, deck, pl, stats, log: [],
        manual: !!options.manual, endless: rounds === 0, hostId: options.hostId || null,
        pickMs: (Number(options.pickSec) || PICK_MS / 1000) * 1000,
        defendMs: (Number(options.defendSec) || DEFEND_MS / 1000) * 1000,
        picks: {}, endsAt: null, nextAt: null, result: null,
      };
    },

    reduce(state, action) {
      if (!action || !state) return state;
      const { from, type, payload, at } = action;
      if (typeof at !== 'number' || !Number.isFinite(at)) return state;
      const ids = state.pl.map((p) => p.id);

      if (type === 'pick') {
        if (state.phase !== 'pick' || state.manual) return state;
        if (!ids.includes(from) || from in state.picks) return state;
        const side = payload && payload.side;
        if (side !== 'a' && side !== 'b') return state;
        if (state.endsAt != null && at > state.endsAt) return state;
        const next = { ...state, picks: { ...state.picks, [from]: side } };
        if (ids.every((id) => id in next.picks)) return toReveal(next, at);
        return next;
      }

      if (type === 'tally') {
        if (state.phase !== 'pick' || !state.manual) return state;
        const a = payload && payload.a;
        if (!Number.isInteger(a) || a < 0 || a > ids.length) return state;
        return toReveal(state, at, { a, b: ids.length - a });
      }

      if (type === 'next') {
        if (state.phase !== 'reveal') return state;
        if (!state.manual) {
          const r = state.result;
          const ok = from === state.hostId || (r.defenders || []).includes(from) || (!r.minority && ids.includes(from));
          if (!ok) return state;
        }
        return advance(state);
      }

      if (type === 'finish') {
        if (state.phase === 'done') return state;
        if (!state.manual && from !== state.hostId) return state;
        return { ...state, phase: 'done', picks: {}, endsAt: null, nextAt: null };
      }
      return state;
    },

    tick(state, now) {
      if (!state || state.manual) return state;
      if (state.phase === 'pick') {
        if (state.endsAt == null) return { ...state, endsAt: now + state.pickMs };
        if (now >= state.endsAt) return toReveal(state, state.endsAt);
      }
      if (state.phase === 'reveal' && state.nextAt != null && now >= state.nextAt) return advance(state);
      return state;
    },

    publicView(state) {
      if (!state) return null;
      const base = {
        phase: state.phase, round: state.round, total: state.deck.length, endless: state.endless,
        players: state.pl, manual: state.manual, hostId: state.hostId,
      };
      const cur = state.deck[state.round];
      if (state.phase === 'pick') return { ...base, a: cur.a, b: cur.b, level: cur.level, answered: Object.keys(state.picks), endsAt: state.endsAt, pickMs: state.pickMs };
      if (state.phase === 'reveal') return { ...base, a: cur.a, b: cur.b, level: cur.level, result: state.result, nextAt: state.nextAt, defendMs: state.defendMs };
      return { ...base, stats: state.stats, log: state.log };
    },

    privateView(state, playerId) {
      if (!state || state.phase !== 'pick') return null;
      return { pick: state.picks[playerId] ?? null };
    },
  };
}

/** Final-screen awards from stats (online): highest agree rate, most lone-wolf rounds. Null when there is nothing to say. */
export function titles(players, stats) {
  const rows = players.map((p) => {
    const s = stats[p.id] || { agree: 0, minor: 0, played: 0 };
    const decided = s.agree + s.minor;
    return { p, ...s, rate: decided ? s.agree / decided : 0, decided };
  });
  const decided = rows.filter((r) => r.decided > 0);
  if (!decided.length) return { rows, hive: [], wolf: [] };
  const bestRate = Math.max(...decided.map((r) => r.rate));
  const hive = decided.filter((r) => r.rate === bestRate).map((r) => r.p.id);
  const mostMinor = Math.max(...decided.map((r) => r.minor));
  const wolf = mostMinor > 0 ? decided.filter((r) => r.minor === mostMinor).map((r) => r.p.id) : [];
  return { rows, hive, wolf };
}

export const engine = makeEngine();
export default engine;
