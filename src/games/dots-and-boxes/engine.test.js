import { describe, it, expect } from 'vitest';
import { makeEngine, BOT_DELAY_MS } from './engine.js';
import { lineCount } from './logic.js';

const P = ['a', 'b', 'c', 'd', 'e'].map((id, i) => ({ id, name: id.toUpperCase(), color: ['#ff0000', '#00ff00', '#0000ff', '#ffff00', '#ff00ff'][i] }));
const eng = makeEngine({ rng: () => 0.3 });
const mk = (n = 2, o = {}) => eng.init(P.slice(0, n), { size: 4, hostId: 'a', bot: 'none', ...o });
const line = (s, from, id) => eng.reduce(s, { from, type: 'line', payload: { id }, at: 1 });

describe('init', () => {
  it('seats players in order, extra players watch, cap 4', () => {
    const s = eng.init(P, { size: 4, hostId: 'a' });
    expect(s.seats.map((x) => x.id)).toEqual(['a', 'b', 'c', 'd']);
    expect(s.np).toBe(4);
    expect(s.history).toBeUndefined();
    expect(s.lines).toHaveLength(lineCount(4));
  });
  it('adds a bot when asked and there is room, never when full', () => {
    expect(mk(2, { bot: 'smart' }).seats.at(-1)).toMatchObject({ bot: true, name: 'Zappy (bot)' });
    expect(eng.init(P, { size: 4, bot: 'easy' }).seats.every((x) => !x.bot)).toBe(true);
  });
  it('a lone player always gets a bot', () => {
    const s = mk(1);
    expect(s.seats).toHaveLength(2);
    expect(s.botLevel).toBe('easy');
  });
  it('falls back to size 5 and rotates the first player', () => {
    expect(eng.init(P.slice(0, 2), { size: 99, bot: 'none' }).n).toBe(5);
    expect(mk(2, { first: 1 }).turn).toBe(1);
  });
});

describe('line', () => {
  it('only the player whose turn it is, never mutating', () => {
    const s = mk();
    const before = JSON.stringify(s);
    expect(line(s, 'b', 0)).toBe(s);
    const t = line(s, 'a', 0);
    expect(JSON.stringify(s)).toBe(before);
    expect(t.lines[0]).toBe(0);
    expect(t.turn).toBe(1);
    expect(t.last).toBe(0);
    expect(t.drawn).toBe(1);
  });
  it('rejects taken, out of range, non-integer, unknown type, watchers', () => {
    const s = line(mk(), 'a', 0);
    expect(line(s, 'b', 0)).toBe(s);
    expect(line(s, 'b', -1)).toBe(s);
    expect(line(s, 'b', 9999)).toBe(s);
    expect(line(s, 'b', 1.5)).toBe(s);
    expect(line(s, 'b', '3')).toBe(s);
    expect(line(s, 'zed', 3)).toBe(s);
    expect(eng.reduce(s, { from: 'b', type: 'undo', at: 1 })).toBe(s);
  });
  it('completing a box keeps the turn and scores', () => {
    // 4x4: box 0 lines = top 0, bottom 4, left 20, right 21
    let s = mk();
    s = line(s, 'a', 0); s = line(s, 'b', 4); s = line(s, 'a', 20);
    expect(s.turn).toBe(1);
    s = line(s, 'b', 21);
    expect(s.boxes[0]).toBe(1);
    expect(s.scores).toEqual([0, 1]);
    expect(s.turn).toBe(1);
    expect(eng.publicView(s).again).toBe(true);
    expect(eng.publicView(s).took).toBe(1);
  });
});

describe('bot', () => {
  it('waits the bot delay in tick, then moves', () => {
    let s = mk(1);
    s = line(s, 'a', 0);
    expect(s.seats[s.turn].bot).toBe(true);
    const t1 = eng.tick(s, 1000);
    expect(t1.botAt).toBe(1000 + BOT_DELAY_MS);
    expect(eng.tick(t1, 1200)).toBe(t1);
    const t2 = eng.tick(t1, 1000 + BOT_DELAY_MS);
    expect(t2.drawn).toBe(2);
    expect(t2.botAt).toBeNull();
  });
  it('humans cannot play the bot seat and tick ignores human turns', () => {
    const s = mk(1);
    expect(eng.tick(s, 5)).toBe(s);
    const t = line(s, 'a', 0);
    expect(line(t, 'bot-easy', 1)).toBe(t);
  });
});

describe('full game', () => {
  it('two humans play every line, then winners and results', () => {
    let s = mk(2);
    const total = lineCount(4);
    for (let id = 0; id < total; id++) s = line(s, s.seats[s.turn].id, id);
    expect(s.phase).toBe('done');
    expect(s.scores[0] + s.scores[1]).toBe(16);
    expect(s.winners.length).toBeGreaterThan(0);
    const v = eng.publicView(s);
    expect(v.phase).toBe('done');
    expect(v.again).toBe(false);
    expect(eng.privateView(s, 'a')).toBeNull();
    expect(line(s, 'a', 0)).toBe(s);
    expect(() => JSON.stringify(v)).not.toThrow();
  });
  it('human vs bot finishes through ticks', () => {
    const e = makeEngine();
    let s = e.init(P.slice(0, 1), { size: 4, bot: 'easy', hostId: 'a' });
    let now = 0;
    for (let guard = 0; guard < 5000 && s.phase === 'play'; guard++) {
      now += 400;
      if (s.seats[s.turn].bot) s = e.tick(s, now);
      else { const id = s.lines.findIndex((x) => x === -1); s = e.reduce(s, { from: 'a', type: 'line', payload: { id }, at: now }); }
    }
    expect(s.phase).toBe('done');
    expect(s.scores[0] + s.scores[1]).toBe(16);
  });
});

describe('away seats (player left mid-game)', () => {
  const E2 = makeEngine({ rng: () => 0 });
  const ps = [{ id: 'h', name: 'Host', color: '#ff0000' }, { id: 'b', name: 'B', color: '#00ff00' }];
  const start = () => E2.init(ps, { hostId: 'h', size: 4, first: 1 });

  it('only the host can mark a seat away', () => {
    const s = start();
    expect(E2.reduce(s, { from: 'b', type: 'away', payload: { id: 'b', away: true } })).toBe(s);
    const t = E2.reduce(s, { from: 'h', type: 'away', payload: { id: 'b', away: true } });
    expect(t.seats[1].away).toBe(true);
  });

  it('the bot plays an away seat so the game does not stall', () => {
    let s = E2.reduce(start(), { from: 'h', type: 'away', payload: { id: 'b', away: true } });
    expect(s.turn).toBe(1);
    s = E2.tick(s, 1000);
    s = E2.tick(s, 1000 + BOT_DELAY_MS);
    expect(s.moves).toBe(1);
  });

  it('an away player cannot move, and can after coming back', () => {
    let s = E2.reduce(start(), { from: 'h', type: 'away', payload: { id: 'b', away: true } });
    expect(E2.reduce(s, { from: 'b', type: 'line', payload: { id: 0 } })).toBe(s);
    s = E2.reduce(s, { from: 'h', type: 'away', payload: { id: 'b', away: false } });
    expect(E2.reduce(s, { from: 'b', type: 'line', payload: { id: 0 } }).moves).toBe(1);
  });
});
