import { describe, it, expect } from 'vitest';
import { makeEngine, scoreFor, buildQuestions, REVEAL_MS, NEXT_LEAD_MS } from './engine.js';
import { QUESTIONS, packPool } from './data.js';

const pool = Array.from({ length: 12 }, (_, n) => ({ id: `t${n}`, q: `Q${n}`, o: [`right${n}`, `a${n}`, `b${n}`, `c${n}`] }));
const noShuffle = () => 0.999999; // Fisher-Yates keeps order when rng ~ 1
const eng = makeEngine({ getPool: () => pool, rng: noShuffle });
const P = [{ id: 'a', name: 'Aman', color: '#fff' }, { id: 'b', name: 'Bela', color: '#000' }, { id: 'c', name: 'Chai', color: '#f00' }];
const opts = { pack: 'mixed', count: 3, timer: 10, lead: 1000 };

function started(players = P, o = opts) {
  let s = eng.init(players, o);
  s = eng.tick(s, 10_000); // question 1 starts at 11_000
  return s;
}
const ans = (from, i, at) => ({ from, type: 'answer', payload: { i }, at });

describe('scoring', () => {
  it('is 1000 at the start and 500 at the end, linear between', () => {
    expect(scoreFor(0, 10000)).toBe(1000);
    expect(scoreFor(5000, 10000)).toBe(750);
    expect(scoreFor(10000, 10000)).toBe(500);
    expect(scoreFor(-50, 10000)).toBe(1000);
    expect(scoreFor(99999, 10000)).toBe(500);
  });
  it('awards points only for the correct option', () => {
    let s = started();
    const c = s.qs[0].c;
    s = eng.reduce(s, ans('a', c, 11_000));
    s = eng.reduce(s, ans('b', (c + 1) % 4, 11_000));
    expect(s.ans.a.pts).toBe(1000);
    expect(s.ans.b.pts).toBe(0);
  });
});

describe('questions', () => {
  it('shuffles options and keeps exactly one correct index', () => {
    const qs = buildQuestions(pool, 5, Math.random);
    for (const q of qs) {
      expect(q.o).toHaveLength(4);
      expect(q.o[q.c]).toMatch(/^right/);
      expect(q.o.filter((x) => x.startsWith('right'))).toHaveLength(1);
    }
  });
  it('real data: every pack has 40+ questions, 4 distinct options, no duplicate questions', () => {
    let total = 0;
    const seen = new Set();
    for (const [pack, list] of Object.entries(QUESTIONS)) {
      expect(list.length).toBeGreaterThanOrEqual(40);
      total += list.length;
      for (const row of list) {
        expect(row).toHaveLength(5);
        expect(new Set(row.slice(1)).size).toBe(4);
        expect(seen.has(row[0]), `duplicate question in ${pack}: ${row[0]}`).toBe(false);
        seen.add(row[0]);
      }
    }
    expect(total).toBeGreaterThanOrEqual(240);
    expect(packPool('mixed')).toHaveLength(total);
  });
});

describe('flow', () => {
  it('starts in ready, then tick opens question 1 after the lead', () => {
    let s = eng.init(P, opts);
    expect(s.phase).toBe('ready');
    s = eng.tick(s, 5000);
    expect(s.phase).toBe('question');
    expect(s.startedAt).toBe(6000);
    expect(s.endsAt).toBe(16_000);
  });
  it('public view hides the correct answer during a question and shows it on reveal', () => {
    let s = started();
    const v = eng.publicView(s);
    expect(v.c).toBeUndefined();
    expect(JSON.stringify(v)).not.toContain('"c":');
    s = eng.tick(s, s.endsAt);
    const r = eng.publicView(s);
    expect(r.phase).toBe('reveal');
    expect(r.c).toBe(s.qs[0].c);
  });
  it('reveals at endsAt even if nobody answered (disconnected players do not block)', () => {
    let s = started();
    s = eng.tick(s, s.endsAt - 1);
    expect(s.phase).toBe('question');
    s = eng.tick(s, s.endsAt + 4000); // late tick: reveal still stamped at endsAt
    expect(s.phase).toBe('reveal');
    expect(s.nextAt).toBe(s.endsAt + REVEAL_MS);
    for (const p of P) expect(s.st[p.id].score).toBe(0);
  });
  it('reveals early when everyone has answered', () => {
    let s = started();
    s = eng.reduce(s, ans('a', 0, 11_500));
    s = eng.reduce(s, ans('b', 1, 12_000));
    expect(s.phase).toBe('question');
    s = eng.reduce(s, ans('c', 2, 12_500));
    expect(s.phase).toBe('reveal');
  });
  it('moves to the next question after the reveal, then finishes with a done phase', () => {
    let s = started();
    for (let q = 0; q < 3; q++) {
      expect(s.phase).toBe('question');
      expect(s.i).toBe(q);
      s = eng.tick(s, s.endsAt);
      expect(s.phase).toBe('reveal');
      s = eng.tick(s, s.nextAt);
      if (q < 2) expect(s.startedAt).toBe(s.prev && s.startedAt);
    }
    expect(s.phase).toBe('done');
    expect(eng.publicView(s).board).toHaveLength(3);
  });
  it('starts the next question NEXT_LEAD_MS after the reveal ends', () => {
    let s = started();
    s = eng.tick(s, s.endsAt);
    const at = s.nextAt;
    s = eng.tick(s, at + 20);
    expect(s.i).toBe(1);
    expect(s.startedAt).toBe(at + NEXT_LEAD_MS);
  });
});

