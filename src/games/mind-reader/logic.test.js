import { describe, it, expect } from 'vitest';
import { score, makeTeams, turnPlanner, leader, randomTarget, MIN_TARGET, MAX_TARGET } from './logic.js';
import { PAIRS } from './data.js';

const mk = (n) => Array.from({ length: n }, (_, i) => ({ id: `p${i}`, name: `P${i}` }));

describe('mind reader logic', () => {
  it('scores 4/3/2/0 by distance', () => {
    expect(score(50, 50)).toBe(4);
    expect(score(50, 54)).toBe(4);
    expect(score(50, 58)).toBe(3);
    expect(score(50, 40)).toBe(3);
    expect(score(50, 64)).toBe(2);
    expect(score(50, 70)).toBe(0);
  });

  it('target stays on the dial with room for the edge zone', () => {
    for (let i = 0; i < 200; i++) { const t = randomTarget(); expect(t).toBeGreaterThanOrEqual(MIN_TARGET); expect(t).toBeLessThanOrEqual(MAX_TARGET); }
  });

  it('teams: none under 4 players, even split otherwise', () => {
    expect(makeTeams(mk(2))).toBeNull();
    expect(makeTeams(mk(3))).toBeNull();
    const t = makeTeams(mk(7));
    expect(t[0].length + t[1].length).toBe(7);
    expect(Math.abs(t[0].length - t[1].length)).toBe(1);
  });

  it('turn planner: teams alternate and givers rotate', () => {
    const teams = makeTeams(mk(4));
    const plan = turnPlanner(mk(4), teams);
    expect(plan(0).team).toBe(0); expect(plan(1).team).toBe(1); expect(plan(2).team).toBe(0);
    expect(plan(0).giver.id).not.toBe(plan(2).giver.id);
    expect(plan(0).guessers).toHaveLength(1);
    expect(plan(0).guessers.some((g) => g.id === plan(0).giver.id)).toBe(false);
  });

  it('ffa planner: everyone else guesses', () => {
    const plan = turnPlanner(mk(3), null);
    expect(plan(0).guessers.map((p) => p.id)).toEqual(['p1', 'p2']);
    expect(plan(3).giver.id).toBe('p0');
  });

  it('leader needs the goal and no tie', () => {
    expect(leader({ a: 8, b: 9 }, 10)).toBeNull();
    expect(leader({ a: 10, b: 10 }, 10)).toBeNull();
    expect(leader({ a: 11, b: 10 }, 10)).toBe('a');
  });

  it('has 120+ unique spectrum pairs', () => {
    expect(PAIRS.length).toBeGreaterThanOrEqual(120);
    expect(new Set(PAIRS.map((p) => p.join('|'))).size).toBe(PAIRS.length);
  });
});
