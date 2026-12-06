import { describe, it, expect } from 'vitest';
import { makeOnlineEngine, mostExperienced, ASK_MS, REVEAL_MS } from './online.js';

const P = ['a', 'b', 'c'].map((id) => ({ id, name: id.toUpperCase(), color: '#fff' }));
const pool = Array.from({ length: 10 }, (_, i) => ({ id: `t${i}`, level: 1, text: `t${i}` }));
const eng = makeOnlineEngine({ pool, rng: () => 0.5 });
const mk = (o = {}) => eng.init(P, { heat: 1, fingers: 2, hostId: 'a', ...o });
const say = (s, from, v, at = 1000) => eng.reduce(s, { from, type: 'answer', payload: { say: v }, at });
const all = (s, a, b, c, at = 1000) => say(say(say(s, 'a', a, at), 'b', b, at), 'c', c, at);

describe('ask phase', () => {
  it('starts in ask, timer is set by the first tick', () => {
    const s = mk();
    expect(s.phase).toBe('ask');
    expect(s.endsAt).toBeNull();
    const t = eng.tick(s, 500);
    expect(t.endsAt).toBe(500 + ASK_MS);
    expect(eng.tick(t, 600)).toBe(t);
  });

  it('keeps answers secret until everyone is in, then reveals who has', () => {
    let s = say(mk(), 'a', 'have');
    expect(s.phase).toBe('ask');
    const pv = eng.publicView(s);
    expect(pv.answered).toEqual(['a']);
    expect(JSON.stringify(pv)).not.toContain('have');
    expect(eng.privateView(s, 'a')).toEqual({ say: 'have' });
    expect(eng.privateView(s, 'b')).toEqual({ say: null });
    s = say(say(s, 'b', 'never'), 'c', 'have');
    expect(s.phase).toBe('reveal');
    const v = eng.publicView(s);
    expect([...v.reveal.have].sort()).toEqual(['a', 'c']);
    expect(v.reveal.never).toEqual(['b']);
    expect(v.players.find((p) => p.id === 'a').lives).toBe(1);
    expect(v.players.find((p) => p.id === 'b').lives).toBe(2);
  });

  it('ignores second answers, strangers, junk and late answers', () => {
    let s = say(mk(), 'a', 'have');
    expect(say(s, 'a', 'never')).toBe(s);
    expect(say(s, 'zed', 'have')).toBe(s);
    expect(say(s, 'b', 'maybe')).toBe(s);
    s = eng.tick(s, 0);
    expect(say(s, 'b', 'have', ASK_MS + 5)).toBe(s);
    expect(eng.reduce(s, { from: 'b', type: 'answer', payload: { say: 'have' } })).toBe(s);
  });

  it('timer expiry reveals; silent players count as never', () => {
    let s = eng.tick(say(mk(), 'a', 'have'), 0);
    s = eng.tick(s, ASK_MS);
    expect(s.phase).toBe('reveal');
    expect([...s.reveal.silent].sort()).toEqual(['b', 'c']);
    expect(eng.publicView(s).players.find((p) => p.id === 'b').lives).toBe(2);
  });

  it('only the host can close early, skip or finish', () => {
    const s = say(mk(), 'a', 'have');
    expect(eng.reduce(s, { from: 'b', type: 'close', at: 1 })).toBe(s);
    expect(eng.reduce(s, { from: 'a', type: 'close', at: 1 }).phase).toBe('reveal');
    expect(eng.reduce(s, { from: 'b', type: 'skip', at: 1 })).toBe(s);
    const k = eng.reduce(s, { from: 'a', type: 'skip', at: 1 });
    expect(k.deck[k.deck.length - 1].id).toBe(s.deck[0].id);
    expect(k.answers).toEqual({});
    expect(eng.reduce(s, { from: 'b', type: 'finish', at: 1 })).toBe(s);
  });
});

