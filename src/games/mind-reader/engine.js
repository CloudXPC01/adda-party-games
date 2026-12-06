// Mind Reader, own phones. Pure: no DOM, no clock of its own (time comes from action.at and tick(now)).
// Phases: intro -> clue -> guess -> reveal -> (next turn) ... -> done.
// Same rules as the one-phone game (logic.js): 4+ players = two teams that alternate, 2-3 = free for all
// where everyone but the clue-giver guesses and scores. Bullseye 4, close 3, edge 2. First to `goal` wins.
// The hidden target lives only in state.target and in the clue-giver's privateView until the reveal.
import { PAIRS } from './data.js';
import { score, randomTarget, makeTeams, turnPlanner, leader } from './logic.js';

export const REVEAL_MS = 20000;
export const MAX_CLUE = 60;
const TEAM_KEY = ['t0', 't1'];
const SHARED = 't'; // the shared needle of a team lives under this key

const isNum = (v) => typeof v === 'number' && Number.isFinite(v);
const clamp = (v) => Math.max(0, Math.min(100, v));

function planFor(state) {
  const byId = Object.fromEntries(state.pl.map((p) => [p.id, p]));
  const teams = state.teams ? state.teams.map((ids) => ids.map((id) => byId[id]).filter(Boolean)) : null;
  return turnPlanner(state.pl, teams);
}

