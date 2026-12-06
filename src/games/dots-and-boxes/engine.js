// Dots & Boxes, own phones. Pure: no DOM, no clock of its own (time comes from tick(now)).
// Wraps the one-phone rules in logic.js. logic.js mutates, so every move is applied to a clone.
// No undo online, so `history` is never kept in the state.
import {
  SIZES, newGame, cloneState, applyMove, isLegal, isOver, winners, botMove, lineCount,
} from './logic.js';

export const MAX_SEATS = 4;
export const BOT_DELAY_MS = 700;
const BOT_COLORS = ['#4fe0b5', '#c4b1ff', '#ff8a3d', '#9fe7ff', '#e8e04a'];
const BOT_NAMES = { easy: 'Tofu (bot)', smart: 'Zappy (bot)' };
const hex = (c, fb = '#ffffff') => (/^#[0-9a-f]{3,8}$/i.test(c || '') ? c : fb);

/** Apply one line on a clone and return the next full state (or the same state if illegal). */
function play(state, id) {
  const t = cloneState(state);
  const rec = applyMove(t, id);
  if (!rec) return state;
  const over = isOver(t);
  return {
    ...state,
    lines: t.lines, boxes: t.boxes, sides: t.sides, turn: t.turn, scores: t.scores, drawn: t.drawn,
    last: id, lastBy: rec.player, took: rec.boxes.length, moves: state.moves + 1, botAt: null,
    phase: over ? 'done' : 'play', winners: over ? winners(t) : [],
  };
}

export function makeEngine({ rng = Math.random } = {}) {
  return {
    init(players, options = {}) {
      const n = SIZES.includes(Number(options.size)) ? Number(options.size) : 5;
      const seats = (players || []).slice(0, MAX_SEATS).map((p) => ({ id: p.id, name: p.name, color: hex(p.color), bot: false }));
      let level = ['easy', 'smart'].includes(options.bot) ? options.bot : 'none';
      if (seats.length <= 1 && level === 'none') level = 'easy';
      if (level !== 'none' && seats.length < MAX_SEATS) {
        const used = new Set(seats.map((s) => s.color.toLowerCase()));
        const color = BOT_COLORS.find((c) => !used.has(c)) || BOT_COLORS[0];
        seats.push({ id: `bot-${level}`, name: BOT_NAMES[level], color, bot: true });
      }
      const hasBot = seats.some((s) => s.bot);
      const first = Math.max(0, Math.floor(Number(options.first)) || 0) % seats.length;
      const g = newGame(n, seats.length, first);
      return {
        n, np: seats.length, lines: g.lines, boxes: g.boxes, sides: g.sides, turn: g.turn, scores: g.scores, drawn: 0,
        seats, botLevel: hasBot ? level : 'none', hostId: options.hostId || null, game: Number(options.game) || 0,
        phase: 'play', winners: [], last: -1, lastBy: -1, took: 0, moves: 0, botAt: null,
      };
    },

    reduce(state, action) {
      if (!action || !state) return state;
      const { from, type, payload } = action;
      if (type === 'away') {
        // Host only: a seated player left (or came back). An away seat is played by the easy bot.
        if (!state.hostId || from !== state.hostId || !payload) return state;
        const i = state.seats.findIndex((s) => !s.bot && s.id === payload.id);
        if (i < 0 || !!state.seats[i].away === !!payload.away) return state;
        const seats = state.seats.map((s, k) => (k === i ? { ...s, away: !!payload.away } : s));
        return { ...state, seats, botAt: null };
      }
      if (type !== 'line') return state;
      if (state.phase !== 'play') return state;
      const seat = state.seats[state.turn];
      if (!seat || seat.bot || seat.away || seat.id !== from) return state;
      const id = payload && payload.id;
      if (!Number.isInteger(id) || id < 0 || id >= lineCount(state.n) || state.lines[id] !== -1) return state;
      return play(state, id);
    },

    tick(state, now) {
      if (!state || state.phase !== 'play' || typeof now !== 'number') return state;
      const seat = state.seats[state.turn];
      if (!seat || !(seat.bot || seat.away)) return state;
      if (state.botAt == null) return { ...state, botAt: now + BOT_DELAY_MS };
      if (now < state.botAt) return state;
      const t = cloneState(state);
      const id = botMove(t, seat.bot ? state.botLevel : 'easy', rng);
      if (id < 0 || !isLegal(state, id)) return state;
      return play(state, id);
    },

    publicView(state) {
      return {
        n: state.n, lines: state.lines, boxes: state.boxes, scores: state.scores, turn: state.turn, drawn: state.drawn,
        seats: state.seats, phase: state.phase, winners: state.winners, last: state.last, lastBy: state.lastBy,
        took: state.took, again: state.took > 0 && state.phase === 'play', moves: state.moves, game: state.game,
        botLevel: state.botLevel, total: state.n * state.n,
      };
    },

    privateView() { return null; },
  };
}

export const engine = makeEngine();
export default engine;
