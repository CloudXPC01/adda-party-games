import { describe, it, expect } from 'vitest';
import { makeEngine, REVEAL_MS, MAX_CLUE } from './engine.js';
import { score } from './logic.js';

const P = (n) => Array.from({ length: n }, (_, i) => ({ id: `p${i + 1}`, name: `Player ${i + 1}`, color: 'pink' }));
// deterministic rng
const seeded = (seed = 7) => () => { seed = (seed * 16807) % 2147483647; return (seed - 1) / 2147483646; };
const eng = () => makeEngine({ rng: seeded() });
const act = (e, s, from, type, payload, at = 1000) => e.reduce(s, { from, type, payload, at });
const json = (v) => JSON.parse(JSON.stringify(v));

function teamGame(opts = {}) {
  const e = eng();
  let s = e.init(P(4), { hostId: 'p1', goal: 10, teams: [['p1', 'p2'], ['p3', 'p4']], ...opts });
  s = act(e, s, 'p1', 'start');
  return { e, s };
}

describe('init', () => {
  it('makes two teams for 4+ players and none for 2-3', () => {
    const e = eng();
    const a = e.init(P(4), { hostId: 'p1' });
    expect(a.teams).toHaveLength(2);
    expect(a.teams.flat().sort()).toEqual(['p1', 'p2', 'p3', 'p4']);
    expect(a.scores).toEqual({ t0: 0, t1: 0 });
    const b = e.init(P(3), { hostId: 'p1' });
    expect(b.teams).toBeNull();
    expect(b.scores).toEqual({ p1: 0, p2: 0, p3: 0 });
    expect(a.phase).toBe('intro');
    expect(a.goal).toBe(10);
  });
  it('takes the goal option', () => {
    expect(eng().init(P(2), { goal: 15, hostId: 'p1' }).goal).toBe(15);
  });
});

describe('start', () => {
  it('only the host can start, only from intro', () => {
    const e = eng();
    const s0 = e.init(P(4), { hostId: 'p1', teams: [['p1', 'p2'], ['p3', 'p4']] });
    expect(act(e, s0, 'p2', 'start')).toBe(s0);
    const s1 = act(e, s0, 'p1', 'start');
    expect(s1.phase).toBe('clue');
    expect(s1.round).toBe(0);
    expect(act(e, s1, 'p1', 'start')).toBe(s1);
  });
  it('ignores actions from people who are not in the game (late joiners)', () => {
    const e = eng();
    const s0 = e.init(P(4), { hostId: 'p1' });
    expect(act(e, s0, 'late', 'start')).toBe(s0);
  });
  it('first turn is team A (t0) and giver is its first member', () => {
    const { s } = teamGame();
    expect(s.team).toBe(0);
    expect(s.giverId).toBe('p1');
    expect(s.guesserIds).toEqual(['p2']);
    expect(s.target).toBeGreaterThan(16);
    expect(s.target).toBeLessThan(84);
    expect(s.pair).toHaveLength(2);
  });
});

describe('clue', () => {
  it('only the giver, trimmed, non-empty, capped', () => {
    const { e, s } = teamGame();
    expect(act(e, s, 'p2', 'clue', { text: 'hi' })).toBe(s);
    expect(act(e, s, 'p3', 'clue', { text: 'hi' })).toBe(s);
    expect(act(e, s, 'p1', 'clue', { text: '   ' })).toBe(s);
    expect(act(e, s, 'p1', 'clue', {})).toBe(s);
    expect(act(e, s, 'p1', 'clue', { text: 5 })).toBe(s);
    const g = act(e, s, 'p1', 'clue', { text: `  ${'a'.repeat(200)}  ` });
    expect(g.phase).toBe('guess');
    expect(g.clue).toHaveLength(MAX_CLUE);
    const g2 = act(e, s, 'p1', 'clue', { text: '  warm   soup ' });
    expect(g2.clue).toBe('warm soup');
  });
  it('rejects a clue outside the clue phase', () => {
    const { e, s } = teamGame();
    const g = act(e, s, 'p1', 'clue', { text: 'one' });
    expect(act(e, g, 'p1', 'clue', { text: 'two' })).toBe(g);
  });
});