describe('reveal and rounds', () => {
  it('auto-advances after the reveal, or when the host taps next', () => {
    const r = all(mk(), 'have', 'never', 'never');
    expect(r.nextAt).toBe(1000 + REVEAL_MS);
    expect(eng.tick(r, 1000 + REVEAL_MS - 1)).toBe(r);
    const n = eng.tick(r, 1000 + REVEAL_MS);
    expect(n.phase).toBe('ask');
    expect(n.round).toBe(1);
    expect(n.answers).toEqual({});
    expect(eng.reduce(r, { from: 'b', type: 'next', at: 1 })).toBe(r);
    expect(eng.reduce(r, { from: 'a', type: 'next', at: 1 }).phase).toBe('ask');
  });

  it('players who are out no longer need to answer', () => {
    let s = mk({ fingers: 1 });
    s = eng.tick(all(s, 'have', 'never', 'never'), 1000 + REVEAL_MS + 2000); // a is out
    expect(s.phase).toBe('ask');
    expect(say(s, 'a', 'have')).toBe(s);
    s = say(say(s, 'b', 'never'), 'c', 'never');
    expect(s.phase).toBe('reveal');
  });

  it('last one standing wins, shown on the done screen with ranks', () => {
    let s = mk({ fingers: 1 });
    s = eng.tick(all(s, 'have', 'have', 'never'), 1000 + REVEAL_MS + 2000);
    expect(s.phase).toBe('done');
    expect(s.reason).toBe('last');
    const v = eng.publicView(s);
    expect(v.winners).toEqual(['c']);
    expect(v.rank[0].id).toBe('c');
    expect(v.lost).toEqual({ a: 1, b: 1, c: 0 });
    expect(v.rounds).toBe(1);
  });

  it('flags the last reveal so the button can say See results', () => {
    const s = all(mk({ fingers: 1 }), 'have', 'have', 'never');
    expect(eng.publicView(s).last).toBe(true);
    expect(eng.publicView(all(mk(), 'never', 'never', 'never')).last).toBe(false);
  });

  it('everyone folding the same prompt is a shared win of the survivors-before', () => {
    const s = eng.tick(all(mk({ fingers: 1 }), 'have', 'have', 'have'), 1000 + REVEAL_MS + 2000);
    expect(s.reason).toBe('wipeout');
    expect([...s.winners].sort()).toEqual(['a', 'b', 'c']);
  });

  it('runs out of prompts: most fingers wins', () => {
    const e2 = makeOnlineEngine({ pool: pool.slice(0, 2), rng: () => 0.5 });
    let s = e2.init(P, { heat: 1, fingers: 3, hostId: 'a' });
    s = e2.tick(say(say(say(s, 'a', 'have'), 'b', 'never'), 'c', 'never'), 1000 + REVEAL_MS);
    s = e2.tick(say(say(say(s, 'a', 'have', 2000), 'b', 'have', 2000), 'c', 'never', 2000), 2000 + REVEAL_MS);
    expect(s.phase).toBe('done');
    expect(s.reason).toBe('prompts');
    expect(s.winners).toEqual(['c']);
  });

  it('host can finish early', () => {
    const s = eng.reduce(all(mk(), 'have', 'never', 'never'), { from: 'a', type: 'finish', at: 5 });
    expect(s.phase).toBe('done');
    expect(s.reason).toBe('early');
    expect([...s.winners].sort()).toEqual(['b', 'c']);
  });

  it('public view stays JSON-safe and never ships the deck', () => {
    const s = all(mk(), 'have', 'never', 'never');
    const v = eng.publicView(s);
    expect(v.deck).toBeUndefined();
    expect(v.text).toBe(s.deck[0].text);
    expect(JSON.stringify(v)).not.toContain(s.deck[1].text);
    expect(() => JSON.parse(JSON.stringify(v))).not.toThrow();
  });
});

describe('Most experienced', () => {
  const pl = [{ id: 'a', name: 'A' }, { id: 'b', name: 'B' }];
  it('names who lost the most fingers, ties share, null when nobody lost any', () => {
    expect(mostExperienced(pl, { a: 1, b: 3 })).toEqual({ n: 3, players: [pl[1]] });
    expect(mostExperienced(pl, { a: 2, b: 2 }).players).toHaveLength(2);
    expect(mostExperienced(pl, { a: 0, b: 0 })).toBeNull();
    expect(mostExperienced(pl, undefined)).toBeNull();
  });
});
