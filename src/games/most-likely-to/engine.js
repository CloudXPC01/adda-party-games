// Most Likely To rules. Pure: no DOM, no clock of its own (every time comes from the caller).
// Online: the host runs this and writes publicView / privateView. Local: the same engine runs on the one phone.
//   manual + point : "Point on 3", one tap picks the winner(s)      (action 'decide')
//   manual         : pass-the-phone secret votes                    (action 'vote' from each player)
//   neither        : own phones, secret votes, timer, auto-advance
import { PROMPTS } from './data.js';

export const VOTE_MS = 40000;
export const REVEAL_MS = 7500;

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

/**
 * Picks the prompts for a game. Prompts at the chosen heat weigh 4, lower heat 1, custom 6.
 * Unused prompts come first; only when those run out are used ones recycled.
 * count 0 = endless (everything available, shuffled).
 */
export function buildDeck(pool, { heat = 2, count = 10, used = [], custom = [], rng = Math.random } = {}) {
  const extra = (custom || []).map((text, i) => ({ id: `c:${i}:${String(text).slice(0, 12)}`, level: heat, text: String(text), custom: true }));
  const fits = [...pool.filter((p) => p.level <= heat), ...extra];
  const usedSet = new Set(used || []);
  const weight = (p) => (p.custom ? 6 : p.level === heat ? 4 : 1);
  const want = count > 0 ? Math.min(count, fits.length) : fits.length;
  const fresh = fits.filter((p) => !usedSet.has(p.id));
  const stale = fits.filter((p) => usedSet.has(p.id));
  const first = weightedSample(fresh, want, weight, rng);
  const rest = first.length < want ? weightedSample(stale, want - first.length, weight, rng) : [];
  return [...first, ...rest].map((p) => ({ id: p.id, level: p.level, text: p.text }));
}

export function tally(votes, ids) {
  const counts = {};
  for (const id of ids) counts[id] = 0;
  for (const target of Object.values(votes || {})) if (target in counts) counts[target] += 1;
  return counts;
}

export function winnersOf(counts) {
  const max = Math.max(0, ...Object.values(counts));
  if (max < 1) return [];
  return Object.keys(counts).filter((id) => counts[id] === max);
}

function toReveal(state, at, forced) {
  const ids = state.pl.map((p) => p.id);
  const counts = forced ? {} : tally(state.votes, ids);
  const winners = forced || winnersOf(counts);
  const awards = { ...state.awards };
  const text = state.deck[state.round].text;
  for (const id of winners) awards[id] = [...(awards[id] || []), text];
  return {
    ...state, phase: 'reveal', awards,
    result: { winners, counts, voted: Object.keys(state.votes).length },
    nextAt: state.manual ? null : at + REVEAL_MS, endsAt: null,
  };
}

function advance(state) {
  if (state.round + 1 >= state.deck.length) return { ...state, phase: 'done', votes: {}, endsAt: null, nextAt: null };
  return { ...state, phase: 'vote', round: state.round + 1, votes: {}, result: null, endsAt: null, nextAt: null };
}

export function makeEngine({ rng = Math.random, pool = PROMPTS } = {}) {
  return {
    init(players, options = {}) {
      const pl = (players || []).map((p) => ({ id: p.id, name: p.name, color: p.color }));
      const heat = Number(options.heat) || 2;
      const rounds = Number(options.rounds ?? 10);
      const deck = Array.isArray(options.deck) && options.deck.length
        ? options.deck
        : buildDeck(pool, { heat, count: rounds, used: options.used, custom: options.custom, rng });
      const awards = {};
      for (const p of pl) awards[p.id] = [];
      return {
        phase: 'vote', round: 0, deck, pl, awards,
        selfVote: options.selfVote === true,
        manual: !!options.manual,
        point: !!options.manual && options.localMode !== 'secret',
        endless: rounds === 0,
        hostId: options.hostId || null,
        voteMs: (Number(options.voteSec) || VOTE_MS / 1000) * 1000,
        votes: {}, endsAt: null, nextAt: null, result: null,
      };
    },

    reduce(state, action) {
      if (!action || !state) return state;
      const { from, type, payload, at } = action;
      if (typeof at !== 'number' || !Number.isFinite(at)) return state;
      const ids = state.pl.map((p) => p.id);
      const isMember = (id) => ids.includes(id);

      if (type === 'vote') {
        if (state.phase !== 'vote' || state.point) return state;
        if (!isMember(from) || from in state.votes) return state;
        const target = payload && payload.target;
        if (!isMember(target)) return state;
        if (target === from && !state.selfVote) return state;
        if (state.endsAt != null && at > state.endsAt) return state;
        const next = { ...state, votes: { ...state.votes, [from]: target } };
        if (ids.every((id) => id in next.votes)) return toReveal(next, at);
        return next;
      }

      if (type === 'decide') {
        if (state.phase !== 'vote' || !state.point) return state;
        const raw = payload && Array.isArray(payload.winners) ? payload.winners : [];
        const winners = [...new Set(raw.filter(isMember))];
        return toReveal(state, at, winners);
      }

      if (type === 'swap') {
        if (state.phase !== 'vote' || !state.manual || state.round + 1 >= state.deck.length) return state;
        const deck = state.deck.slice();
        const [cur] = deck.splice(state.round, 1);
        deck.push(cur);
        return { ...state, deck, votes: {} };
      }

      if (type === 'next') {
        if (state.phase !== 'reveal') return state;
        if (!state.manual && from !== state.hostId) return state;
        return advance(state);
      }

      if (type === 'finish') {
        if (state.phase === 'done') return state;
        if (!state.manual && from !== state.hostId) return state;
        return { ...state, phase: 'done', votes: {}, endsAt: null, nextAt: null };
      }
      return state;
    },

    tick(state, now) {
      if (!state || state.manual) return state;
      if (state.phase === 'vote') {
        if (state.endsAt == null) return { ...state, endsAt: now + state.voteMs };
        if (now >= state.endsAt) return toReveal(state, state.endsAt);
      }
      if (state.phase === 'reveal' && state.nextAt != null && now >= state.nextAt) return advance(state);
      return state;
    },

    publicView(state) {
      if (!state) return null;
      const base = {
        phase: state.phase, round: state.round, total: state.deck.length, endless: state.endless,
        players: state.pl, selfVote: state.selfVote, manual: state.manual, point: state.point, hostId: state.hostId,
      };
      if (state.phase === 'vote') {
        return { ...base, prompt: state.deck[state.round].text, level: state.deck[state.round].level, voted: Object.keys(state.votes), endsAt: state.endsAt, voteMs: state.voteMs };
      }
      if (state.phase === 'reveal') {
        const awardN = {};
        for (const p of state.pl) awardN[p.id] = (state.awards[p.id] || []).length;
        return { ...base, prompt: state.deck[state.round].text, level: state.deck[state.round].level, result: state.result, nextAt: state.nextAt, awardN };
      }
      return { ...base, awards: state.awards };
    },

    privateView(state, playerId) {
      if (!state || state.phase !== 'vote') return null;
      return { vote: state.votes[playerId] ?? null };
    },
  };
}

export const engine = makeEngine();
export default engine;