describe('guess (teams)', () => {
  const setup = () => {
    const { e, s } = teamGame();
    return { e, s: act(e, s, 'p1', 'clue', { text: 'soup' }) };
  };
  it('a teammate moves the shared needle, clamped, and everyone sees it', () => {
    const { e, s } = setup();
    expect(e.publicView(s).needle).toBe(50);
    const a = act(e, s, 'p2', 'needle', { v: 33.3 });
    expect(e.publicView(a).needle).toBe(33.3);
    expect(e.publicView(act(e, a, 'p2', 'needle', { v: 500 })).needle).toBe(100);
    expect(e.publicView(act(e, a, 'p2', 'needle', { v: -9 })).needle).toBe(0);
  });
  it('rejects needle moves from the giver, the other team, bad values, or the same value', () => {
    const { e, s } = setup();
    expect(act(e, s, 'p1', 'needle', { v: 10 })).toBe(s);
    expect(act(e, s, 'p3', 'needle', { v: 10 })).toBe(s);
    expect(act(e, s, 'p2', 'needle', { v: 'x' })).toBe(s);
    expect(act(e, s, 'p2', 'needle', { v: NaN })).toBe(s);
    expect(act(e, s, 'p2', 'needle', null)).toBe(s);
    expect(act(e, s, 'p2', 'needle', { v: 50 })).toBe(s);
  });
  it('rejects needle in the wrong phase', () => {
    const { e, s } = teamGame();
    expect(act(e, s, 'p2', 'needle', { v: 10 })).toBe(s);
  });
  it('lock: teammate locks the current needle (or a given value) and scores for the team', () => {
    const { e, s } = setup();
    const moved = act(e, s, 'p2', 'needle', { v: 40 });
    const r = act(e, moved, 'p2', 'lock', {}, 5000);
    expect(r.phase).toBe('reveal');
    expect(r.results).toEqual([{ seat: 't', val: 40, pts: score(s.target, 40) }]);
    expect(r.scores.t0).toBe(score(s.target, 40));
    expect(r.scores.t1).toBe(0);
    expect(r.nextAt).toBe(5000 + REVEAL_MS);
  });
  it('lock with an explicit value, and a bullseye scores 4 to the clue-giver team', () => {
    const { e, s } = setup();
    const r = act(e, s, 'p2', 'lock', { v: s.target });
    expect(r.scores.t0).toBe(4);
  });
  it('rejects lock from the giver, the other team, or the wrong phase; host may override', () => {
    const { e, s } = setup();
    expect(act(e, s, 'p1', 'lock', { v: 50 })).toBe(s);
    expect(act(e, s, 'p3', 'lock', { v: 50 })).toBe(s); // not host, other team
    const r = act(e, s, 'p1', 'lock', { v: 50 }); // host is the giver here: still rejected
    expect(r).toBe(s);
    const e2 = eng();
    let s2 = e2.init(P(4), { hostId: 'p3', teams: [['p1', 'p2'], ['p3', 'p4']] });
    s2 = act(e2, s2, 'p3', 'start');
    s2 = act(e2, s2, 'p1', 'clue', { text: 'x' });
    expect(act(e2, s2, 'p3', 'lock', { v: 20 }).phase).toBe('reveal'); // host on the other team
    expect(act(e2, s2, 'p4', 'lock', { v: 20 })).toBe(s2);
  });
});

