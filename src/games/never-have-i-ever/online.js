// Never Have I Ever, own phones. Pure: no DOM, no clock of its own (time comes from action.at and tick(now)).
// Every round: the prompt shows on every phone, each living player taps "I have" or "Never" on their own phone
// (timer; the host can close early), then everyone sees who HAS and those players fold a finger.
// Same finger rules as the one-phone game (engine.js): out at 0, last one standing / shared win / most fingers.
import { buildDeck, replay, standings, aliveIds } from './engine.js';
import { PROMPTS } from './data.js';

export const ASK_MS = 20000;
export const REVEAL_MS = 7000;

const topLives = (state) => {
  const { lives } = replay(state.pl, state.fingers, state.log);
  const max = Math.max(...state.pl.map((p) => lives[p.id]));
  return state.pl.filter((p) => lives[p.id] === max).map((p) => p.id);
};

function toReveal(state, at) {
  const before = aliveIds(state);
  const have = before.filter((id) => state.answers[id] === 'have');
  const never = before.filter((id) => state.answers[id] === 'never');
  const silent = before.filter((id) => !state.answers[id]);
  const next = { ...state, log: [...state.log, { losers: have }] };
  const after = aliveIds(next);
  const newlyOut = before.filter((id) => !after.includes(id));
  let ending = null;
  if (after.length === 0) ending = { reason: 'wipeout', winners: before };
  else if (after.length === 1 && state.pl.length > 1) ending = { reason: 'last', winners: after };
  else if (next.log.length >= next.deck.length) ending = { reason: 'prompts', winners: topLives(next) };
  return {
    ...next, phase: 'reveal', endsAt: null, reveal: { have, never, silent, newlyOut }, ending,
    nextAt: at + REVEAL_MS + (newlyOut.length ? 1500 : 0),
  };
}

function advance(state) {
  if (state.ending) return { ...state, phase: 'done', reason: state.ending.reason, winners: state.ending.winners, endsAt: null, nextAt: null };
  return { ...state, phase: 'ask', round: state.round + 1, answers: {}, reveal: null, ending: null, endsAt: null, nextAt: null };
}

export function makeOnlineEngine({ rng = Math.random, pool = PROMPTS } = {}) {
  return {
    init(players, options = {}) {
      const pl = (players || []).map((p) => ({ id: p.id, name: p.name, color: p.color }));
      const heat = Number(options.heat) || 2;
      const f = Math.floor(Number(options.fingers));
      const fingers = f >= 1 && f <= 10 ? f : 5;
      const deck = Array.isArray(options.deck) && options.deck.length
        ? options.deck
        : buildDeck(pool, { heat, used: options.used, custom: options.custom, rng });
      return {
        phase: 'ask', round: 0, deck, pl, fingers, log: [], hostId: options.hostId || null,
        askMs: (Number(options.askSec) || ASK_MS / 1000) * 1000,
        answers: {}, endsAt: null, nextAt: null, reveal: null, ending: null, winners: [], reason: null,
      };
    },

    reduce(state, action) {
      if (!action || !state) return state;
      const { from, type, payload, at } = action;
      if (typeof at !== 'number' || !Number.isFinite(at)) return state;
      const host = from === state.hostId;

      if (type === 'answer') {
        if (state.phase !== 'ask') return state;
        const alive = aliveIds(state);
        if (!alive.includes(from) || from in state.answers) return state;
        const say = payload && payload.say;
        if (say !== 'have' && say !== 'never') return state;
        if (state.endsAt != null && at > state.endsAt) return state;
        const next = { ...state, answers: { ...state.answers, [from]: say } };
        if (alive.every((id) => id in next.answers)) return toReveal(next, at);
        return next;
      }
      if (type === 'close') {
        if (state.phase !== 'ask' || !host) return state;
        return toReveal(state, at);
      }
      if (type === 'skip') {
        if (state.phase !== 'ask' || !host || state.round + 1 >= state.deck.length) return state;
        const deck = state.deck.slice();
        const [cur] = deck.splice(state.round, 1);
        deck.push(cur);
        return { ...state, deck, answers: {}, endsAt: null };
      }
      if (type === 'next') {
        if (state.phase !== 'reveal' || !host) return state;
        return advance(state);
      }
      if (type === 'finish') {
        if (state.phase === 'done' || !host) return state;
        return { ...state, phase: 'done', reason: 'early', winners: topLives(state), answers: {}, endsAt: null, nextAt: null, reveal: null };
      }
      return state;
    },

    tick(state, now) {
      if (!state) return state;
      if (state.phase === 'ask') {
        if (state.endsAt == null) return { ...state, endsAt: now + state.askMs };
        if (now >= state.endsAt) return toReveal(state, state.endsAt);
      }
      if (state.phase === 'reveal' && state.nextAt != null && now >= state.nextAt) return advance(state);
      return state;
    },

    publicView(state) {
      if (!state) return null;
      const { lives } = replay(state.pl, state.fingers, state.log);
      const players = state.pl.map((p) => ({ id: p.id, name: p.name, color: p.color, lives: lives[p.id], out: lives[p.id] <= 0 }));
      const base = { phase: state.phase, round: state.round, players, fingers: state.fingers, hostId: state.hostId, total: state.deck.length };
      const cur = state.deck[state.round];
      if (state.phase === 'ask') {
        return { ...base, text: cur.text, level: cur.level, answered: Object.keys(state.answers), endsAt: state.endsAt, askMs: state.askMs, canSkip: state.round + 1 < state.deck.length };
      }
      if (state.phase === 'reveal') {
        return { ...base, text: cur.text, level: cur.level, reveal: state.reveal, nextAt: state.nextAt, last: !!state.ending };
      }
      const rank = standings(state).map((p) => ({ id: p.id, lives: p.lives, out: p.lives <= 0 }));
      const lost = {};
      for (const p of state.pl) lost[p.id] = state.fingers - lives[p.id];
      return { ...base, winners: state.winners, reason: state.reason, rounds: state.log.length, rank, lost };
    },

    privateView(state, playerId) {
      if (!state || state.phase !== 'ask') return null;
      return { say: state.answers[playerId] ?? null };
    },
  };
}

/** Fun stat for the final screen: who lost the most fingers (ties share). Null when nobody lost any. */
export function mostExperienced(players, lost) {
  const rows = (players || []).map((p) => ({ p, n: (lost || {})[p.id] || 0 }));
  const max = Math.max(0, ...rows.map((r) => r.n));
  if (max <= 0) return null;
  return { n: max, players: rows.filter((r) => r.n === max).map((r) => r.p) };
}

export const onlineEngine = makeOnlineEngine();
export default onlineEngine;
