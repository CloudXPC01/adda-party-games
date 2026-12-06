// Two Truths & a Lie rules. Pure: no DOM, no clock of its own (every time comes from the caller).
// The host's phone runs this; everyone else sees publicView + their own privateView.
//
// write  : everyone secretly writes 3 statements about themselves and marks the lie
// vote   : one player at a time is in the spotlight; everyone else taps the statement they think is the lie
// reveal : the lie is stamped, +1 for each right guess, +1 to the spotlight player per person fooled
// done   : podium + awards ("Best liar", "Lie detector")
export const MAX_LEN = 70;
export const VOTE_MS = 30000;
export const REVEAL_MS = 9000;
export const WRITE_GRACE_MS = 1500; // statements sent right at the buzzer still count
export const VOTE_GRACE_MS = 800;
export const WRITE_CHOICES = [90, 120, 180];

/** What we store and show: single spaces, no control characters. */
export function cleanText(s) {
  if (typeof s !== 'string') return '';
  // eslint-disable-next-line no-control-regex
  return s.replace(/[\u0000-\u001f\u007f]/g, ' ').replace(/\s+/g, ' ').trim();
}

/** Small seeded PRNG (mulberry32), so every order is reproducible from the state. */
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

/** Validates a submission payload. Returns { s:[3 strings], lie } or null. */
export function parseSubmission(payload) {
  if (!payload || !Array.isArray(payload.s) || payload.s.length !== 3) return null;
  const s = payload.s.map((x) => cleanText(x).slice(0, MAX_LEN).trim());
  if (s.some((x) => !x)) return null;
  const lie = payload.lie;
  if (!Number.isInteger(lie) || lie < 0 || lie > 2) return null;
  return { s, lie };
}

function maxIds(map, ids) {
  let best = 0;
  for (const id of ids) best = Math.max(best, map[id] || 0);
  return best > 0 ? ids.filter((id) => (map[id] || 0) === best) : [];
}

function enterVote(state, i, at) {
  const spot = state.order[i];
  const perm = shuffled([0, 1, 2], seeded((state.seed + 101 * (i + 1)) >>> 0));
  return { ...state, phase: 'vote', idx: i, spot, perm, votes: {}, endsAt: at + VOTE_MS, nextAt: null, result: null };
}

function toDone(state) {
  return { ...state, phase: 'done', spot: null, perm: null, votes: {}, endsAt: null, nextAt: null, result: null };
}

function startVote(state, at) {
  const writers = state.pl.map((p) => p.id).filter((id) => state.subs[id]);
  const order = shuffled(writers, seeded(state.seed));
  const skipped = state.pl.map((p) => p.id).filter((id) => !state.subs[id]);
  const next = { ...state, order, skipped };
  if (!order.length) return toDone(next);
  return enterVote(next, 0, at);
}

function toReveal(state, at) {
  const spot = state.spot;
  const lieAt = state.perm.indexOf(state.subs[spot].lie);
  const voters = state.pl.map((p) => p.id).filter((id) => id !== spot);
  const right = voters.filter((id) => id in state.votes && state.votes[id] === lieAt);
  const fooled = voters.filter((id) => id in state.votes && state.votes[id] !== lieAt);
  const scores = { ...state.scores };
  const caught = { ...state.caught };
  const fooledN = { ...state.fooled };
  const gain = {};
  for (const id of right) { scores[id] = (scores[id] || 0) + 1; caught[id] = (caught[id] || 0) + 1; gain[id] = 1; }
  if (fooled.length) {
    scores[spot] = (scores[spot] || 0) + fooled.length;
    fooledN[spot] = (fooledN[spot] || 0) + fooled.length;
    gain[spot] = fooled.length;
  }
  return {
    ...state, phase: 'reveal', scores, caught, fooled: fooledN,
    result: { spot, lieAt, votes: { ...state.votes }, right, fooled, gain },
    endsAt: null, nextAt: at + REVEAL_MS,
  };
}

function advance(state, at) {
  if (state.idx + 1 >= state.order.length) return toDone(state);
  return enterVote(state, state.idx + 1, at);
}

