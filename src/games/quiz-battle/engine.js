// Quiz Battle rules. Pure: no DOM, no clock of its own (every time comes from the caller).
// Used by the host for online games and locally for solo practice.
import { packPool } from './data.js';

export const MAX_POINTS = 1000;
export const MIN_POINTS = 500;
export const REVEAL_MS = 6000;     // how long the answer + leaderboard stay up before the next question
export const FIRST_LEAD_MS = 3200; // "get ready" before question 1
export const NEXT_LEAD_MS = 700;   // short beat before each following question

/** 1000 at the start of the timer, linearly down to 500 at the end. */
export function scoreFor(elapsedMs, timerMs) {
  const f = Math.max(0, Math.min(1, elapsedMs / timerMs));
  return Math.round(MAX_POINTS - (MAX_POINTS - MIN_POINTS) * f);
}

function shuffled(arr, rng) {
  const a = arr.slice();
  for (let i = a.length - 1; i > 0; i--) {
    const j = Math.floor(rng() * (i + 1));
    [a[i], a[j]] = [a[j], a[i]];
  }
  return a;
}

/** Picks `count` questions and shuffles each one's options. Returns [{q, o:[4], c:correctIndex}]. */
export function buildQuestions(pool, count, rng = Math.random) {
  return shuffled(pool, rng).slice(0, count).map((item) => {
    const order = shuffled([0, 1, 2, 3], rng);
    return { q: item.q, o: order.map((k) => item.o[k]), c: order.indexOf(0) };
  });
}

const rankOf = (ids, scores) => {
  const sorted = ids.map((id, n) => ({ id, n, s: scores[id] || 0 })).sort((a, b) => b.s - a.s || a.n - b.n);
  const r = {};
  sorted.forEach((x, i) => { r[x.id] = i; });
  return r;
};

function toReveal(state, now) {
  const st = {};
  for (const p of state.pl) {
    const prevSt = state.st[p.id];
    const a = state.ans[p.id];
    const ok = !!a && a.i === state.qs[state.i].c;
    const streak = ok ? prevSt.streak + 1 : 0;
    st[p.id] = {
      score: prevSt.score + (a ? a.pts : 0),
      correct: prevSt.correct + (ok ? 1 : 0),
      streak,
      best: Math.max(prevSt.best, streak),
    };
  }
  return { ...state, phase: 'reveal', st, nextAt: now + REVEAL_MS };
}

function advance(state, now) {
  const prev = {};
  for (const p of state.pl) prev[p.id] = state.st[p.id].score;
  if (state.i + 1 >= state.total) return { ...state, phase: 'done', prev, ans: {}, startedAt: null, endsAt: null, nextAt: null };
  const startedAt = now + NEXT_LEAD_MS;
  return { ...state, phase: 'question', i: state.i + 1, prev, ans: {}, startedAt, endsAt: startedAt + state.timerMs, nextAt: null };
}

/**
 * makeEngine({ getPool, rng }) lets tests inject their own questions and randomness.
 * options: { pack, count, timer (seconds), manual (solo: tap Next), lead (ms before q1) }
 */
export function makeEngine({ getPool = packPool, rng = Math.random } = {}) {
  return {
    init(players, options = {}) {
      const pool = getPool(options.pack || 'mixed');
      const count = Math.min(Number(options.count) || 10, pool.length);
      const pl = (players || []).map((p) => ({ id: p.id, name: p.name, color: p.color }));
      const st = {}; const prev = {};
      for (const p of pl) { st[p.id] = { score: 0, correct: 0, streak: 0, best: 0 }; prev[p.id] = 0; }
      return {
        phase: 'ready', i: 0, total: count,
        timerMs: (Number(options.timer) || 15) * 1000,
        manual: !!options.manual,
        lead: options.lead ?? FIRST_LEAD_MS,
        qs: buildQuestions(pool, count, rng),
        pl, st, prev, ans: {},
        startedAt: null, endsAt: null, nextAt: null,
      };
    },

    reduce(state, action) {
      if (!action || !state) return state;
      const { from, type, payload, at } = action;
      if (typeof at !== 'number' || !Number.isFinite(at)) return state;

      if (type === 'answer') {
        if (state.phase !== 'question') return state;
        if (!state.st[from]) return state;                // joined after the game began
        if (state.ans[from]) return state;                // first answer only
        const i = payload && payload.i;
        if (!Number.isInteger(i) || i < 0 || i > 3) return state;
        if (at < state.startedAt || at > state.endsAt) return state; // too early or late
        const pts = i === state.qs[state.i].c ? scoreFor(at - state.startedAt, state.timerMs) : 0;
        const next = { ...state, ans: { ...state.ans, [from]: { i, at, pts } } };
        if (state.pl.every((p) => next.ans[p.id])) return toReveal(next, at);
        return next;
      }

      if (type === 'next') {
        if (state.manual && state.phase === 'reveal') return advance(state, at);
        return state;
      }
      return state;
    },

    tick(state, now) {
      if (!state) return state;
      if (state.phase === 'ready') {
        const startedAt = now + state.lead;
        return { ...state, phase: 'question', startedAt, endsAt: startedAt + state.timerMs };
      }
      if (state.phase === 'question' && now >= state.endsAt) {
        // reveal on time, whoever is offline or asleep
        return toReveal(state, state.endsAt);
      }
      if (state.phase === 'reveal' && !state.manual && now >= state.nextAt) return advance(state, state.nextAt);
      return state;
    },

    publicView(state) {
      if (!state) return null;
      const base = {
        phase: state.phase, i: state.i, total: state.total, timerMs: state.timerMs, manual: state.manual,
        players: state.pl,
      };
      if (state.phase === 'ready') return base;
      const ids = state.pl.map((p) => p.id);
      if (state.phase === 'question') {
        const q = state.qs[state.i];
        return {
          ...base, q: q.q, o: q.o, startedAt: state.startedAt, endsAt: state.endsAt,
          answered: Object.keys(state.ans),
        };
      }
      const rankNow = rankOf(ids, Object.fromEntries(ids.map((id) => [id, state.st[id].score])));
      const board = state.pl.map((p) => {
        const a = state.ans[p.id];
        const s = state.st[p.id];
        const prevRank = rankOf(ids, state.prev)[p.id];
        return {
          id: p.id, name: p.name, color: p.color, score: s.score, streak: s.streak, correct: s.correct, best: s.best,
          pick: a ? a.i : -1, pts: a ? a.pts : 0, rank: rankNow[p.id],
          move: state.phase === 'reveal' ? prevRank - rankNow[p.id] : 0,
        };
      }).sort((a, b) => a.rank - b.rank);
      if (state.phase === 'done') return { ...base, board };
      const q = state.qs[state.i];
      const counts = [0, 0, 0, 0];
      for (const id of Object.keys(state.ans)) counts[state.ans[id].i]++;
      return { ...base, q: q.q, o: q.o, c: q.c, counts, board, nextAt: state.nextAt };
    },

    privateView(state, playerId) {
      if (!state || state.phase !== 'question') return null;
      const a = state.ans[playerId];
      return a ? { i: a.i } : null;
    },
  };
}

export const engine = makeEngine();
