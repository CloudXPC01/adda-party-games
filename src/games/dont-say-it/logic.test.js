import { describe, it, expect } from 'vitest';
import { makeTeams, turnInfo, totalTurns, roundOf, turnScore, skipsLeft, mvp, winner, parseCustom, drawCard, cardKey } from './logic.js';
import { CARDS, PACKS, poolFor } from './data.js';

const mk = (n) => Array.from({ length: n }, (_, i) => ({ id: `p${i}`, name: `P${i}` }));

describe('dont say it logic', () => {
  it('splits into two even teams without losing anyone', () => {
    const [a, b] = makeTeams(mk(7));
    expect(a.length + b.length).toBe(7);
    expect(a.length - b.length).toBe(1);
    expect(new Set([...a, ...b].map((p) => p.id)).size).toBe(7);
  });

  it('turns alternate teams and rotate describers', () => {
    const teams = makeTeams(mk(5), () => 0.5);
    const seq = Array.from({ length: 8 }, (_, n) => turnInfo(teams, n));
    expect(seq.map((t) => t.team)).toEqual([0, 1, 0, 1, 0, 1, 0, 1]);
    expect(seq[0].describer.id).not.toBe(seq[2].describer.id);
    // team of 3 wraps after 3 turns of that team
    expect(turnInfo(teams, 0).describer.id).toBe(turnInfo(teams, 6).describer.id);
  });

  it('counts rounds and turns', () => {
    expect(totalTurns(3)).toBe(6);
    expect(roundOf(0)).toBe(1);
    expect(roundOf(1)).toBe(1);
    expect(roundOf(2)).toBe(2);
  });

  it('scores got +1, buzz -1, skip 0', () => {
    expect(turnScore([{ res: 'got' }, { res: 'got' }, { res: 'buzz' }, { res: 'skip' }])).toBe(1);
    expect(turnScore([])).toBe(0);
  });

  it('skips left', () => {
    expect(skipsLeft(3, 1)).toBe(2);
    expect(skipsLeft(0, 0)).toBe(0);
    expect(skipsLeft(3, 5)).toBe(0);
  });

  it('mvp and winner', () => {
    expect(mvp({ a: { pts: 3, got: 4, buzz: 1 }, b: { pts: 3, got: 3, buzz: 0 } }).id).toBe('a');
    expect(mvp({ a: { pts: 0, got: 0, buzz: 0 } })).toBeNull();
    expect(winner([3, 2])).toBe(0);
    expect(winner([1, 2])).toBe(1);
    expect(winner([2, 2])).toBe(-1);
  });

  it('parses custom cards', () => {
    expect(parseCustom('Sutta')).toEqual({ word: 'Sutta', banned: [] });
    expect(parseCustom('Maggi: noodles, hostel ,masala')).toEqual({ word: 'Maggi', banned: ['noodles', 'hostel', 'masala'] });
    expect(parseCustom('  ')).toBeNull();
    expect(parseCustom(': oops')).toBeNull();
  });

  it('never repeats until the pool is empty, then resets', () => {
    const pool = [{ word: 'A', banned: [] }, { word: 'B', banned: [] }, { word: 'C', banned: [] }];
    let used = [];
    const seen = [];
    for (let i = 0; i < 3; i++) { const r = drawCard(pool, used); used = r.used; seen.push(r.card.word); }
    expect(new Set(seen).size).toBe(3);
    const r = drawCard(pool, used);
    expect(r.used).toEqual([cardKey(r.card)]);
  });

  it('has 250+ cards, 4-5 banned words each, no duplicate words', () => {
    const all = Object.values(CARDS).flat();
    expect(all.length).toBeGreaterThanOrEqual(250);
    for (const c of all) {
      expect(c.banned.length).toBeGreaterThanOrEqual(4);
      expect(c.banned.length).toBeLessThanOrEqual(5);
      expect(c.word.length).toBeGreaterThan(0);
    }
    expect(new Set(all.map(cardKey)).size).toBe(all.length);
    expect(PACKS.every((p) => CARDS[p.id].length >= 40)).toBe(true);
    expect(poolFor('mix').length).toBe(all.length);
  });
});