export function makeEngine({ rng = Math.random } = {}) {
  return {
    init(players, options = {}) {
      const pl = (players || []).map((p) => ({ id: p.id, name: p.name, color: p.color }));
      const sec = Number(options.write);
      const writeSec = WRITE_CHOICES.includes(sec) ? sec : 120;
      const scores = {}; const caught = {}; const fooled = {};
      for (const p of pl) { scores[p.id] = 0; caught[p.id] = 0; fooled[p.id] = 0; }
      return {
        phase: 'write', pl, hostId: options.hostId || null,
        seed: Math.floor(rng() * 2147483647),
        writeMs: writeSec * 1000, endsAt: null, nextAt: null,
        subs: {}, order: [], skipped: [], idx: 0, spot: null, perm: null, votes: {}, result: null,
        scores, caught, fooled,
      };
    },

    reduce(state, action) {
      if (!action || !state) return state;
      const { from, type, payload, at } = action;
      if (typeof at !== 'number' || !Number.isFinite(at)) return state;
      const ids = state.pl.map((p) => p.id);
      const isMember = (id) => ids.includes(id);

      if (type === 'submit') {
        if (state.phase !== 'write' || !isMember(from)) return state;
        if (state.endsAt != null && at > state.endsAt + WRITE_GRACE_MS) return state;
        const sub = parseSubmission(payload);
        if (!sub) return state;
        const next = { ...state, subs: { ...state.subs, [from]: sub } };
        if (ids.every((id) => next.subs[id])) return startVote(next, at);
        return next;
      }

      if (type === 'start') {
        if (state.phase !== 'write' || from !== state.hostId) return state;
        if (!Object.keys(state.subs).length) return state;
        return startVote(state, at);
      }

      if (type === 'vote') {
        if (state.phase !== 'vote' || !isMember(from) || from === state.spot || from in state.votes) return state;
        const i = payload && payload.i;
        if (!Number.isInteger(i) || i < 0 || i > 2) return state;
        if (state.endsAt != null && at > state.endsAt + VOTE_GRACE_MS) return state;
        const next = { ...state, votes: { ...state.votes, [from]: i } };
        const voters = ids.filter((id) => id !== state.spot);
        if (voters.every((id) => id in next.votes)) return toReveal(next, at);
        return next;
      }

      if (type === 'next') {
        if (state.phase !== 'reveal' || from !== state.hostId) return state;
        return advance(state, at);
      }
      return state;
    },

    tick(state, now) {
      if (!state) return state;
      if (state.phase === 'write') {
        if (state.endsAt == null) return { ...state, endsAt: now + state.writeMs };
        if (now >= state.endsAt) return startVote(state, now);
      }
      if (state.phase === 'vote' && state.endsAt != null && now >= state.endsAt) return toReveal(state, now);
      if (state.phase === 'reveal' && state.nextAt != null && now >= state.nextAt) return advance(state, now);
      return state;
    },

    publicView(state) {
      if (!state) return null;
      const base = { phase: state.phase, players: state.pl, hostId: state.hostId };
      if (state.phase === 'write') {
        return { ...base, submitted: Object.keys(state.subs), endsAt: state.endsAt, writeMs: state.writeMs };
      }
      if (state.phase === 'vote') {
        return {
          ...base, i: state.idx, total: state.order.length, spot: state.spot,
          opts: state.perm.map((k) => state.subs[state.spot].s[k]),
          voted: Object.keys(state.votes), endsAt: state.endsAt, voteMs: VOTE_MS, scores: state.scores,
        };
      }
      if (state.phase === 'reveal') {
        return {
          ...base, i: state.idx, total: state.order.length, spot: state.spot,
          opts: state.perm.map((k) => state.subs[state.spot].s[k]),
          result: state.result, nextAt: state.nextAt, scores: state.scores,
        };
      }
      const ids = state.pl.map((p) => p.id);
      return {
        ...base, scores: state.scores, skipped: state.skipped, total: state.order.length,
        caught: state.caught, fooled: state.fooled,
        awards: { liar: maxIds(state.fooled, ids), detector: maxIds(state.caught, ids) },
      };
    },

    privateView(state, playerId) {
      if (!state) return null;
      if (state.phase === 'write') return { sub: state.subs[playerId] || null };
      if (state.phase === 'vote') {
        if (playerId === state.spot) return { i: state.idx, lieAt: state.perm.indexOf(state.subs[state.spot].lie) };
        return { i: state.idx, vote: state.votes[playerId] ?? null };
      }
      return null;
    },
  };
}

export const engine = makeEngine();
export default engine;