export function makeEngine({ rng = Math.random, pairs = PAIRS } = {}) {
  function pickPair(used) {
    let u = used.slice();
    let pool = pairs.map((_, i) => i).filter((i) => !u.includes(i));
    if (!pool.length) { u = []; pool = pairs.map((_, i) => i); }
    const i = pool[Math.floor(rng() * pool.length)];
    const p = pairs[i];
    const pair = rng() < 0.5 ? [p[0], p[1]] : [p[1], p[0]];
    return { pair, used: [...u, i].slice(-140) };
  }

  function startTurn(state, n) {
    const turn = planFor(state)(n);
    const { pair, used } = pickPair(state.used);
    return {
      ...state, phase: 'clue', round: n, used, pair, target: randomTarget(rng),
      giverId: turn.giver.id, guesserIds: turn.guessers.map((p) => p.id), team: turn.team,
      clue: null, needles: {}, locks: {}, results: null, last: false, lead: null, nextAt: null,
    };
  }

  function toDone(state, winners) {
    return {
      ...state, phase: 'done', winners, target: null, clue: null, needles: {}, locks: {}, nextAt: null,
    };
  }

  function toReveal(state, at) {
    const scores = { ...state.scores };
    let results;
    if (state.team != null) {
      const val = clamp(isNum(state.locks[SHARED]) ? state.locks[SHARED] : 50);
      const pts = score(state.target, val);
      scores[TEAM_KEY[state.team]] += pts;
      results = [{ seat: SHARED, val, pts }];
    } else {
      results = state.guesserIds.map((id) => {
        const val = clamp(isNum(state.locks[id]) ? state.locks[id] : 50);
        const pts = score(state.target, val);
        scores[id] += pts;
        return { seat: id, val, pts };
      });
    }
    const lead = leader(scores, state.goal);
    return { ...state, phase: 'reveal', scores, results, last: !!lead, lead: lead || null, nextAt: at + REVEAL_MS };
  }

  function advance(state) {
    if (state.last) return toDone(state, [state.lead]);
    return startTurn(state, state.round + 1);
  }

  function topKeys(scores) {
    const max = Math.max(...Object.values(scores));
    return Object.keys(scores).filter((k) => scores[k] === max);
  }

  return {
    init(players, options = {}) {
      const pl = (players || []).map((p) => ({ id: p.id, name: p.name, color: p.color }));
      const goal = Number(options.goal) || 10;
      let teams = null;
      if (Array.isArray(options.teams) && options.teams.length === 2) teams = options.teams;
      else {
        const t = makeTeams(pl, rng);
        teams = t ? t.map((a) => a.map((p) => p.id)) : null;
      }
      const scores = {};
      if (teams) { scores[TEAM_KEY[0]] = 0; scores[TEAM_KEY[1]] = 0; } else pl.forEach((p) => { scores[p.id] = 0; });
      return {
        phase: 'intro', hostId: options.hostId || null, pl, teams, goal, scores,
        used: Array.isArray(options.used) ? options.used.filter(isNum) : [],
        round: 0, pair: null, target: null, giverId: null, guesserIds: [], team: null,
        clue: null, needles: {}, locks: {}, results: null, last: false, lead: null, nextAt: null, winners: [],
      };
    },

    reduce(state, action) {
      if (!action || !state) return state;
      const { from, type, payload, at } = action;
      if (typeof at !== 'number' || !Number.isFinite(at)) return state;
      const host = from === state.hostId;
      if (!state.pl.some((p) => p.id === from)) return state;

      if (type === 'start') {
        if (state.phase !== 'intro' || !host || state.pl.length < 2) return state;
        return startTurn(state, 0);
      }
      if (type === 'clue') {
        if (state.phase !== 'clue' || from !== state.giverId) return state;
        const text = payload && typeof payload.text === 'string' ? payload.text.trim().replace(/\s+/g, ' ').slice(0, MAX_CLUE) : '';
        if (!text) return state;
        const needles = state.team != null ? { [SHARED]: 50 } : {};
        return { ...state, phase: 'guess', clue: text, needles, locks: {} };
      }
      if (type === 'needle') {
        // Live shared needle: teams only. (Free for all keeps every guess private until the reveal.)
        if (state.phase !== 'guess' || state.team == null || !state.guesserIds.includes(from)) return state;
        const v = payload && payload.v;
        if (!isNum(v)) return state;
        const val = clamp(v);
        if (state.needles[SHARED] === val) return state;
        return { ...state, needles: { ...state.needles, [SHARED]: val } };
      }
      if (type === 'lock') {
        if (state.phase !== 'guess' || from === state.giverId) return state;
        const v = payload && payload.v;
        if (state.team != null) {
          if (!state.guesserIds.includes(from) && !host) return state;
          const val = isNum(v) ? clamp(v) : (isNum(state.needles[SHARED]) ? state.needles[SHARED] : 50);
          return toReveal({ ...state, needles: { [SHARED]: val }, locks: { [SHARED]: val } }, at);
        }
        if (!state.guesserIds.includes(from) || from in state.locks || !isNum(v)) return state;
        const next = { ...state, locks: { ...state.locks, [from]: clamp(v) } };
        if (state.guesserIds.every((id) => id in next.locks)) return toReveal(next, at);
        return next;
      }
      if (type === 'next') {
        if (state.phase !== 'reveal' || !host) return state;
        return advance(state);
      }
      if (type === 'skip') {
        if ((state.phase !== 'clue' && state.phase !== 'guess') || !host) return state;
        return startTurn(state, state.round + 1);
      }
      if (type === 'finish') {
        if (state.phase === 'done' || !host) return state;
        return toDone(state, state.phase === 'intro' ? [] : topKeys(state.scores));
      }
      return state;
    },

    tick(state, now) {
      if (!state) return state;
      if (state.phase === 'reveal' && state.nextAt != null && now >= state.nextAt) return advance(state);
      return state;
    },

    publicView(state) {
      if (!state) return null;
      const players = state.pl.map((p) => ({ id: p.id, name: p.name, color: p.color }));
      const base = {
        phase: state.phase, hostId: state.hostId, goal: state.goal, round: state.round, players,
        teams: state.teams, scores: state.scores,
      };
      if (state.phase === 'intro') return base;
      if (state.phase === 'done') return { ...base, winners: state.winners };
      const turn = { ...base, giverId: state.giverId, guesserIds: state.guesserIds, team: state.team, pair: state.pair };
      if (state.phase === 'clue') return turn;
      if (state.phase === 'guess') {
        return {
          ...turn, clue: state.clue,
          needle: state.team != null ? state.needles[SHARED] : null, // live, teams only
          locked: Object.keys(state.locks),
        };
      }
      return { ...turn, clue: state.clue, target: state.target, results: state.results, last: state.last, nextAt: state.nextAt };
    },

    privateView(state, playerId) {
      if (!state) return null;
      if ((state.phase === 'clue' || state.phase === 'guess') && playerId === state.giverId) return { target: state.target };
      return null;
    },
  };
}

export const onlineEngine = makeEngine();
export default onlineEngine;
