// Bluff Club rules. Pure: no DOM, no clock of its own (every time comes from the caller).
// The host's phone runs this; everyone else sees publicView + their own privateView.
//
// Round: write (everyone types a fake) -> vote (pick the truth) -> reveal (fakes one by one, truth last)
// -> board (leaderboard) -> next round, or done (podium + awards).
import { packPool } from './data.js';

export const MAX_LEN = 60;
export const PTS_TRUTH = 1000;      // you found the real answer
export const PTS_FOOL = 500;        // per player who picked your fake
export const LEAD_MS = 3200;        // "get ready" before round 1
export const NEXT_LEAD_MS = 1200;   // short beat before each following round
export const WRITE_GRACE_MS = 1500; // fakes sent right at the buzzer still count
export const VOTE_GRACE_MS = 1000;
export const VOTE_BASE_MS = 20000;  // voting time = base + per answer on screen
export const VOTE_PER_OPT_MS = 2500;
export const NONE_MS = 3500;        // reveal card: the fakes that fooled nobody
export const FAKE_MS = 4000;        // reveal card: one fake that fooled someone
export const REAL_MS = 4500;        // reveal card: the truth
export const BOARD_MS = 7000;       // leaderboard before the next round

const ARTICLES = new Set(['a', 'an', 'the']);

/** What we store and show: single spaces, no control characters, no trailing full stop. */
export function cleanText(s) {
  if (typeof s !== 'string') return '';
  // eslint-disable-next-line no-control-regex
  return s.replace(/[\u0000-\u001f\u007f]/g, ' ').replace(/\s+/g, ' ').trim().replace(/[.!]+$/, '').trim();
}

/** Comparison key: case, accents, punctuation, spaces, articles and a plural s don't matter. */
export function norm(s) {
  return cleanText(s).toLowerCase().normalize('NFKD').replace(/[\u0300-\u036f]/g, '')
    .replace(/&/g, ' and ')
    .replace(/[^\p{L}\p{N}]+/gu, ' ')
    .trim()
    .split(' ')
    .filter((w) => w && !ARTICLES.has(w))
    .map((w) => (w.length > 3 && w.endsWith('s') && !w.endsWith('ss') ? w.slice(0, -1) : w))
    .join('');
}

/** True if `text` is the real answer (or one of its accepted spellings). */
export function isRealAnswer(text, q) {
  const n = norm(text);
  if (!n || !q) return false;
  return [q.a, ...(q.alts || [])].some((x) => norm(x) === n);
}

/** Small seeded PRNG (mulberry32), so the answer order is reproducible from the state. */
export function seeded(seed) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export function shuffled(arr, rng) {
  const a = arr.slice();
  for (let i = a.length - 1; i > 0; i--) {
    const j = Math.floor(rng() * (i + 1));
    [a[i], a[j]] = [a[j], a[i]];
  }
  return a;
}

const has = (o, k) => Object.prototype.hasOwnProperty.call(o, k);
const inGame = (state, id) => typeof id === 'string' && state.pl.some((p) => p.id === id);

/**
 * Answers for the current round: the truth, every player's fake (duplicates merged and credited to
 * all their writers), and house fakes for players who wrote nothing (topped up to at least 3 answers).
 * Shuffled with a seed from the state, so the order is fixed for everyone.
 */
export function buildOptions(state) {
  const q = state.qs[state.i];
  const opts = [{ t: cleanText(q.a), n: norm(q.a), real: true, house: false, by: [] }];
  const written = state.pl
    .filter((p) => state.fakes[p.id])
    .map((p, order) => ({ id: p.id, ...state.fakes[p.id], order }))
    .sort((x, y) => x.at - y.at || x.order - y.order);
  for (const f of written) {
    const n = norm(f.t);
    const hit = opts.find((o) => o.n === n);
    if (hit && !hit.real) hit.by.push(f.id);
    else if (!hit) opts.push({ t: f.t, n, real: false, house: false, by: [f.id] });
  }
  const missing = state.pl.length - written.length;
  const want = Math.max(missing, 3 - opts.length);
  let added = 0;
  for (const hf of q.fakes || []) {
    if (added >= want) break;
    const n = norm(hf);
    if (!n || opts.some((o) => o.n === n)) continue;
    opts.push({ t: cleanText(hf), n, real: false, house: true, by: [] });
    added++;
  }
  const rng = seeded((state.seed + (state.i + 1) * 7919) >>> 0);
  return shuffled(opts, rng).map(({ n, ...o }) => o);
}

function toVote(state, now) {
  const opts = buildOptions(state);
  return {
    ...state, phase: 'vote', opts, votes: {},
    startedAt: now, endsAt: now + VOTE_BASE_MS + VOTE_PER_OPT_MS * opts.length,
  };
}

