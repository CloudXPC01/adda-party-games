// Mafia Narrator, own phones. Pure: no DOM, no clock of its own (time comes from action.at and tick(now)).
// Same roles, counts and win rules as the one-phone game (engine.js); this file only adds the phases that
// each phone drives: roles -> night -> dawn -> day -> vote -> result -> (night again ...) -> over.
import {
  init as baseInit, alive, byId, targetsFor, startNight, resolveNight, startDay, startVote,
  castVote, allVoted, resolveVote, investigate,
} from './engine.js';

export const NIGHT_MS = 60000;
export const VOTE_MS = 90000;
export const DAWN_MS = 8000;
export const RESULT_MS = 9000;
const POWER = ['mafia', 'doctor', 'detective'];

const finite = (n) => typeof n === 'number' && Number.isFinite(n);

export function makeOnlineEngine({ rng = Math.random } = {}) {
  const enterNight = (s, at) => ({ ...startNight(s), phase: 'night', endsAt: at + s.ms.night, nextAt: null });
  const toDay = (s, at) => ({ ...startDay(s), endsAt: at + s.ms.day, nextAt: null });
  const toVote = (s, at) => ({ ...startVote(s), endsAt: at + s.ms.vote, nextAt: null });

  function finishNight(s, at) {
    const r = resolveNight(s, rng);
    if (r.phase === 'over') return { ...r, endsAt: null, nextAt: null, overBy: 'night' };
    return { ...r, endsAt: null, nextAt: at + DAWN_MS };
  }
  function finishVote(s, at) {
    const r = resolveVote(s);
    if (r.phase === 'over') return { ...r, endsAt: null, nextAt: null, overBy: 'vote' };
    return { ...r, phase: 'result', endsAt: null, nextAt: at + RESULT_MS };
  }

  /** The night ends early when every living power role has acted (Mafia: all living Mafia agree on one target). */
  function nightComplete(s) {
    const living = alive(s);
    const mafia = living.filter((p) => p.role === 'mafia');
    const picks = mafia.map((p) => s.acts[p.id]);
    if (!mafia.length || picks.some((t) => !t) || picks.some((t) => t !== picks[0])) return false;
    return ['doctor', 'detective'].every((r) => {
      const p = living.find((x) => x.role === r);
      return !p || !!s.acts[p.id];
    });
  }

  return {
    init(players, options = {}) {
      const base = baseInit(players, options, rng);
      const daySec = Number(options.daySec) || base.options.discuss * 60;
      return {
        ...base,
        players: base.players.map((p, i) => ({ ...p, color: players[i].color ?? null })),
        hostId: options.hostId || null,
        ready: {}, checks: [], overBy: null,
        endsAt: null, nextAt: null,
        ms: {
          night: (Number(options.nightSec) || NIGHT_MS / 1000) * 1000,
          day: daySec * 1000,
          vote: (Number(options.voteSec) || VOTE_MS / 1000) * 1000,
        },
      };
    },

    reduce(state, action) {
      if (!action || !state) return state;
      const { from, type, payload, at } = action;
      if (!finite(at)) return state;
      const me = byId(state, from);
      const host = from === state.hostId;

      if (type === 'ready') {
        if (state.phase !== 'roles' || !me || state.ready[from]) return state;
        const next = { ...state, ready: { ...state.ready, [from]: true } };
        if (next.players.every((p) => next.ready[p.id])) return enterNight(next, at);
        return next;
      }

      if (type === 'next') {
        if (!host) return state;
        switch (state.phase) {
          case 'roles': return enterNight(state, at);
          case 'night': return finishNight(state, at);
          case 'dawn': return toDay(state, at);
          case 'day': return toVote(state, at);
          case 'vote': return finishVote(state, at);
          case 'result': return enterNight(state, at);
          default: return state;
        }
      }

      if (type === 'pick') {
        if (state.phase !== 'night' || !me?.alive || !POWER.includes(me.role)) return state;
        if (at > state.endsAt) return state;
        const target = payload && payload.target;
        if (typeof target !== 'string' || !targetsFor(state, from).some((p) => p.id === target)) return state;
        // Doctor and Detective lock once. The Mafia may change their mind until they agree.
        if (me.role !== 'mafia' && state.acts[from] !== undefined) return state;
        if (me.role === 'mafia' && state.acts[from] === target) return state;
        let next = { ...state, acts: { ...state.acts, [from]: target } };
        if (me.role === 'detective') next = { ...next, checks: [...state.checks, { night: state.night, id: target, mafia: investigate(state, target) }] };
        return nightComplete(next) ? finishNight(next, at) : next;
      }

      if (type === 'vote') {
        if (state.phase !== 'vote' || !me?.alive || at > state.endsAt) return state;
        const target = payload && payload.target != null ? payload.target : null;
        const next = castVote(state, from, target);
        if (next === state) return state;
        return allVoted(next) ? finishVote(next, at) : next;
      }
      return state;
    },

    tick(state, now) {
      if (!state || !finite(now)) return state;
      switch (state.phase) {
        case 'night': return now >= state.endsAt ? finishNight(state, now) : state;
        case 'dawn': return now >= state.nextAt ? toDay(state, now) : state;
        case 'day': return now >= state.endsAt ? toVote(state, now) : state;
        case 'vote': return now >= state.endsAt ? finishVote(state, now) : state;
        case 'result': return now >= state.nextAt ? enterNight(state, now) : state;
        default: return state;
      }
    },

    publicView(state) {
      if (!state) return null;
      const players = state.players.map((p) => ({ id: p.id, name: p.name, color: p.color, alive: p.alive }));
      const base = { phase: state.phase, night: state.night, hostId: state.hostId, players, winner: state.winner };
      switch (state.phase) {
        case 'roles': return { ...base, ready: Object.keys(state.ready) };
        case 'night': return { ...base, endsAt: state.endsAt, ms: state.ms.night };
        case 'dawn': return { ...base, dawn: { killedId: state.dawn.killedId, saved: state.dawn.saved }, nextAt: state.nextAt };
        case 'day': return { ...base, endsAt: state.endsAt, ms: state.ms.day };
        case 'vote': return { ...base, endsAt: state.endsAt, ms: state.ms.vote, voted: Object.keys(state.votes) };
        case 'result': return { ...base, result: state.voteResult, nextAt: state.nextAt };
        default: {
          const w = state.winner;
          const roles = {};
          for (const p of state.players) roles[p.id] = p.role;
          const winners = state.players
            .filter((p) => (w === 'town' ? !['mafia', 'jester'].includes(p.role) : p.role === (w === 'mafia' ? 'mafia' : 'jester')))
            .map((p) => p.id);
          const last = state.overBy === 'vote'
            ? { kind: 'vote', out: state.voteResult.out, tally: state.voteResult.tally, tie: state.voteResult.tie }
            : { kind: 'night', killedId: state.dawn.killedId, saved: state.dawn.saved };
          return { ...base, roles, winners, last };
        }
      }
    },

    privateView(state, playerId) {
      if (!state) return null;
      const p = byId(state, playerId);
      if (!p) return null;
      const out = {
        role: p.role, alive: p.alive,
        mates: p.role === 'mafia' ? state.players.filter((x) => x.role === 'mafia' && x.id !== p.id).map((x) => ({ id: x.id, name: x.name, alive: x.alive })) : [],
        checks: p.role === 'detective' ? state.checks : [],
      };
      if (state.phase === 'roles') out.ready = !!state.ready[playerId];
      if (state.phase === 'night' && p.alive && POWER.includes(p.role)) {
        out.targets = targetsFor(state, playerId).map((x) => x.id);
        out.pick = state.acts[playerId] ?? null;
        out.teamPicks = {};
        if (p.role === 'mafia') {
          for (const x of alive(state)) if (x.role === 'mafia' && x.id !== playerId && state.acts[x.id]) out.teamPicks[x.id] = state.acts[x.id];
        }
      }
      if (state.phase === 'vote') {
        out.voted = playerId in state.votes;
        out.vote = state.votes[playerId] ?? null;
      }
      return out;
    },
  };
}

export const onlineEngine = makeOnlineEngine();
export default onlineEngine;
