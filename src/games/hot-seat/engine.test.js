import { describe, it, expect } from 'vitest';
import { makeEngine, awardsFor, PICK_MS, REVEAL_MS } from './engine.js';
import { QUESTIONS } from './data.js';

const P = ['a', 'b', 'c', 'd'].map((id) => ({ id, name: id.toUpperCase(), color: '#fff' }));
const pool = Array.from({ length: 20 }, (_, i) => ({ id: `q${i}`, q: `Q${i}`, o: ['w', 'x', 'y', 'z'] }));
const eng = makeEngine({ pool, rng: () => 0.5 });
const mk = (o = {}) => eng.init(P, { hostId: 'a', ...o });
const act = (s, from, type, payload, at = 1000) => eng.reduce(s, { from, type, payload, at });

describe('data', () => {
  it('has 120+ clean questions with 4 short unique options', () => {
    expect(QUESTIONS.length).toBeGreaterThanOrEqual(120);
    const qs = new Set();
    for (const x of QUESTIONS) {
      expect(x.o).toHaveLength(4);
      expect(new Set(x.o).size).toBe(4);
      for (const o of x.o) { expect(o.length).toBeLessThanOrEqual(28); expect(o.length).toBeGreaterThan(0); }
      expect(qs.has(x.q)).toBe(false);
      qs.add(x.q);
    }
  });
});

describe('init and timer', () => {
  it('rotates seats, total = players x laps, timer set on first tick', () => {
    const s = mk({ rounds: 2, timer: 30 });
    expect(s.total).toBe(8);
    expect(s.phase).toBe('pick');
    const t = eng.tick(s, 500);
    expect(t.endsAt).toBe(500 + 30000);
    expect(eng.tick(t, 600)).toBe(t);
    expect(eng.publicView(s).seatId).toBe('a');
  });
  it('defaults', () => {
    const s = mk();
    expect(s.total).toBe(4);
    expect(eng.tick(s, 0).endsAt).toBe(PICK_MS);
  });
});

describe('secrecy', () => {
  it('hot-seat pick and guesses stay private until reveal', () => {
    let s = act(mk(), 'a', 'pick', { i: 2 });
    s = act(s, 'b', 'guess', { i: 2 });
    const pv = eng.publicView(s);
    expect(pv.answered.sort()).toEqual(['a', 'b']);
    expect(Object.keys(pv)).not.toContain('pick'); expect(Object.keys(pv)).not.toContain('guesses');
    expect(pv.reveal).toBeUndefined();
    expect(eng.privateView(s, 'a')).toEqual({ seat: true, pick: 2 });
    expect(eng.privateView(s, 'b')).toEqual({ seat: false, guess: 2 });
    expect(eng.privateView(s, 'c')).toEqual({ seat: false, guess: null });
  });
});

describe('actions', () => {
  it('rejects wrong player, bad index, repeats, late and wrong phase', () => {
    const s = eng.tick(mk(), 0);
    expect(act(s, 'b', 'pick', { i: 0 })).toBe(s);
    expect(act(s, 'a', 'pick', { i: 4 })).toBe(s);
    expect(act(s, 'a', 'pick', { i: 'x' })).toBe(s);
    expect(act(s, 'a', 'guess', { i: 0 })).toBe(s);
    expect(act(s, 'zed', 'guess', { i: 0 })).toBe(s);
    expect(act(s, 'b', 'guess', { i: -1 })).toBe(s);
    const g = act(s, 'b', 'guess', { i: 1 });
    expect(act(g, 'b', 'guess', { i: 2 })).toBe(g);
    expect(act(s, 'b', 'guess', { i: 1 }, PICK_MS + 5)).toBe(s);
    expect(eng.reduce(s, { from: 'b', type: 'guess', payload: { i: 1 } })).toBe(s);
    const p = act(s, 'a', 'pick', { i: 1 });
    expect(act(p, 'a', 'pick', { i: 2 })).toBe(p);
    expect(act(s, 'a', 'next')).toBe(s);
  });
  it('only host closes, skips, finishes', () => {
    const s = mk();
    expect(act(s, 'b', 'close')).toBe(s);
    expect(act(s, 'b', 'skip')).toBe(s);
    expect(act(s, 'b', 'finish')).toBe(s);
    const sk = act(s, 'a', 'skip');
    expect(sk.deck[0].id).not.toBe(s.deck[0].id);
    expect(act(s, 'a', 'close').phase).toBe('reveal');
    expect(act(s, 'a', 'finish').phase).toBe('done');
  });
  it('skip clears answers', () => {
    const s = act(act(mk(), 'a', 'pick', { i: 1 }), 'b', 'guess', { i: 1 });
    const sk = act(s, 'a', 'skip');
    expect(sk.pick).toBeNull();
    expect(sk.guesses).toEqual({});
  });
});