/** Reveal order: fakes nobody picked (one card), then fakes by fewest fooled, the truth last. */
function revealSteps(opts, votedBy) {
  const fakes = opts.map((o, k) => k).filter((k) => !opts[k].real);
  const none = fakes.filter((k) => votedBy[k].length === 0);
  const picked = fakes.filter((k) => votedBy[k].length > 0).sort((x, y) => votedBy[x].length - votedBy[y].length || x - y);
  const steps = [];
  if (none.length) steps.push({ k: 'none', o: none });
  for (const k of picked) steps.push({ k: 'fake', o: k });
  steps.push({ k: 'real', o: opts.findIndex((o) => o.real) });
  return steps;
}

const stepMs = (s) => (s.k === 'none' ? NONE_MS : s.k === 'fake' ? FAKE_MS : REAL_MS);

function toReveal(state, now) {
  const votedBy = state.opts.map(() => []);
  for (const p of state.pl) {
    if (has(state.votes, p.id)) votedBy[state.votes[p.id]].push(p.id);
  }
  const prev = { ...state.score };
  const score = { ...state.score };
  const fooled = { ...state.fooled };
  const truths = { ...state.truths };
  const pts = {};
  for (const p of state.pl) pts[p.id] = 0;
  state.opts.forEach((o, k) => {
    for (const voter of votedBy[k]) {
      if (o.real) { pts[voter] += PTS_TRUTH; truths[voter] += 1; } else {
        for (const w of o.by) { pts[w] += PTS_FOOL; fooled[w] += 1; }
      }
    }
  });
  for (const p of state.pl) score[p.id] += pts[p.id];
  const opts = state.opts.map((o, k) => ({ ...o, votes: votedBy[k] }));
  const steps = revealSteps(opts, votedBy);
  const revealAt = now;
  const boardAt = revealAt + steps.reduce((s, x) => s + stepMs(x), 0);
  return {
    ...state, phase: 'reveal', opts, steps, prev, score, fooled, truths, pts,
    revealAt, boardAt, nextAt: boardAt + BOARD_MS,
  };
}

function advance(state, now) {
  const base = { ...state, fakes: {}, votes: {}, rej: {}, opts: [], steps: [], pts: {}, prev: { ...state.score } };
  if (state.i + 1 >= state.total) {
    return { ...base, phase: 'done', startedAt: null, endsAt: null, revealAt: null, boardAt: null, nextAt: null };
  }
  const startedAt = now + NEXT_LEAD_MS;
  return {
    ...base, phase: 'write', i: state.i + 1,
    startedAt, endsAt: startedAt + state.writeMs, revealAt: null, boardAt: null, nextAt: null,
  };
}

function rankOf(ids, scores) {
  const sorted = ids.map((id, n) => ({ id, n, s: scores[id] || 0 })).sort((a, b) => b.s - a.s || a.n - b.n);
  const r = {};
  sorted.forEach((x, i) => { r[x.id] = i; });
  return r;
}

function board(state) {
  const ids = state.pl.map((p) => p.id);
  const now = rankOf(ids, state.score);
  const before = rankOf(ids, state.prev);
  return state.pl.map((p) => ({
    id: p.id, name: p.name, color: p.color,
    score: state.score[p.id], pts: state.phase === 'reveal' ? (state.pts[p.id] || 0) : 0,
    rank: now[p.id], move: state.phase === 'reveal' ? before[p.id] - now[p.id] : 0,
    fooled: state.fooled[p.id], truths: state.truths[p.id],
  })).sort((a, b) => a.rank - b.rank);
}

function award(state, key) {
  const best = Math.max(0, ...state.pl.map((p) => state[key][p.id] || 0));
  if (best <= 0) return { ids: [], n: 0 };
  return { ids: state.pl.filter((p) => state[key][p.id] === best).map((p) => p.id), n: best };
}

/** Picks `count` questions. Returns [{q, a, alts, fakes}]. */
export function buildQuestions(pool, count, rng = Math.random) {
  return shuffled(pool, rng).slice(0, count).map((x) => ({ q: x.q, a: x.a, alts: x.alts || [], fakes: x.fakes || [] }));
}

/**
 * makeEngine({ getPool, rng }) lets tests inject their own questions and randomness.
 * options: { pack, rounds, write (seconds), lead (ms before round 1) }
 */