describe('private target', () => {
  it('only the giver sees the target, and never in a public view before the reveal', () => {
    const { e, s } = teamGame();
    expect(e.privateView(s, 'p1')).toEqual({ target: s.target });
    for (const id of ['p2', 'p3', 'p4']) expect(e.privateView(s, id)).toBeNull();
    const pubClue = JSON.stringify(e.publicView(s));
    expect(pubClue).not.toContain(String(s.target));
    expect(e.publicView(s)).not.toHaveProperty('target');
    const g = act(e, s, 'p1', 'clue', { text: 'x' });
    expect(e.publicView(g)).not.toHaveProperty('target');
    expect(JSON.stringify(e.publicView(g))).not.toContain(String(s.target));
    expect(e.privateView(g, 'p1')).toEqual({ target: s.target });
    expect(e.privateView(g, 'p2')).toBeNull();
    const r = act(e, g, 'p2', 'lock', { v: 50 });
    expect(e.publicView(r).target).toBe(s.target);
    expect(e.privateView(r, 'p1')).toBeNull();
  });
  it('views are plain JSON', () => {
    const { e, s } = teamGame();
    const g = act(e, s, 'p1', 'clue', { text: 'x' });
    const r = act(e, g, 'p2', 'lock', { v: 50 });
    for (const st of [s, g, r]) expect(json(e.publicView(st))).toEqual(e.publicView(st));
  });
});

describe('reveal and turns', () => {
  it('next is host only, then the other team gives the clue', () => {
    const { e, s } = teamGame();
    let r = act(e, act(e, s, 'p1', 'clue', { text: 'x' }), 'p2', 'lock', { v: 50 });
    expect(act(e, r, 'p2', 'next')).toBe(r);
    const n = act(e, r, 'p1', 'next');
    expect(n.phase).toBe('clue');
    expect(n.round).toBe(1);
    expect(n.team).toBe(1);
    expect(n.giverId).toBe('p3');
    expect(n.guesserIds).toEqual(['p4']);
    expect(n.clue).toBeNull();
    expect(n.locks).toEqual({});
  });
  it('tick auto-advances after the reveal timer', () => {
    const { e, s } = teamGame();
    const r = act(e, act(e, s, 'p1', 'clue', { text: 'x' }), 'p2', 'lock', { v: 50 }, 2000);
    expect(e.tick(r, 2000 + REVEAL_MS - 1)).toBe(r);
    expect(e.tick(r, 2000 + REVEAL_MS).phase).toBe('clue');
    expect(e.tick(s, 999999)).toBe(s);
  });
  it('team giver rotates within the team on its second turn', () => {
    const { e, s } = teamGame();
    let st = s;
    const lockIt = (x) => act(e, act(e, x, x.giverId, 'clue', { text: 'x' }), x.guesserIds[0], 'lock', { v: 0 });
    st = act(e, lockIt(st), 'p1', 'next'); // p3
    st = act(e, lockIt(st), 'p1', 'next'); // turn 2: team 0, idx 1 -> p2
    expect(st.giverId).toBe('p2');
    expect(st.guesserIds).toEqual(['p1']);
  });
  it('host can skip an idle clue-giver', () => {
    const { e, s } = teamGame();
    expect(act(e, s, 'p2', 'skip')).toBe(s);
    const k = act(e, s, 'p1', 'skip');
    expect(k.round).toBe(1);
    expect(k.giverId).toBe('p3');
    expect(k.scores).toEqual({ t0: 0, t1: 0 });
    const g = act(e, s, 'p1', 'clue', { text: 'x' });
    expect(act(e, g, 'p1', 'skip').phase).toBe('clue');
  });
  it('does not repeat pairs until the pool is used up', () => {
    const e = makeEngine({ rng: seeded(3), pairs: [['a', 'b'], ['c', 'd'], ['e', 'f']] });
    let s = e.init(P(2), { hostId: 'p1' });
    s = act(e, s, 'p1', 'start');
    const seen = new Set([[...s.pair].sort().join()]);
    for (let i = 0; i < 2; i++) { s = act(e, s, 'p1', 'skip'); seen.add([...s.pair].sort().join()); }
    expect(seen.size).toBe(3);
    s = act(e, s, 'p1', 'skip'); // pool exhausted: resets, still works
    expect(s.pair).toHaveLength(2);
  });
});