describe('ignored actions', () => {
  it('ignores late answers', () => {
    let s = started();
    const n = eng.reduce(s, ans('a', s.qs[0].c, s.endsAt + 1));
    expect(n).toBe(s);
  });
  it('ignores answers sent before the question opened', () => {
    const s = started();
    expect(eng.reduce(s, ans('a', 0, s.startedAt - 1))).toBe(s);
  });
  it('ignores duplicate answers (first one stands)', () => {
    let s = started();
    s = eng.reduce(s, ans('a', 0, 11_100));
    const first = s.ans.a;
    s = eng.reduce(s, ans('a', 1, 11_200));
    expect(s.ans.a).toEqual(first);
  });
  it('ignores bad payloads and unknown actions', () => {
    const s = started();
    expect(eng.reduce(s, ans('a', 4, 11_100))).toBe(s);
    expect(eng.reduce(s, ans('a', -1, 11_100))).toBe(s);
    expect(eng.reduce(s, ans('a', 1.5, 11_100))).toBe(s);
    expect(eng.reduce(s, ans('a', 'x', 11_100))).toBe(s);
    expect(eng.reduce(s, { from: 'a', type: 'answer', payload: { i: 0 } })).toBe(s);
    expect(eng.reduce(s, { from: 'a', type: 'hack', payload: {}, at: 11_100 })).toBe(s);
  });
  it('ignores players who were not in the room when the game started', () => {
    let s = started();
    const n = eng.reduce(s, ans('zed', s.qs[0].c, 11_200));
    expect(n).toBe(s);
    expect(eng.publicView(s).players.map((p) => p.id)).toEqual(['a', 'b', 'c']);
  });
  it('ignores answers outside the question phase', () => {
    let s = started();
    s = eng.tick(s, s.endsAt);
    expect(eng.reduce(s, ans('a', 0, s.endsAt))).toBe(s);
  });
  it('"next" does nothing online (only solo manual mode)', () => {
    let s = started();
    s = eng.tick(s, s.endsAt);
    expect(eng.reduce(s, { from: 'a', type: 'next', at: s.endsAt + 1 })).toBe(s);
  });
});

describe('scores, streaks and leaderboard', () => {
  it('adds points at reveal, tracks streaks, and shows movement', () => {
    let s = started();
    const c = s.qs[0].c;
    s = eng.reduce(s, ans('a', (c + 1) % 4, 11_100));
    s = eng.reduce(s, ans('b', c, 11_100));
    s = eng.reduce(s, ans('c', c, 16_000)); // 5000 ms in -> 750
    expect(s.phase).toBe('reveal');
    const v = eng.publicView(s);
    const by = Object.fromEntries(v.board.map((r) => [r.id, r]));
    expect(by.b.score).toBe(scoreFor(100, 10_000));
    expect(by.c.score).toBe(750);
    expect(by.a.score).toBe(0);
    expect(v.board.map((r) => r.id)).toEqual(['b', 'c', 'a']);
    expect(by.b.move).toBe(1); // started 2nd (a was first on ties by roster order)
    expect(by.a.move).toBe(-2);
    expect(by.b.streak).toBe(1);
    expect(by.a.streak).toBe(0);
    expect(v.counts.reduce((x, y) => x + y, 0)).toBe(3);
  });
  it('resets streak on a wrong or missing answer and remembers the best', () => {
    let s = eng.init([P[0]], { ...opts, count: 3, manual: true, lead: 0 });
    s = eng.tick(s, 0);
    s = eng.reduce(s, ans('a', s.qs[0].c, 10));
    expect(s.phase).toBe('reveal');
    expect(s.st.a.streak).toBe(1);
    s = eng.reduce(s, { from: 'a', type: 'next', at: 100 });
    s = eng.reduce(s, ans('a', s.qs[1].c, s.startedAt + 10));
    expect(s.st.a.streak).toBe(2);
    expect(s.st.a.best).toBe(2);
    s = eng.reduce(s, { from: 'a', type: 'next', at: 5000 });
    s = eng.tick(s, s.endsAt); // no answer
    expect(s.st.a.streak).toBe(0);
    expect(s.st.a.best).toBe(2);
    expect(s.st.a.correct).toBe(2);
    s = eng.reduce(s, { from: 'a', type: 'next', at: s.endsAt + 10 });
    expect(s.phase).toBe('done');
  });
  it('manual mode does not auto-advance', () => {
    let s = eng.init([P[0]], { ...opts, manual: true, lead: 0 });
    s = eng.tick(s, 0);
    s = eng.tick(s, s.endsAt);
    expect(s.phase).toBe('reveal');
    expect(eng.tick(s, s.nextAt + 100000)).toBe(s);
  });
  it('private view returns the player\'s own pick only', () => {
    let s = started();
    s = eng.reduce(s, ans('a', 2, 11_100));
    expect(eng.privateView(s, 'a')).toEqual({ i: 2 });
    expect(eng.privateView(s, 'b')).toBe(null);
  });
  it('state stays JSON-safe', () => {
    let s = started();
    s = eng.reduce(s, ans('a', 1, 11_100));
    expect(JSON.parse(JSON.stringify(s))).toEqual(s);
    expect(JSON.parse(JSON.stringify(eng.publicView(s)))).toEqual(eng.publicView(s));
  });
});