export function makeEngine({ getPool = packPool, rng = Math.random } = {}) {
  return {
    init(players, options = {}) {
      const pool = getPool(options.pack || 'mixed');
      const total = Math.max(1, Math.min(Number(options.rounds) || 5, pool.length));
      const pl = (players || []).map((p) => ({ id: p.id, name: p.name, color: p.color }));
      const zero = () => Object.fromEntries(pl.map((p) => [p.id, 0]));
      return {
        phase: 'ready', i: 0, total,
        writeMs: (Number(options.write) || 60) * 1000,
        lead: options.lead ?? LEAD_MS,
        seed: Math.floor(rng() * 2147483647),
        qs: buildQuestions(pool, total, rng),
        pl, score: zero(), prev: zero(), fooled: zero(), truths: zero(), pts: {},
        fakes: {}, votes: {}, rej: {}, opts: [], steps: [],
        startedAt: null, endsAt: null, revealAt: null, boardAt: null, nextAt: null,
      };
    },

    reduce(state, action) {
      if (!action || !state) return state;
      const { from, type, payload, at } = action;
      if (typeof at !== 'number' || !Number.isFinite(at)) return state;
      if (!inGame(state, from)) return state; // spectators and late joiners can't act

      if (type === 'fake') {
        if (state.phase !== 'write') return state;
        if (state.fakes[from]) return state;                   // locked in
        if (at < state.startedAt || at > state.endsAt + WRITE_GRACE_MS) return state;
        const t = cleanText(payload && payload.text);
        if (!t || t.length > MAX_LEN || !norm(t)) return state;
        if (isRealAnswer(t, state.qs[state.i])) {
          return { ...state, rej: { ...state.rej, [from]: (state.rej[from] || 0) + 1 } };
        }
        const next = { ...state, fakes: { ...state.fakes, [from]: { t, at } } };
        if (next.pl.every((p) => next.fakes[p.id])) return toVote(next, at);
        return next;
      }

      if (type === 'vote') {
        if (state.phase !== 'vote') return state;
        if (has(state.votes, from)) return state;              // first vote only
        if (at > state.endsAt + VOTE_GRACE_MS) return state;
        const i = payload && payload.i;
        if (!Number.isInteger(i) || i < 0 || i >= state.opts.length) return state;
        if (state.opts[i].by.includes(from)) return state;     // can't pick your own fake
        const next = { ...state, votes: { ...state.votes, [from]: i } };
        if (next.pl.every((p) => has(next.votes, p.id))) return toReveal(next, at);
        return next;
      }
      return state;
    },

    tick(state, now) {
      if (!state) return state;
      if (state.phase === 'ready') {
        const startedAt = now + state.lead;
        return { ...state, phase: 'write', startedAt, endsAt: startedAt + state.writeMs };
      }
      if (state.phase === 'write' && now >= state.endsAt + WRITE_GRACE_MS) return toVote(state, state.endsAt + WRITE_GRACE_MS);
      if (state.phase === 'vote' && now >= state.endsAt + VOTE_GRACE_MS) return toReveal(state, state.endsAt + VOTE_GRACE_MS);
      if (state.phase === 'reveal' && now >= state.nextAt) return advance(state, state.nextAt);
      return state;
    },

    publicView(state) {
      if (!state) return null;
      const base = { phase: state.phase, i: state.i, total: state.total, players: state.pl };
      if (state.phase === 'ready') return base;
      if (state.phase === 'write') {
        return {
          ...base, q: state.qs[state.i].q, startedAt: state.startedAt, endsAt: state.endsAt, writeMs: state.writeMs,
          in: state.pl.filter((p) => state.fakes[p.id]).map((p) => p.id),
        };
      }
      if (state.phase === 'vote') {
        return {
          ...base, q: state.qs[state.i].q, startedAt: state.startedAt, endsAt: state.endsAt,
          opts: state.opts.map((o) => o.t), // texts only: no authors, no truth flag
          in: state.pl.filter((p) => has(state.votes, p.id)).map((p) => p.id),
        };
      }
      if (state.phase === 'reveal') {
        return {
          ...base, q: state.qs[state.i].q, a: cleanText(state.qs[state.i].a),
          opts: state.opts.map((o) => ({ t: o.t, real: o.real, house: o.house, by: o.by, votes: o.votes })),
          steps: state.steps, stepMs: state.steps.map(stepMs),
          revealAt: state.revealAt, boardAt: state.boardAt, nextAt: state.nextAt,
          board: board(state),
        };
      }
      return { ...base, board: board(state), liar: award(state, 'fooled'), seeker: award(state, 'truths') };
    },

    privateView(state, playerId) {
      if (!state || state.phase === 'ready' || state.phase === 'done' || !inGame(state, playerId)) return null;
      const f = state.fakes[playerId];
      const out = { i: state.i, phase: state.phase, rej: state.rej[playerId] || 0, fake: f ? f.t : null };
      if (state.phase === 'vote' || state.phase === 'reveal') {
        out.own = state.opts.findIndex((o) => o.by.includes(playerId));
        out.vote = has(state.votes, playerId) ? state.votes[playerId] : -1;
      }
      return out;
    },
  };
}

export const engine = makeEngine();