describe('free for all (3 players)', () => {
  const setup = () => {
    const e = eng();
    let s = e.init(P(3), { hostId: 'p1', goal: 4 });
    s = act(e, s, 'p1', 'start');
    return { e, s: act(e, s, 'p1', 'clue', { text: 'x' }) };
  };
  it('giver rotates; others guess and score individually; needle is not shared', () => {
    const { e, s } = setup();
    expect(s.team).toBeNull();
    expect(s.giverId).toBe('p1');
    expect(s.guesserIds).toEqual(['p2', 'p3']);
    expect(e.publicView(s).needle).toBeNull();
    expect(act(e, s, 'p2', 'needle', { v: 10 })).toBe(s);
  });
  it('lock needs a value, once per guesser; reveal after the last lock; locks hidden until reveal', () => {
    const { e, s } = setup();
    expect(act(e, s, 'p2', 'lock', {})).toBe(s);
    expect(act(e, s, 'p1', 'lock', { v: 5 })).toBe(s);
    const a = act(e, s, 'p2', 'lock', { v: s.target });
    expect(a.phase).toBe('guess');
    expect(e.publicView(a).locked).toEqual(['p2']);
    expect(JSON.stringify(e.publicView(a))).not.toContain(String(s.target));
    expect(act(e, a, 'p2', 'lock', { v: 0 })).toBe(a);
    const r = act(e, a, 'p3', 'lock', { v: 0 }, 9000);
    expect(r.phase).toBe('reveal');
    expect(r.results.find((x) => x.seat === 'p2').pts).toBe(4);
    expect(r.scores.p2).toBe(4);
    expect(r.scores.p1).toBe(0);
    expect(r.last).toBe(true); // goal 4 reached
    expect(r.lead).toBe('p2');
  });
});

describe('full game', () => {
  it('plays teams to the goal and ends with the winning team', () => {
    const e = eng();
    let s = e.init(P(4), { hostId: 'p1', goal: 8, teams: [['p1', 'p2'], ['p3', 'p4']] });
    s = act(e, s, 'p1', 'start');
    let guard = 0;
    while (s.phase !== 'done' && guard++ < 20) {
      s = act(e, s, s.giverId, 'clue', { text: 'clue' });
      // team 0 always hits the bullseye, team 1 always misses
      const v = s.team === 0 ? e.privateView({ ...s, phase: 'guess' }, s.giverId).target : null;
      s = act(e, s, s.guesserIds[0], 'lock', { v: v ?? (s.target > 50 ? 0 : 100) });
      expect(s.phase).toBe('reveal');
      s = act(e, s, 'p1', 'next');
    }
    expect(s.phase).toBe('done');
    expect(s.scores.t0).toBe(8);
    expect(s.scores.t1).toBe(0);
    expect(e.publicView(s).winners).toEqual(['t0']);
    expect(e.privateView(s, 'p1')).toBeNull();
  });
  it('reveal on the winning round is flagged "last" and next goes to done', () => {
    const { e, s } = teamGame({ goal: 4 });
    const g = act(e, s, 'p1', 'clue', { text: 'x' });
    const r = act(e, g, 'p2', 'lock', { v: g.target });
    expect(e.publicView(r).last).toBe(true);
    const d = act(e, r, 'p1', 'next');
    expect(d.phase).toBe('done');
    expect(d.winners).toEqual(['t0']);
  });
  it('finish ends early with the leaders; host only', () => {
    const { e, s } = teamGame();
    expect(act(e, s, 'p2', 'finish')).toBe(s);
    const d = act(e, s, 'p1', 'finish');
    expect(d.phase).toBe('done');
    expect(d.winners.sort()).toEqual(['t0', 't1']); // 0-0 tie
    expect(act(e, d, 'p1', 'finish')).toBe(d);
    expect(act(e, d, 'p1', 'next')).toBe(d);
  });
  it('rejects unknown actions and bad times', () => {
    const { e, s } = teamGame();
    expect(act(e, s, 'p1', 'explode')).toBe(s);
    expect(e.reduce(s, { from: 'p1', type: 'skip', payload: null })).toBe(s);
    expect(e.reduce(null, { from: 'p1', type: 'skip', at: 1 })).toBeNull();
  });
});
