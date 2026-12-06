import { describe, it, expect } from 'vitest';
import { makeEngine, buildDeck, replay, standings, aliveIds } from './engine.js';
import { PROMPTS } from './data.js';

const P = ['a', 'b', 'c'].map((id) => ({ id, name: id.toUpperCase(), color: '#fff' }));
const pool = Array.from({ length: 10 }, (_, i) => ({ id: `t${i}`, level: 1, text: `t${i}` }));
const eng = makeEngine({ pool, rng: () => 0.5 });
const go = (s, losers) => eng.reduce(s, { type: 'confirm', payload: { losers } });

describe('data', () => {
  it('has 100+ prompts over four heat levels with unique ids', () => {
    expect(PROMPTS.length).toBeGreaterThanOrEqual(100);
    expect(new Set(PROMPTS.map((p) => p.id)).size).toBe(PROMPTS.length);
    for (const l of [1, 2, 3, 4]) expect(PROMPTS.filter((p) => p.level === l).length).toBeGreaterThanOrEqual(25);
  });
});

describe('deck', () => {
  it('covers every prompt at that heat, unused first', () => {
    const d = buildDeck(pool, { heat: 1, used: ['t0', 't1'] });
    expect(d).toHaveLength(10);
    expect(d.slice(8).map((x) => x.id).sort()).toEqual(['t0', 't1']);
    expect(buildDeck(PROMPTS, { heat: 1 }).every((x) => x.level === 1)).toBe(true);
    expect(buildDeck(pool, { heat: 1, custom: ['mine'] })).toHaveLength(11);
  });
});

describe('fingers', () => {
  it('starts everyone with the chosen number, defaulting to 5 for bad input (0, junk)', () => {
    expect(replay(eng.init(P, { fingers: 3, heat: 1 }).pl, 3, []).lives).toEqual({ a: 3, b: 3, c: 3 });
    expect(eng.init(P, { fingers: 0, heat: 1 }).fingers).toBe(5);
    expect(eng.init(P, { fingers: '10', heat: 1 }).fingers).toBe(10);
  });
  it('takes one finger from each player who has done it', () => {
    let s = eng.init(P, { fingers: 3, heat: 1 });
    s = go(s, ['a', 'c', 'a', 'nobody']);
    expect(replay(s.pl, s.fingers, s.log).lives).toEqual({ a: 2, b: 3, c: 2 });
    expect(s.round).toBe(1);
  });
  it('eliminates at zero and crowns the last player standing', () => {
    let s = eng.init(P, { fingers: 1, heat: 1 });
    s = go(s, ['a']);
    expect(aliveIds(s)).toEqual(['b', 'c']);
    expect(s.phase).toBe('play');
    s = go(s, ['a', 'b']); // a is already out: ignored
    expect(s.phase).toBe('done');
    expect(s.winners).toEqual(['c']);
    expect(s.reason).toBe('last');
  });
  it('everyone going out together is a shared win', () => {
    let s = eng.init(P.slice(0, 2), { fingers: 1, heat: 1 });
    s = go(s, ['a', 'b']);
    expect(s.phase).toBe('done');
    expect(s.winners).toEqual(['a', 'b']);
    expect(s.reason).toBe('wipeout');
  });
  it('when prompts run out, most fingers wins (ties share)', () => {
    let s = eng.init(P, { fingers: 5, heat: 1, deck: [{ id: '1', text: 'x', level: 1 }, { id: '2', text: 'y', level: 1 }] });
    s = go(s, ['a']);
    s = go(s, ['a', 'b']);
    expect(s.phase).toBe('done');
    expect(s.reason).toBe('prompts');
    expect(s.winners).toEqual(['c']);
    let t = eng.init(P, { fingers: 5, heat: 1, deck: [{ id: '1', text: 'x', level: 1 }] });
    t = go(t, []);
    expect(t.winners).toEqual(['a', 'b', 'c']);
  });
  it('ignores moves once finished', () => {
    let s = eng.init(P, { fingers: 1, heat: 1 });
    s = go(go(s, ['a']), ['b']);
    expect(s.phase).toBe('done');
    expect(go(s, ['c'])).toBe(s);
  });
});

describe('undo, skip, finish', () => {
  it('undo restores fingers and goes back a prompt, even from the results screen', () => {
    let s = eng.init(P, { fingers: 1, heat: 1 });
    s = go(go(s, ['a']), ['b']);
    expect(s.phase).toBe('done');
    s = eng.reduce(s, { type: 'undo' });
    expect(s.phase).toBe('play');
    expect(s.round).toBe(1);
    expect(aliveIds(s)).toEqual(['b', 'c']);
    s = eng.reduce(s, { type: 'undo' });
    expect(aliveIds(s)).toEqual(['a', 'b', 'c']);
    expect(eng.reduce(s, { type: 'undo' })).toBe(s);
  });
  it('skip moves the prompt to the end without costing fingers', () => {
    const s = eng.init(P, { fingers: 3, heat: 1 });
    const first = s.deck[0].id;
    const k = eng.reduce(s, { type: 'skip' });
    expect(k.deck[0].id).not.toBe(first);
    expect(k.deck[k.deck.length - 1].id).toBe(first);
    expect(k.log).toHaveLength(0);
  });
  it('finish early ranks by fingers', () => {
    let s = eng.init(P, { fingers: 3, heat: 1 });
    s = go(s, ['a', 'b']);
    s = eng.reduce(s, { type: 'finish' });
    expect(s.winners).toEqual(['c']);
    expect(s.reason).toBe('early');
  });
  it('standings: more fingers first, then later elimination', () => {
    let s = eng.init(P, { fingers: 1, heat: 1 });
    s = go(s, ['a']);
    s = go(s, ['b']);
    expect(standings(s).map((x) => x.id)).toEqual(['c', 'b', 'a']);
  });
});