describe('scoring', () => {
  const full = (pick, g) => {
    let s = act(mk(), 'a', 'pick', { i: pick });
    s = act(s, 'b', 'guess', { i: g[0] });
    s = act(s, 'c', 'guess', { i: g[1] });
    return act(s, 'd', 'guess', { i: g[2] });
  };
  it('reveals when everyone is in; +1 guessers, +1 per right guesser for seat', () => {
    const s = full(1, [1, 2, 1]);
    expect(s.phase).toBe('reveal');
    const v = eng.publicView(s);
    expect(v.reveal.pick).toBe(1);
    expect(v.reveal.right.sort()).toEqual(['b', 'd']);
    const sc = Object.fromEntries(v.players.map((p) => [p.id, p.score]));
    expect(sc).toEqual({ a: 2, b: 1, c: 0, d: 1 });
    expect(eng.privateView(s, 'a')).toBeNull();
  });
  it('timer expiry: silent guessers get nothing; no pick = no points', () => {
    let s = eng.tick(act(mk(), 'a', 'pick', { i: 0 }), 0);
    s = act(s, 'b', 'guess', { i: 0 });
    s = eng.tick(s, PICK_MS);
    expect(s.phase).toBe('reveal');
    expect(eng.publicView(s).players.find((p) => p.id === 'a').score).toBe(1);
    let t = eng.tick(act(mk(), 'b', 'guess', { i: 0 }), 0);
    t = eng.tick(t, PICK_MS);
    expect(t.reveal.snoozed).toBe(true);
    expect(eng.publicView(t).players.every((p) => p.score === 0)).toBe(true);
  });
  it('host close early works without a pick', () => {
    const s = act(mk(), 'a', 'close');
    expect(s.reveal.pick).toBeNull();
  });
});

describe('full game', () => {
  it('plays 1 lap to the end with awards', () => {
    let s = eng.tick(mk(), 0);
    const seats = [];
    for (let r = 0; r < 4; r++) {
      expect(s.phase).toBe('pick');
      const seat = eng.publicView(s).seatId;
      seats.push(seat);
      s = act(s, seat, 'pick', { i: 0 });
      for (const p of P) if (p.id !== seat) s = act(s, p.id, 'guess', { i: p.id === 'b' ? 0 : 1 });
      expect(s.phase).toBe('reveal');
      if (r < 3) {
        expect(eng.publicView(s).last).toBe(false);
        s = eng.tick(s, s.nextAt);
      } else {
        expect(eng.publicView(s).last).toBe(true);
        s = act(s, 'a', 'next');
      }
      if (r < 3) s = eng.tick(s, 0);
    }
    expect(seats).toEqual(['a', 'b', 'c', 'd']);
    expect(s.phase).toBe('done');
    const v = eng.publicView(s);
    expect(v.rank).toHaveLength(4);
    expect(v.rank[0].score).toBeGreaterThanOrEqual(v.rank[1].score);
    expect(v.awards.mindReader.ids).toContain('b');
    expect(v.winners.length).toBeGreaterThan(0);
    expect(act(s, 'a', 'finish')).toBe(s);
    expect(eng.privateView(s, 'a')).toBeNull();
  });
  it('reveal auto-advances after REVEAL_MS', () => {
    let s = act(mk(), 'a', 'close', null, 100);
    expect(s.nextAt).toBe(100 + REVEAL_MS);
    expect(eng.tick(s, 100 + REVEAL_MS - 1)).toBe(s);
    expect(eng.tick(s, 100 + REVEAL_MS).round).toBe(1);
  });
});

describe('awards', () => {
  it('null when nobody scored, ties share', () => {
    expect(awardsFor(P, {}, {})).toEqual({ openBook: null, mindReader: null });
    expect(awardsFor(P, { a: 2, b: 2 }, { c: 1 }).mindReader.ids).toEqual(['a', 'b']);
  });
});
