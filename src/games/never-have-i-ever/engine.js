// Never Have I Ever rules (one phone). Pure: no DOM, no clock.
// Everyone starts with N fingers. Each round, the players who HAVE done it lose one. At 0 you are out.
// Last one standing wins; if the prompts run out, most fingers wins. Every round is logged so it can be undone.
import { PROMPTS } from './data.js';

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

/** Whole shuffled deck at this heat (own heat weighs 4, lower 1, custom 6). Unused prompts first, used ones last. */
export function buildDeck(pool, { heat = 2, used = [], custom = [], rng = Math.random } = {}) {
  const extra = (custom || []).map((text, i) => ({ id: `c:${i}:${String(text).slice(0, 12)}`, level: heat, text: String(text), custom: true }));
  const fits = [...pool.filter((p) => p.level <= heat), ...extra];
  const usedSet = new Set(used || []);
  const weight = (p) => (p.custom ? 6 : p.level === heat ? 4 : 1);
  const fresh = weightedSample(fits.filter((p) => !usedSet.has(p.id)), fits.length, weight, rng);
  const stale = weightedSample(fits.filter((p) => usedSet.has(p.id)), fits.length, weight, rng);
  return [...fresh, ...stale].map((p) => ({ id: p.id, level: p.level, text: p.text }));
}

/** Replays the log: { lives: {id: n}, outAt: {id: roundIndex} } */
export function replay(pl, fingers, log) {
  const lives = {}; const outAt = {};
  for (const p of pl) lives[p.id] = fingers;
  log.forEach((entry, i) => {
    for (const id of entry.losers) {
      if (lives[id] > 0) { lives[id] -= 1; if (lives[id] === 0) outAt[id] = i; }
    }
  });
  return { lives, outAt };
}

/** Best first: more fingers, then went out later. */
export function standings(state) {
  const { lives, outAt } = replay(state.pl, state.fingers, state.log);
  return state.pl
    .map((p, n) => ({ ...p, n, lives: lives[p.id], outAt: outAt[p.id] ?? null }))
    .sort((a, b) => b.lives - a.lives || (b.outAt ?? Infinity) - (a.outAt ?? Infinity) || a.n - b.n);
}

export function aliveIds(state) {
  const { lives } = replay(state.pl, state.fingers, state.log);
  return state.pl.filter((p) => lives[p.id] > 0).map((p) => p.id);
}

function finish(state, reason, winners) {
  return { ...state, phase: 'done', reason, winners };
}

const topLives = (state) => {
  const { lives } = replay(state.pl, state.fingers, state.log);
  const max = Math.max(...state.pl.map((p) => lives[p.id]));
  return state.pl.filter((p) => lives[p.id] === max).map((p) => p.id);
};

export function makeEngine({ rng = Math.random, pool = PROMPTS } = {}) {
  return {
    init(players, options = {}) {
      const pl = (players || []).map((p) => ({ id: p.id, name: p.name, color: p.color }));
      const heat = Number(options.heat) || 2;
      const f = Math.floor(Number(options.fingers));
      const fingers = f >= 1 && f <= 10 ? f : 5;
      const deck = Array.isArray(options.deck) && options.deck.length
        ? options.deck
        : buildDeck(pool, { heat, used: options.used, custom: options.custom, rng });
      return { phase: 'play', round: 0, deck, pl, fingers, log: [], winners: [], reason: null };
    },

    reduce(state, action) {
      if (!action || !state) return state;
      const { type, payload } = action;

      if (type === 'confirm') {
        if (state.phase !== 'play') return state;
        const before = aliveIds(state);
        const raw = payload && Array.isArray(payload.losers) ? payload.losers : [];
        const losers = [...new Set(raw.filter((id) => before.includes(id)))];
        const next = { ...state, log: [...state.log, { losers }] };
        const alive = aliveIds(next);
        if (alive.length === 0) return finish({ ...next, round: next.log.length }, 'wipeout', before);
        if (alive.length === 1 && state.pl.length > 1) return finish({ ...next, round: next.log.length }, 'last', alive);
        if (next.log.length >= next.deck.length) return finish({ ...next, round: next.log.length }, 'prompts', topLives(next));
        return { ...next, round: next.log.length };
      }

      if (type === 'undo') {
        if (!state.log.length) return state;
        const log = state.log.slice(0, -1);
        return { ...state, phase: 'play', log, round: log.length, winners: [], reason: null };
      }

      if (type === 'skip') {
        if (state.phase !== 'play' || state.round + 1 >= state.deck.length) return state;
        const deck = state.deck.slice();
        const [cur] = deck.splice(state.round, 1);
        deck.push(cur);
        return { ...state, deck };
      }

      if (type === 'finish') {
        if (state.phase === 'done') return state;
        return finish(state, 'early', topLives(state));
      }
      return state;
    },
  };
}

export const engine = makeEngine();
export default engine;
