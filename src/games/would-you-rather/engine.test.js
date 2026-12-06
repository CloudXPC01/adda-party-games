import { describe, it, expect } from 'vitest';
import { makeEngine, buildDeck, split, minorityOf, parsePair, titles, PICK_MS, DEFEND_MS, CALM_MS } from './engine.js';
import { PAIRS } from './data.js';

const P = ['a', 'b', 'c', 'd'].map((id) => ({ id, name: id.toUpperCase(), color: '#fff' }));
const pool = Array.from({ length: 8 }, (_, i) => ({ id: `t${i}`, level: 1, a: `A${i}`, b: `B${i}` }));
const eng = makeEngine({ pool, rng: () => 0.4 });
const opts = { heat: 1, rounds: 3, hostId: 'a' };
const pick = (from, side, at = 1000) => ({ from, type: 'pick', payload: { side }, at });
const all = (s, sides, at = 1000) => P.reduce((st, p, i) => eng.reduce(st, pick(p.id, sides[i], at)), s);

describe('data', () => {
  it('has 100+ pairs over four heat levels, unique ids, both options filled', () => {
    expect(PAIRS.length).toBeGreaterThanOrEqual(100);
    expect(new Set(PAIRS.map((p) => p.id)).size).toBe(PAIRS.length);
    for (const l of [1, 2, 3, 4]) expect(PAIRS.filter((p) => p.level === l).length).toBeGreaterThanOrEqual(25);
    expect(PAIRS.every((p) => p.a && p.b)).toBe(true);
  });
});

describe('helpers', () => {
  it('split and minority', () => {
    expect(split({ x: 'a', y: 'a', z: 'b' })).toEqual({ a: 2, b: 1, minority: 'b' });
    expect(minorityOf(2, 2)).toBeNull();
    expect(minorityOf(4, 0)).toBeNull();
    expect(minorityOf(1, 3)).toBe('a');
  });
  it('parses custom pairs', () => {
    expect(parsePair('Fly | Swim')).toEqual({ a: 'Fly', b: 'Swim' });
    expect(parsePair('Fly or swim')).toEqual({ a: 'Fly', b: 'swim' });
    expect(parsePair('just one')).toBeNull();
    expect(parsePair(' | x')).toBeNull();
  });
  it('builds decks that avoid used pairs', () => {
    const d = buildDeck(pool, { heat: 1, count: 3, used: ['t0', 't1', 't2', 't3', 't4'] });
    expect(d.every((x) => ['t5', 't6', 't7'].includes(x.id))).toBe(true);
    expect(buildDeck(pool, { heat: 1, count: 0 })).toHaveLength(8);
    expect(buildDeck(pool, { heat: 1, count: 2, custom: [{ a: 'x', b: 'y' }] }).length).toBe(2);
  });
});

describe('online play', () => {
  it('collects picks, rejects bad input, reveals when all picked', () => {
    let s = eng.init(P, opts);
    expect(eng.reduce(s, pick('zz', 'a'))).toBe(s);
    expect(eng.reduce(s, pick('a', 'c'))).toBe(s);
    s = eng.reduce(s, pick('a', 'a'));
    expect(eng.reduce(s, pick('a', 'b'))).toBe(s);
    s = all(s, ['a', 'a', 'b', 'a']);
    expect(s.phase).toBe('reveal');
    expect(s.result).toMatchObject({ a: 3, b: 1, minority: 'b', defenders: ['c'] });
    expect(s.nextAt).toBe(1000 + DEFEND_MS);
  });
  it('picks are secret until the reveal', () => {
    let s = eng.init(P, opts);
    s = eng.reduce(s, pick('a', 'a'));
    expect(JSON.stringify(eng.publicView(s))).not.toContain('"picks"');
    expect(eng.privateView(s, 'a')).toEqual({ pick: 'a' });
    expect(eng.privateView(s, 'b')).toEqual({ pick: null });
  });
  it('even split or unanimous has no defenders and a shorter pause', () => {
    let s = all(eng.init(P, opts), ['a', 'a', 'b', 'b']);
    expect(s.result.minority).toBeNull();
    expect(s.nextAt).toBe(1000 + CALM_MS);
    s = all(eng.init(P, opts), ['b', 'b', 'b', 'b']);
    expect(s.result.minority).toBeNull();
  });
  it('timer reveals with whoever picked; nobody picking changes no stats', () => {
    let s = eng.tick(eng.init(P, opts), 0);
    expect(s.endsAt).toBe(PICK_MS);
    s = eng.reduce(s, pick('a', 'a', 5)); s = eng.reduce(s, pick('b', 'b', 5));
    s = eng.tick(s, PICK_MS);
    expect(s.phase).toBe('reveal');
    let e = eng.tick(eng.tick(eng.init(P, opts), 0), PICK_MS);
    expect(e.result).toMatchObject({ a: 0, b: 0, minority: null });
    expect(e.stats.a.played).toBe(0);
  });
  it('tracks agreement stats', () => {
    let s = all(eng.init(P, opts), ['a', 'a', 'b', 'a']);
    expect(s.stats.a).toEqual({ agree: 1, minor: 0, played: 1 });
    expect(s.stats.c).toEqual({ agree: 0, minor: 1, played: 1 });
    const t = titles(P, s.stats);
    expect(t.hive).toEqual(['a', 'b', 'd']);
    expect(t.wolf).toEqual(['c']);
  });
  it('who may skip the defence: host or a defender, not other players', () => {
    const s = all(eng.init(P, opts), ['a', 'a', 'b', 'a']);
    const nx = (from) => eng.reduce(s, { from, type: 'next', payload: null, at: 2000 });
    expect(nx('b')).toBe(s);
    expect(nx('c').round).toBe(1);
    expect(nx('a').round).toBe(1);
  });
  it('auto-advances and ends after the last round', () => {
    let s = eng.init(P, { ...opts, rounds: 2 });
    for (let r = 0; r < 2; r++) {
      s = eng.tick(s, 0);
      s = all(s, ['a', 'a', 'b', 'b']);
      s = eng.tick(s, 1000 + CALM_MS);
    }
    expect(s.phase).toBe('done');
    const pub = eng.publicView(s);
    expect(pub.log).toHaveLength(2);
    expect(JSON.parse(JSON.stringify(pub))).toEqual(pub);
  });
});

describe('one phone', () => {
  it('tally sets the split without individual picks', () => {
    let s = eng.init(P, { ...opts, manual: true });
    expect(eng.reduce(s, pick('a', 'a'))).toBe(s);
    expect(eng.reduce(s, { from: null, type: 'tally', payload: { a: 9 }, at: 1 })).toBe(s);
    s = eng.reduce(s, { from: null, type: 'tally', payload: { a: 1 }, at: 1 });
    expect(s.result).toMatchObject({ a: 1, b: 3, minority: 'a', defenders: [] });
    expect(s.nextAt).toBeNull();
    expect(eng.tick(s, 99999999)).toBe(s);
    s = eng.reduce(s, { from: null, type: 'next', payload: null, at: 2 });
    expect(s.round).toBe(1);
    expect(s.log).toHaveLength(1);
  });
});
