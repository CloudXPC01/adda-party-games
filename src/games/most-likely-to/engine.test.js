import { describe, it, expect } from 'vitest';
import { makeEngine, buildDeck, tally, winnersOf, REVEAL_MS, VOTE_MS } from './engine.js';
import { PROMPTS } from './data.js';

const P = [{ id: 'a', name: 'Aman', color: '#fff' }, { id: 'b', name: 'Bela', color: '#000' }, { id: 'c', name: 'Chai', color: '#f00' }];
const pool = Array.from({ length: 12 }, (_, i) => ({ id: `t${i}`, level: 1, text: `thing ${i}` }));
const eng = makeEngine({ pool, rng: () => 0.3 });
const vote = (from, target, at = 1000) => ({ from, type: 'vote', payload: { target }, at });
const opts = { heat: 1, rounds: 3, hostId: 'a' };

describe('data', () => {
  it('has 100+ prompts over four heat levels, unique ids', () => {
    expect(PROMPTS.length).toBeGreaterThanOrEqual(100);
    expect(new Set(PROMPTS.map((p) => p.id)).size).toBe(PROMPTS.length);
    for (const l of [1, 2, 3, 4]) expect(PROMPTS.filter((p) => p.level === l).length).toBeGreaterThanOrEqual(25);
  });
});

describe('deck', () => {
  it('respects count, heat and avoids used ids while fresh ones last', () => {
    const d = buildDeck(pool, { heat: 1, count: 5, used: ['t0', 't1', 't2', 't3', 't4', 't5', 't6'] });
    expect(d).toHaveLength(5);
    expect(d.every((x) => ['t7', 't8', 't9', 't10', 't11'].includes(x.id))).toBe(true);
  });
  it('recycles used ones when fresh run out, and endless = everything', () => {
    const d = buildDeck(pool, { heat: 1, count: 5, used: pool.map((p) => p.id) });
    expect(d).toHaveLength(5);
    expect(buildDeck(pool, { heat: 1, count: 0 })).toHaveLength(12);
  });
  it('filters out higher heat prompts and mixes in custom ones', () => {
    const mixed = [...pool, { id: 'hot', level: 3, text: 'hot' }];
    expect(buildDeck(mixed, { heat: 2, count: 0 }).some((x) => x.id === 'hot')).toBe(false);
    expect(buildDeck(pool, { heat: 1, count: 0, custom: ['my own'] }).some((x) => x.text === 'my own')).toBe(true);
  });
});

describe('tally', () => {
  it('counts votes and finds ties', () => {
    const c = tally({ a: 'b', b: 'b', c: 'a' }, ['a', 'b', 'c']);
    expect(c).toEqual({ a: 1, b: 2, c: 0 });
    expect(winnersOf(c)).toEqual(['b']);
    expect(winnersOf({ a: 1, b: 1, c: 0 }).sort()).toEqual(['a', 'b']);
    expect(winnersOf({ a: 0, b: 0 })).toEqual([]);
  });
});

