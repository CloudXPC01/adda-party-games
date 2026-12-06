import { describe, it, expect } from 'vitest';
import { LETTERS, HARD, makeTeams, turnInfo, randomLetter, resolveLetter, tickInterval, isOver, winner, topSinger } from './logic.js';

const mk = (n) => Array.from({ length: n }, (_, i) => ({ id: `p${i}`, name: `P${i}` }));

describe('antakshari logic', () => {
  it('splits 2..12 players into two non-empty even teams', () => {
    for (let n = 2; n <= 12; n++) {
      const [a, b] = makeTeams(mk(n));
      expect(a.length).toBeGreaterThan(0);
      expect(b.length).toBeGreaterThan(0);
      expect(a.length + b.length).toBe(n);
      expect(Math.abs(a.length - b.length)).toBeLessThanOrEqual(1);
    }
  });

  it('teams alternate and singers rotate', () => {
    const teams = makeTeams(mk(5), () => 0.5);
    expect([0, 1, 2, 3, 4, 5].map((n) => turnInfo(teams, n).team)).toEqual([0, 1, 0, 1, 0, 1]);
    const t0 = [0, 2, 4, 6].map((n) => turnInfo(teams, n).singer.id);
    expect(new Set(t0.slice(0, 3)).size).toBe(3);
    expect(t0[3]).toBe(t0[0]);
  });

  it('random letter respects skipHard and avoid', () => {
    for (let i = 0; i < 300; i++) {
      const l = randomLetter({ skipHard: true, avoid: 'A' });
      expect(LETTERS).toContain(l);
      expect(HARD).not.toContain(l);
      expect(l).not.toBe('A');
    }
  });

  it('hard letters are bumped only when skipping is on', () => {
    expect(resolveLetter('x', false)).toEqual({ letter: 'X', bumped: false });
    const r = resolveLetter('Z', true);
    expect(r.bumped).toBe(true);
    expect(HARD).not.toContain(r.letter);
    expect(resolveLetter('m', true)).toEqual({ letter: 'M', bumped: false });
  });

  it('ticks speed up toward zero', () => {
    expect(tickInterval(30000, 30000)).toBe(1000);
    expect(tickInterval(0, 30000)).toBe(260);
    expect(tickInterval(15000, 30000)).toBeLessThan(tickInterval(25000, 30000));
    expect(tickInterval(5000, 30000)).toBeGreaterThanOrEqual(260);
  });

  it('game over by turn limit; never over in free mode', () => {
    expect(isOver(19, 10)).toBe(false);
    expect(isOver(20, 10)).toBe(true);
    expect(isOver(500, null)).toBe(false);
  });

  it('winner and top singer', () => {
    expect(winner([4, 2])).toBe(0);
    expect(winner([1, 3])).toBe(1);
    expect(winner([2, 2])).toBe(-1);
    expect(topSinger({ a: 2, b: 5, c: 0 })).toEqual({ id: 'b', songs: 5 });
    expect(topSinger({ a: 0 })).toBeNull();
  });
});
