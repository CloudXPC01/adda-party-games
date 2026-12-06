// Imposter: pure rules. No DOM. Used on the host phone (online) or in memory (one phone).
import { CATEGORIES } from './data.js';

export const VOTE_MS = 75000;

export const norm = (s) => String(s ?? '').toLowerCase().replace(/[^a-z0-9]+/g, '');

function shuffled(arr, rng) {
  const a = arr.slice();
  for (let i = a.length - 1; i > 0; i--) {
    const j = Math.floor(rng() * (i + 1));
    [a[i], a[j]] = [a[j], a[i]];
  }
  return a;
}

export function imposterCount(n, wanted) {
  return wanted === 2 && n >= 6 ? 2 : 1;
}

/** Pick a category and a word that has not been used yet. */
export function pickWord(used, rng = Math.random) {
  const pool = [];
  for (const c of CATEGORIES) for (const w of c.words) if (!used.includes(`${c.id}:${w}`)) pool.push({ c, w });
  const all = pool.length ? pool : CATEGORIES.flatMap((c) => c.words.map((w) => ({ c, w })));
  const it = all[Math.floor(rng() * all.length)];
  return { category: it.c, word: it.w, resetUsed: !pool.length };
}

export function init(players, options = {}, rng = Math.random) {
  const ids = players.map((p) => p.id);
  const n = ids.length;
  const count = imposterCount(n, Number(options.imposters) || 1);
  const imposters = shuffled(ids, rng).slice(0, count);
  const used = Array.isArray(options.used) ? options.used.slice() : [];
  const { category, word, resetUsed } = pickWord(used, rng);
  if (resetUsed) used.length = 0;
  used.push(`${category.id}:${word}`);
  const minutes = [2, 3, 5].includes(Number(options.minutes)) ? Number(options.minutes) : 3;
  // guess options: the word plus 5 others from the same category
  const others = shuffled(category.words.filter((w) => w !== word), rng).slice(0, 5);
  return {
    phase: 'reveal',
    round: (options.round || 0) + 1,
    players: players.map((p) => ({ id: p.id, name: p.name })),
    options: { imposters: count, minutes, hint: options.hint !== false },
    word,
    categoryId: category.id,
    category: category.name,
    imposters,
    order: shuffled(ids, rng),
    ready: {},
    callVote: {},
    talkEndsAt: null,
    voteEndsAt: null,
    votes: {},
    caught: null,
    guessChoices: shuffled([word, ...others], rng),
    guess: null,
    result: null,
    used,
  };
}

export function tally(votes) {
  const t = {};
  for (const target of Object.values(votes || {})) if (target) t[target] = (t[target] || 0) + 1;
  return t;
}

/** Who got the most votes? null on a tie or no votes. */
export function topVoted(votes) {
  const t = tally(votes);
  let best = 0; let ids = [];
  for (const [id, c] of Object.entries(t)) {
    if (c > best) { best = c; ids = [id]; } else if (c === best) ids.push(id);
  }
  return ids.length === 1 ? ids[0] : null;
}

function finish(state, patch) {
  const imposterWin = patch.imposterWin;
  return {
    ...state,
    ...patch.state,
    phase: 'result',
    result: {
      imposterWin,
      reason: patch.reason,
      caught: state.caught,
      guess: patch.guess ?? null,
      tally: tally(state.votes),
    },
  };
}

function resolveVote(state, target) {
  const s = { ...state, caught: target };
  if (target && state.imposters.includes(target)) {
    return { ...s, phase: 'guess', voteEndsAt: null };
  }
  return finish(s, { imposterWin: true, reason: target ? 'wrong' : 'tie' });
}

function startVote(state, at) {
  return { ...state, phase: 'vote', voteEndsAt: at + VOTE_MS, talkEndsAt: state.talkEndsAt };
}

export function reduce(state, action) {
  const { from, type, payload, at } = action;
  const ids = state.players.map((p) => p.id);
  if (type === 'again') {
    if (from !== ids[0] || state.phase !== 'result') return state;
    return init(state.players, { ...state.options, used: state.used, round: state.round }, Math.random);
  }
  if (!ids.includes(from)) return state;

  switch (state.phase) {
    case 'reveal': {
      if (type !== 'ready') return state;
      const ready = { ...state.ready, [from]: true };
      if (ids.every((id) => ready[id])) {
        return { ...state, ready, phase: 'talk', talkEndsAt: at + state.options.minutes * 60000 };
      }
      return { ...state, ready };
    }
    case 'talk': {
      if (type === 'forceVote' && from === ids[0]) return startVote(state, at);
      if (type === 'callVote') {
        const callVote = { ...state.callVote, [from]: true };
        if (Object.keys(callVote).length > ids.length / 2) return startVote({ ...state, callVote }, at);
        return { ...state, callVote };
      }
      return state;
    }
    case 'vote': {
      if (type === 'vote') {
        const target = payload?.target;
        if (state.votes[from] || from === target || !ids.includes(target)) return state;
        const votes = { ...state.votes, [from]: target };
        const next = { ...state, votes };
        if (ids.every((id) => votes[id])) return resolveVote(next, topVoted(votes));
        return next;
      }
      if (type === 'decide' && from === ids[0]) {
        const target = payload?.target;
        if (!ids.includes(target)) return state;
        return resolveVote({ ...state, votes: { [from]: target } }, target);
      }
      return state;
    }
    case 'guess': {
      if (type !== 'guess' || from !== state.caught) return state;
      const text = String(payload?.text ?? '').slice(0, 60);
      const right = norm(text) === norm(state.word) && norm(text) !== '';
      return finish({ ...state, guess: text }, { imposterWin: right, reason: right ? 'stolen' : 'caught', guess: text });
    }
    default:
      return state;
  }
}

export function tick(state, now) {
  if (state.phase === 'talk' && state.talkEndsAt && now >= state.talkEndsAt) return startVote(state, now);
  if (state.phase === 'vote' && state.voteEndsAt && now >= state.voteEndsAt) {
    return resolveVote(state, topVoted(state.votes));
  }
  return state;
}

export function publicView(state) {
  const base = {
    phase: state.phase,
    round: state.round,
    category: state.options.hint ? state.category : null,
    imposterCount: state.imposters.length,
    minutes: state.options.minutes,
    order: state.order,
    readyIds: Object.keys(state.ready),
    callVoteIds: Object.keys(state.callVote),
    talkEndsAt: state.talkEndsAt,
    voteEndsAt: state.voteEndsAt,
    votedIds: Object.keys(state.votes),
  };
  if (state.phase === 'guess') {
    return { ...base, caught: state.caught, guessChoices: state.guessChoices };
  }
  if (state.phase === 'result') {
    return {
      ...base,
      caught: state.caught,
      word: state.word,
      categoryName: state.category,
      imposters: state.imposters,
      votes: state.votes,
      result: state.result,
    };
  }
  return base;
}

export function privateView(state, playerId) {
  if (!state.players.some((p) => p.id === playerId)) return null;
  const isImp = state.imposters.includes(playerId);
  return {
    role: isImp ? 'imposter' : 'crew',
    word: isImp ? null : state.word,
    category: isImp ? (state.options.hint ? state.category : null) : state.category,
    partners: isImp ? state.imposters.filter((id) => id !== playerId) : [],
    round: state.round,
  };
}

export default { init, reduce, tick, publicView, privateView };