describe('online voting', () => {
  it('rejects self votes by default, allows them when enabled', () => {
    let s = eng.init(P, opts);
    expect(eng.reduce(s, vote('a', 'a'))).toBe(s);
    s = eng.init(P, { ...opts, selfVote: true });
    expect(eng.reduce(s, vote('a', 'a')).votes.a).toBe('a');
  });
  it('rejects strangers, bad targets, double votes', () => {
    const s = eng.init(P, opts);
    expect(eng.reduce(s, vote('zzz', 'a'))).toBe(s);
    expect(eng.reduce(s, vote('a', 'nobody'))).toBe(s);
    const s2 = eng.reduce(s, vote('a', 'b'));
    expect(eng.reduce(s2, vote('a', 'c'))).toBe(s2);
  });
  it('reveals as soon as everyone has voted and awards the winner', () => {
    let s = eng.init(P, opts);
    s = eng.reduce(s, vote('a', 'b'));
    s = eng.reduce(s, vote('c', 'b'));
    expect(s.phase).toBe('vote');
    s = eng.reduce(s, vote('b', 'a'));
    expect(s.phase).toBe('reveal');
    expect(s.result.winners).toEqual(['b']);
    expect(s.awards.b).toHaveLength(1);
    expect(s.nextAt).toBe(1000 + REVEAL_MS);
  });
  it('ties give both an award; nobody voting gives none', () => {
    let s = eng.init(P, { ...opts, selfVote: true });
    s = eng.reduce(s, vote('a', 'a')); s = eng.reduce(s, vote('b', 'b')); s = eng.reduce(s, vote('c', 'a'));
    s = eng.reduce(s, { from: 'a', type: 'next', payload: null, at: 2000 });
    expect(s.round).toBe(1);
    const t = eng.tick(eng.tick(s, 0), VOTE_MS + 1);
    expect(t.phase).toBe('reveal');
    expect(t.result.winners).toEqual([]);
  });
  it('timer: tick sets the deadline, then reveals', () => {
    let s = eng.init(P, opts);
    s = eng.tick(s, 5000);
    expect(s.endsAt).toBe(5000 + VOTE_MS);
    s = eng.reduce(s, vote('a', 'b', 6000));
    s = eng.tick(s, 5000 + VOTE_MS);
    expect(s.phase).toBe('reveal');
    expect(s.result.winners).toEqual(['b']);
    expect(eng.reduce(eng.tick(eng.init(P, opts), 0), vote('a', 'b', VOTE_MS + 10)).votes).toEqual({});
  });
  it('auto-advances after the reveal and finishes after the last round', () => {
    let s = eng.init(P, { ...opts, rounds: 2 });
    for (let r = 0; r < 2; r++) {
      s = eng.tick(s, 0);
      s = eng.reduce(s, vote('a', 'b')); s = eng.reduce(s, vote('b', 'c')); s = eng.reduce(s, vote('c', 'b'));
      s = eng.tick(s, 1000 + REVEAL_MS);
    }
    expect(s.phase).toBe('done');
    expect(s.awards.b).toHaveLength(2);
  });
  it('only the host can end early or skip ahead online', () => {
    let s = eng.init(P, opts);
    expect(eng.reduce(s, { from: 'b', type: 'finish', payload: null, at: 1 }).phase).toBe('vote');
    expect(eng.reduce(s, { from: 'a', type: 'finish', payload: null, at: 1 }).phase).toBe('done');
  });
});

describe('privacy', () => {
  it('public view never shows who voted for whom during voting', () => {
    let s = eng.init(P, opts);
    s = eng.reduce(s, vote('a', 'b'));
    const pub = JSON.stringify(eng.publicView(s));
    expect(pub).not.toContain('"votes"');
    expect(eng.publicView(s).voted).toEqual(['a']);
    expect(eng.privateView(s, 'a')).toEqual({ vote: 'b' });
    expect(eng.privateView(s, 'b')).toEqual({ vote: null });
    expect(JSON.parse(JSON.stringify(eng.publicView(s)))).toEqual(eng.publicView(s));
  });
});

describe('local modes', () => {
  it('point mode: decide awards one or several, empty means nobody', () => {
    const m = { ...opts, manual: true, localMode: 'point' };
    let s = eng.init(P, m);
    expect(s.point).toBe(true);
    expect(eng.reduce(s, vote('a', 'b')).votes).toEqual({});
    s = eng.reduce(s, { from: 'x', type: 'decide', payload: { winners: ['a', 'c', 'ghost'] }, at: 1 });
    expect(s.result.winners).toEqual(['a', 'c']);
    expect(s.nextAt).toBeNull();
    s = eng.reduce(s, { from: 'x', type: 'next', payload: null, at: 2 });
    s = eng.reduce(s, { from: 'x', type: 'decide', payload: { winners: [] }, at: 3 });
    expect(s.result.winners).toEqual([]);
  });
  it('secret mode: votes from each player on one phone, swap moves a prompt to the end', () => {
    const m = { ...opts, manual: true, localMode: 'secret' };
    let s = eng.init(P, m);
    expect(s.point).toBe(false);
    const first = s.deck[0].id;
    s = eng.reduce(s, { from: 'x', type: 'swap', payload: null, at: 1 });
    expect(s.deck[0].id).not.toBe(first);
    expect(s.deck[s.deck.length - 1].id).toBe(first);
    s = eng.reduce(s, vote('a', 'b')); s = eng.reduce(s, vote('b', 'c')); s = eng.reduce(s, vote('c', 'b'));
    expect(s.phase).toBe('reveal');
    expect(eng.tick(s, 999999)).toBe(s); // manual never auto-advances
  });
});
