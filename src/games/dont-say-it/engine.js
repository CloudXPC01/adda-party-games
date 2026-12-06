// Don't Say It online rules. Pure: no DOM, no clock of its own (every time comes from the caller).
// The host runs this; the describer and the opposing team get the card through privateView only.
import { poolFor } from './data.js';
import { makeTeams, turnInfo, totalTurns, roundOf, turnScore, skipsLeft, mvp, winner, drawCard } from './logic.js';

export const MIN_PLAYERS = 4;
export const COUNT_MS = 3000;    // "get ready" before each turn
export const BETWEEN_MS = 8000;  // summary on every phone before the next turn starts by itself
export const GRACE_MS = 300;     // actions stamped just after the buzzer still count

const TURN_PHASES = ['between', 'count', 'play'];

export function makeEngine({ getPool = poolFor, rng = Math.random } = {}) {
  const ids = (s) => s.pl.map((p) => p.id);
  const who = (s) => turnInfo(s.teams, s.turn);               // { team, describer: id }
  const canStart = (s) => s.pl.length >= MIN_PLAYERS && s.teams[0].length > 0 && s.teams[1].length > 0;

  function withCard(s) {
    const pool = getPool(s.pack).concat(s.custom || []);
    const r = drawCard(pool, s.used || [], rng);
    return { ...s, card: r.card, cardN: s.cardN + 1, used: r.used.slice(-600) };
  }

  function beginTurn(s, now) {
    const t = withCard({ ...s, results: [], skipsUsed: 0 });
    const startedAt = now + COUNT_MS;
    return { ...t, phase: 'count', startedAt, endsAt: startedAt + s.time * 1000, nextAt: null };
  }

  function endTurn(s, now) {
    const { team, describer } = who(s);
    const pts = turnScore(s.results);
    const scores = s.scores.slice(); scores[team] += pts;
    const old = s.stats[describer] || { pts: 0, got: 0, buzz: 0 };
    const stats = {
      ...s.stats,
      [describer]: {
        pts: old.pts + pts,
        got: old.got + s.results.filter((r) => r.res === 'got').length,
        buzz: old.buzz + s.results.filter((r) => r.res === 'buzz').length,
      },
    };
    const last = { team, describer, results: s.results, pts };
    const turn = s.turn + 1;
    const base = { ...s, scores, stats, last, turn, card: null, startedAt: null, endsAt: null };
    if (turn >= totalTurns(s.rounds)) return { ...base, phase: 'done', nextAt: null };
    return { ...base, phase: 'between', nextAt: now + BETWEEN_MS };
  }

  return {
    init(players, options = {}) {
      const pl = (players || []).map((p) => ({ id: p.id, name: p.name, color: p.color }));
      const teams = makeTeams(pl.map((p) => p.id), rng);
      return {
        phase: 'lobby',
        hostId: options.hostId ?? null,
        pl, teams,
        time: Number(options.time) || 60,
        rounds: Number(options.rounds) || 3,
        skips: options.skips == null ? 3 : Number(options.skips),
        pack: options.pack || 'mix',
        custom: Array.isArray(options.custom) ? options.custom : [],
        used: Array.isArray(options.used) ? options.used : [],
        turn: 0, scores: [0, 0], stats: {}, last: null,
        results: [], skipsUsed: 0, card: null, cardN: 0,
        startedAt: null, endsAt: null, nextAt: null,
      };
    },

    reduce(state, action) {
      if (!action || !state) return state;
      const { from, type, payload, at } = action;
      if (typeof at !== 'number' || !Number.isFinite(at)) return state;
      const isHost = from === state.hostId;

      if (state.phase === 'lobby') {
        if (type === 'shuffle' && isHost) return { ...state, teams: makeTeams(ids(state), rng) };
        if (type === 'start' && isHost && canStart(state)) return beginTurn(state, at);
        return state;
      }

      if (state.phase === 'between') {
        if (type === 'begin' && (isHost || from === who(state).describer)) return beginTurn(state, at);
        return state;
      }

      if (state.phase === 'play' && (type === 'got' || type === 'skip' || type === 'buzz')) {
        if (!payload || payload.n !== state.cardN) return state;          // stale or double tap: same card counts once
        if (at < state.startedAt || at > state.endsAt + GRACE_MS) return state;
        const { team, describer } = who(state);
        if (type === 'buzz') {
          if (!state.teams[1 - team].includes(from)) return state;         // only the opposing team polices
        } else if (from !== describer) return state;
        if (type === 'skip' && skipsLeft(state.skips, state.skipsUsed) <= 0) return state;
        const results = [...state.results, { word: state.card.word, res: type }];
        return withCard({ ...state, results, skipsUsed: state.skipsUsed + (type === 'skip' ? 1 : 0) });
      }
      return state;
    },

    tick(state, now) {
      if (!state) return state;
      if (state.phase === 'between' && now >= state.nextAt) return beginTurn(state, now);
      if (state.phase === 'count' && now >= state.startedAt) return { ...state, phase: 'play' };
      if (state.phase === 'play' && now >= state.endsAt) return endTurn(state, now);
      return state;
    },

    publicView(state) {
      const v = {
        phase: state.phase, hostId: state.hostId, pl: state.pl, teams: state.teams,
        time: state.time, rounds: state.rounds, skips: state.skips, pack: state.pack,
        turn: state.turn, turns: totalTurns(state.rounds), scores: state.scores, last: state.last,
        canStart: canStart(state),
      };
      if (TURN_PHASES.includes(state.phase)) {
        const w = who(state);
        v.round = roundOf(state.turn); v.team = w.team; v.describer = w.describer; v.nextAt = state.nextAt;
      }
      if (state.phase === 'count' || state.phase === 'play') {
        v.startedAt = state.startedAt; v.endsAt = state.endsAt; v.cardN = state.cardN;
        v.pts = turnScore(state.results);
        v.got = state.results.filter((r) => r.res === 'got').length;
        v.buzzes = state.results.filter((r) => r.res === 'buzz').length;
        v.skipsLeft = state.skips >= 99 ? 99 : skipsLeft(state.skips, state.skipsUsed);
      }
      if (state.phase === 'done') {
        v.winner = winner(state.scores);
        v.mvp = mvp(state.stats);
      }
      return v;
    },

    privateView(state, id) {
      if (state.phase !== 'play' || !state.card) return null;
      const { team, describer } = who(state);
      const role = id === describer ? 'describer' : state.teams[1 - team].includes(id) ? 'buzzer' : null;
      if (!role) return null;
      return { role, n: state.cardN, word: state.card.word, banned: state.card.banned };
    },
  };
}

export const engine = makeEngine();
