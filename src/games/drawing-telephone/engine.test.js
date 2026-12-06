import { describe, it, expect } from 'vitest';
import {
  makeEngine, kindOf, roundsFor, seatFor, chainFor, prevFor, GRACE_MS, TIMEOUT_TEXT, WRITE_EXTRA_MS, MAX_ROUNDS,
} from './engine.js';
import {
  simplify, straighten, encodePoints, decodePoints, sanitizeDrawing, cleanText, quant, strokesBytes, asArray, MAX_DRAW_BYTES,
} from './strokes.js';
import { PROMPTS } from './data.js';

const mk = (n) => Array.from({ length: n }, (_, i) => ({ id: `p${i}`, name: `P${i}`, color: '#ff4fa3' }));
const seq = () => { let x = 0.137; return () => { x = (x * 9301 + 49297) % 233280 / 233280; return x; }; };
const POOL = Array.from({ length: 30 }, (_, i) => `Prompt ${i}`);
const eng = (pool = POOL) => makeEngine({ getPool: () => pool, rng: seq() });
const T0 = 1_000_000;
const DOT = [{ c: 0, w: 0, p: '500,500' }];
const LINE = (c = 1) => [{ c, w: 1, p: '10,10,200,200,400,120' }];

const act = (E, s, from, type, payload, at = T0 + 1000) => E.reduce(s, { from, type, payload, at });
const start = (E, n, opts = {}) => E.tick(E.init(mk(n), opts), T0);

/** Everyone submits a valid entry for the current round. */
function playRound(E, s, at = s.deadline - 1000, text = (id, r) => `${id} r${r}`) {
  const r = s.round;
  const kind = kindOf(r);
  for (const p of s.pl) {
    if (s.round !== r || s.phase !== 'play') break;
    const payload = kind === 'draw' ? { r, kind, d: LINE() } : { r, kind, text: text(p.id, r) };
    s = act(E, s, p.id, 'submit', payload, at);
  }
  return s;
}

function noUndefined(v, path = '$') {
  if (v === undefined) throw new Error(`undefined at ${path}`);
  if (v && typeof v === 'object') for (const [k, x] of Object.entries(v)) noUndefined(x, `${path}.${k}`);
  return true;
}

describe('chain rotation', () => {
  it('round kinds: write, then draw / guess alternating', () => {
    expect([0, 1, 2, 3, 4, 5, 6, 7].map(kindOf)).toEqual(['write', 'draw', 'guess', 'draw', 'guess', 'draw', 'guess', 'draw']);
  });

  it('rounds = players, capped at 8', () => {
    expect(roundsFor(1)).toBe(1);
    expect(roundsFor(4)).toBe(4);
    expect(roundsFor(8)).toBe(8);
    expect(roundsFor(10)).toBe(MAX_ROUNDS);
    expect(roundsFor(12)).toBe(8);
  });

  it('every round each seat works on a different chain, and no chain visits a seat twice', () => {
    for (const n of [2, 3, 4, 5, 7, 8, 10, 12]) {
      const R = roundsFor(n);
      for (let k = 0; k < R; k++) {
        const chains = new Set(Array.from({ length: n }, (_, p) => chainFor(p, k, n)));
        expect(chains.size).toBe(n);
      }
      for (let c = 0; c < n; c++) {
        const seats = Array.from({ length: R }, (_, k) => seatFor(c, k, n));
        expect(new Set(seats).size).toBe(R);
        expect(seats[0]).toBe(c); // chain c starts with its owner
        for (let k = 0; k < R; k++) expect(chainFor(seatFor(c, k, n), k, n)).toBe(c);
      }
    }
  });
});

describe('strokes format', () => {
  it('quantizes and clamps to 0..1000', () => {
    expect(quant(-5)).toBe(0); expect(quant(1000.4)).toBe(1000); expect(quant(12.6)).toBe(13); expect(quant('x')).toBe(0);
  });

  it('simplify drops near points and keeps both ends', () => {
    const flat = [0, 0, 1, 1, 2, 2, 10, 0, 11, 0, 12, 1];
    const out = simplify(flat, 4);
    expect(out.slice(0, 2)).toEqual([0, 0]);
    expect(out.slice(-2)).toEqual([12, 1]);
    expect(out).toContain(10);
    expect(out).not.toContain(11);
    expect(simplify([5, 5])).toEqual([5, 5]);
    expect(simplify([])).toEqual([]);
  });

  it('straighten drops collinear points but keeps corners and closed loops', () => {
    expect(straighten([0, 0, 10, 0, 20, 0, 30, 0])).toEqual([0, 0, 30, 0]);
    expect(straighten([0, 0, 50, 0, 50, 50])).toEqual([0, 0, 50, 0, 50, 50]);
    const loop = [100, 100, 200, 100, 200, 200, 100, 200, 100, 100];
    expect(straighten(loop)).toEqual(loop);
    expect(straighten([1, 1])).toEqual([1, 1]);
  });

  it('encode / decode round-trip', () => {
    const flat = [0, 1000, 500, 250, 999, 3];
    expect(decodePoints(encodePoints(flat))).toEqual(flat);
    expect(decodePoints('')).toEqual([]);
    expect(decodePoints(undefined)).toEqual([]);
  });

  it('sanitizeDrawing accepts good drawings and Firebase shapes', () => {
    expect(sanitizeDrawing(LINE())).toEqual(LINE());
    expect(sanitizeDrawing(undefined)).toEqual([]);  // Firebase dropped an empty array
    expect(sanitizeDrawing({ 0: DOT[0], 1: LINE()[0] })).toEqual([DOT[0], LINE()[0]]);
    expect(sanitizeDrawing([{ c: 0, w: 0, p: '1,2', extra: 'x' }])).toEqual([{ c: 0, w: 0, p: '1,2' }]);
  });

  it('sanitizeDrawing rejects bad strokes', () => {
    expect(sanitizeDrawing([{ c: 6, w: 0, p: '1,2' }])).toBeNull();
    expect(sanitizeDrawing([{ c: -1, w: 0, p: '1,2' }])).toBeNull();
    expect(sanitizeDrawing([{ c: 0, w: 2, p: '1,2' }])).toBeNull();
    expect(sanitizeDrawing([{ c: 0, w: 0, p: '1,2,3' }])).toBeNull();      // odd count
    expect(sanitizeDrawing([{ c: 0, w: 0, p: '1,1001' }])).toBeNull();     // out of range
    expect(sanitizeDrawing([{ c: 0, w: 0, p: '-1,5' }])).toBeNull();
    expect(sanitizeDrawing([{ c: 0, w: 0, p: '' }])).toBeNull();
    expect(sanitizeDrawing([{ c: 0, w: 0, p: [1, 2] }])).toBeNull();
    expect(sanitizeDrawing([{ c: 1.5, w: 0, p: '1,2' }])).toBeNull();
    expect(sanitizeDrawing('nope')).toBeNull();
    expect(sanitizeDrawing([null])).toBeNull();
  });

  it('sanitizeDrawing rejects drawings over the size limit', () => {
    const pts = Array.from({ length: 1400 }, (_, i) => `${i % 1000},${(i * 7) % 1000}`).join(',');
    const big = Array.from({ length: 6 }, () => ({ c: 0, w: 0, p: pts }));
    expect(strokesBytes(big)).toBeGreaterThan(MAX_DRAW_BYTES);
    expect(sanitizeDrawing(big)).toBeNull();
    expect(sanitizeDrawing(big.slice(0, 2))).not.toBeNull();
  });

  it('cleanText trims, collapses and limits to 80 chars', () => {
    expect(cleanText('  a   b \n c ')).toBe('a b c');
    expect(cleanText('   ')).toBeNull();
    expect(cleanText(42)).toBeNull();
    expect(cleanText('x'.repeat(80))).toHaveLength(80);
    expect(cleanText('x'.repeat(81))).toBeNull();
  });

  it('asArray handles arrays, objects and missing values', () => {
    expect(asArray(null)).toEqual([]);
    expect(asArray([1])).toEqual([1]);
    expect(asArray({ 1: 'b', 0: 'a' })).toEqual(['a', 'b']);
    expect(asArray('x')).toBeNull();
  });
});

describe('prompts', () => {
  it('every built-in prompt is clean and at most 80 chars, no duplicates', () => {
    expect(PROMPTS.length).toBeGreaterThan(80);
    for (const p of PROMPTS) expect(cleanText(p)).toBe(p);
    expect(new Set(PROMPTS).size).toBe(PROMPTS.length);
  });
});

describe('online setup', () => {
  it('starts in ready, one chain per player, distinct dealt prompts', () => {
    const E = eng();
    const s = E.init(mk(5), {});
    expect(s.phase).toBe('ready');
    expect(s.chains).toHaveLength(5);
    expect(s.rounds).toBe(5);
    const dealt = Object.values(s.dealt);
    expect(dealt).toHaveLength(5);
    expect(new Set(dealt).size).toBe(5);
    dealt.forEach((d) => expect(POOL).toContain(d));
  });

  it('caps rounds at 8 with 10 players', () => {
    const s = eng().init(mk(10), {});
    expect(s.rounds).toBe(8);
    expect(s.chains).toHaveLength(10);
  });

  it('options: times and start mode, with safe defaults', () => {
    const E = eng();
    let s = E.init(mk(4), { draw: 90, guess: 20, start: 'own' });
    expect(s.drawMs).toBe(90000); expect(s.guessMs).toBe(20000); expect(s.writeMs).toBe(20000 + WRITE_EXTRA_MS); expect(s.start).toBe('own');
    s = E.init(mk(4), { draw: 7, guess: 'x', start: 'weird' });
    expect(s.drawMs).toBe(60000); expect(s.guessMs).toBe(30000); expect(s.start).toBe('random');
  });

  it('custom prompts join the pool (too long ones dropped)', () => {
    const E = makeEngine({ getPool: () => [], rng: seq() });
    const s = E.init(mk(3), { custom: ['Mine one', 'Mine two', 'x'.repeat(90)] });
    for (const d of Object.values(s.dealt)) expect(['Mine one', 'Mine two']).toContain(d);
  });

  it('host comes from options when valid, else first player', () => {
    expect(eng().init(mk(4), { host: 'p2' }).host).toBe('p2');
    expect(eng().init(mk(4), { host: 'zz' }).host).toBe('p0');
  });

  it('tick moves ready -> play with the write deadline', () => {
    const E = eng();
    const s = E.tick(E.init(mk(4), { guess: 30 }), T0);
    expect(s.phase).toBe('play');
    expect(s.round).toBe(0);
    expect(s.deadline).toBe(T0 + 45000);
    expect(E.tick(s, T0 + 100)).toBe(s);
  });
});

describe('online submit validation', () => {
  it('accepts a valid write and records it in the player\'s own chain', () => {
    const E = eng();
    let s = start(E, 4);
    s = act(E, s, 'p2', 'submit', { r: 0, kind: 'write', text: '  Cow   on a bike ' });
    expect(s.chains[2].steps[0]).toEqual({ k: 'write', by: 'p2', t: 'Cow on a bike' });
    expect(E.publicView(s).done).toEqual(['p2']);
    expect(E.privateView(s, 'p2').submitted).toBe(true);
  });

  it('rejects strangers, wrong round, wrong kind, bad text, double submits, late submits', () => {
    const E = eng();
    const s = start(E, 4);
    expect(act(E, s, 'zz', 'submit', { r: 0, kind: 'write', text: 'hi' })).toBe(s);
    expect(act(E, s, 'p0', 'submit', { r: 1, kind: 'write', text: 'hi' })).toBe(s);
    expect(act(E, s, 'p0', 'submit', { r: 0, kind: 'draw', d: DOT })).toBe(s);
    expect(act(E, s, 'p0', 'submit', { r: 0, kind: 'write', text: '' })).toBe(s);
    expect(act(E, s, 'p0', 'submit', { r: 0, kind: 'write', text: 'x'.repeat(81) })).toBe(s);
    expect(act(E, s, 'p0', 'submit', { r: 0, kind: 'write', text: { evil: 1 } })).toBe(s);
    expect(act(E, s, 'p0', 'submit', null)).toBe(s);
    expect(act(E, s, 'p0', 'submit', { r: 0, kind: 'write', text: 'late' }, s.deadline + GRACE_MS + 1)).toBe(s);
    expect(act(E, s, 'p0', 'submit', { r: 0, kind: 'write', text: 'in grace' }, s.deadline + GRACE_MS)).not.toBe(s);
    expect(E.reduce(s, { from: 'p0', type: 'submit', payload: { r: 0, kind: 'write', text: 'x' } })).toBe(s); // no timestamp
    const once = act(E, s, 'p0', 'submit', { r: 0, kind: 'write', text: 'first' });
    expect(act(E, once, 'p0', 'submit', { r: 0, kind: 'write', text: 'second' })).toBe(once);
  });

  it('rejects invalid or oversized drawings in a draw round', () => {
    const E = eng();
    let s = playRound(E, start(E, 4));
    expect(s.round).toBe(1);
    expect(act(E, s, 'p0', 'submit', { r: 1, kind: 'draw', d: [{ c: 9, w: 0, p: '1,1' }] }, s.deadline)).toBe(s);
    const pts = Array.from({ length: 1400 }, (_, i) => `${i % 1000},${i % 999}`).join(',');
    expect(act(E, s, 'p0', 'submit', { r: 1, kind: 'draw', d: Array.from({ length: 6 }, () => ({ c: 0, w: 0, p: pts })) }, s.deadline)).toBe(s);
    expect(act(E, s, 'p0', 'submit', { r: 1, kind: 'draw', text: 'hi' }, s.deadline).chains[chainFor(0, 1, 4)].steps[1]).toEqual({ k: 'draw', by: 'p0' }); // no d = blank page
    s = act(E, s, 'p1', 'submit', { r: 1, kind: 'draw', d: LINE(3) }, s.deadline);
    expect(s.chains[chainFor(1, 1, 4)].steps[1]).toEqual({ k: 'draw', by: 'p1', d: LINE(3) });
  });

  it('advances when everyone submitted, next deadline from the last submit', () => {
    const E = eng();
    let s = start(E, 3, { draw: 45 });
    const at = T0 + 5000;
    s = playRound(E, s, at);
    expect(s.round).toBe(1);
    expect(s.deadline).toBe(at + 45000);
    expect(E.publicView(s).done).toEqual([]);
  });

  it('deadline + grace fills placeholders: dealt prompt, blank drawing, ran-out text', () => {
    const E = eng();
    let s = start(E, 3);
    s = act(E, s, 'p0', 'submit', { r: 0, kind: 'write', text: 'Mine' });
    expect(E.tick(s, s.deadline + GRACE_MS)).toBe(s); // still in grace
    s = E.tick(s, s.deadline + GRACE_MS + 1);
    expect(s.round).toBe(1);
    expect(s.chains[0].steps[0].t).toBe('Mine');
    expect(s.chains[1].steps[0]).toEqual({ k: 'write', by: 'p1', t: s.dealt.p1, auto: true });
    // round 1 (draw): nobody draws
    s = E.tick(s, s.deadline + GRACE_MS + 1);
    expect(s.round).toBe(2);
    s.chains.forEach((ch, c) => expect(ch.steps[1]).toEqual({ k: 'draw', by: `p${seatFor(c, 1, 3)}`, skip: true }));
    // round 2 (guess): nobody guesses -> reveal
    s = E.tick(s, s.deadline + GRACE_MS + 1);
    expect(s.phase).toBe('reveal');
    expect(s.chains[0].steps[2]).toEqual({ k: 'guess', by: 'p2', t: TIMEOUT_TEXT, skip: true });
  });
});

describe('private view', () => {
  it('write round: only your dealt prompt', () => {
    const E = eng();
    const s = start(E, 4);
    for (const p of s.pl) {
      const v = E.privateView(s, p.id);
      expect(v.kind).toBe('write');
      expect(v.dealt).toBe(s.dealt[p.id]);
      expect(v.prev).toBeUndefined();
      expect(v.deadline).toBe(s.deadline);
    }
    expect(E.privateView(s, 'zz')).toBeNull();
  });

  it('draw round shows the phrase from the right chain; guess shows the right drawing', () => {
    const E = eng();
    let s = playRound(E, start(E, 4));
    for (let p = 0; p < 4; p++) {
      const v = E.privateView(s, `p${p}`);
      const c = chainFor(p, 1, 4);
      expect(v.kind).toBe('draw');
      expect(v.prev).toEqual({ k: 'write', t: `p${c} r0` });
      expect(JSON.stringify(v)).not.toContain('Prompt'); // dealt prompts were not used
    }
    // each player draws a different colour so we can tell the drawings apart
    for (let p = 0; p < 4; p++) s = act(E, s, `p${p}`, 'submit', { r: 1, kind: 'draw', d: LINE(p) }, s.deadline);
    expect(s.round).toBe(2);
    for (let p = 0; p < 4; p++) {
      const v = E.privateView(s, `p${p}`);
      const c = chainFor(p, 2, 4);
      const drawer = seatFor(c, 1, 4);
      expect(v.kind).toBe('guess');
      expect(v.prev).toEqual({ k: 'draw', d: LINE(drawer) });
      expect(drawer).not.toBe(p);
    }
  });

  it('falls back past skipped steps', () => {
    const E = eng();
    let s = playRound(E, start(E, 4));            // r0 written
    s = E.tick(s, s.deadline + GRACE_MS + 1);      // r1: no drawings
    const v = E.privateView(s, 'p0');
    expect(v.kind).toBe('guess');
    expect(v.prev).toEqual({ none: true });        // nothing to guess from
    s = E.tick(s, s.deadline + GRACE_MS + 1);      // r2: no guesses
    const d = E.privateView(s, 'p0');
    expect(d.kind).toBe('draw');
    const c = chainFor(0, 3, 4);
    expect(d.prev).toEqual({ k: 'write', t: `p${c} r0` }); // back to the original phrase
    expect(prevFor(s, c, 3)).toEqual(d.prev);
  });

  it('hides the task once submitted and is null outside play', () => {
    const E = eng();
    let s = playRound(E, start(E, 3));
    s = act(E, s, 'p0', 'submit', { r: 1, kind: 'draw', d: DOT }, s.deadline);
    const v = E.privateView(s, 'p0');
    expect(v.submitted).toBe(true);
    expect(v.prev).toBeUndefined();
    expect(E.privateView(E.init(mk(3), {}), 'p0')).toBeNull();
  });
});

describe('public view stays small and secret', () => {
  it('during play: no phrases or drawings', () => {
    const E = eng();
    let s = start(E, 4);
    s = act(E, s, 'p0', 'submit', { r: 0, kind: 'write', text: 'SECRET PHRASE' });
    const pub = E.publicView(s);
    const json = JSON.stringify(pub);
    expect(json).not.toContain('SECRET');
    Object.values(s.dealt).forEach((d) => expect(json).not.toContain(d));
    expect(pub).toMatchObject({ phase: 'play', round: 0, kind: 'write', deadline: s.deadline, done: ['p0'], rounds: 4 });
    expect(json.length).toBeLessThan(600);
  });

  it('no undefined anywhere in any view, whole game', () => {
    const E = eng();
    let s = E.init(mk(4), {});
    const check = () => { noUndefined(E.publicView(s)); s.pl.forEach((p) => noUndefined(E.privateView(s, p.id))); };
    check();
    s = E.tick(s, T0); check();
    while (s.phase === 'play') { s = playRound(E, s); check(); }
    while (s.phase === 'reveal') { s = act(E, s, s.host, 'next'); check(); }
    expect(s.phase).toBe('done');
  });
});

describe('reveal', () => {
  function toReveal(n = 4) {
    const E = eng();
    let s = start(E, n, { host: 'p1' });
    while (s.phase === 'play') s = playRound(E, s);
    return { E, s };
  }

  it('reveals chain by chain, step by step, only the current chain up to the current step', () => {
    const { E, s: s0 } = toReveal(4);
    let s = s0;
    expect(s.phase).toBe('reveal');
    let pub = E.publicView(s);
    expect(pub).toMatchObject({ c: 0, s: 0, len: 4, n: 4 });
    expect(pub.chain.owner).toBe('p0');
    expect(pub.chain.steps).toEqual([{ k: 'write', by: 'p0', t: 'p0 r0' }]);
    s = act(E, s, 'p1', 'next');
    pub = E.publicView(s);
    expect(pub.chain.steps).toHaveLength(2);
    expect(pub.chain.steps[1]).toEqual({ k: 'draw', by: 'p1', d: LINE() });
    expect(JSON.stringify(pub)).not.toContain('p1 r0'); // other chains stay hidden
    s = act(E, s, 'p1', 'next'); s = act(E, s, 'p1', 'next');
    expect(E.publicView(s).chain.steps.map((x) => x.by)).toEqual(['p0', 'p1', 'p2', 'p3']);
    expect(E.publicView(s).chain.steps[2]).toEqual({ k: 'guess', by: 'p2', t: 'p2 r2' });
    s = act(E, s, 'p1', 'next');
    expect(s.rv).toEqual({ c: 1, s: 0 });
    expect(E.publicView(s).chain.steps).toEqual([{ k: 'write', by: 'p1', t: 'p1 r0' }]);
  });

  it('only the host can step, and stale taps are ignored', () => {
    const { E, s } = toReveal(4);
    expect(act(E, s, 'p0', 'next')).toBe(s);
    expect(act(E, s, 'p1', 'next', { c: 0, s: 1 })).toBe(s); // expected step does not match
    const a = act(E, s, 'p1', 'next', { c: 0, s: 0 });
    expect(a.rv).toEqual({ c: 0, s: 1 });
    expect(act(E, a, 'p1', 'next', { c: 0, s: 0 })).toBe(a); // double tap
  });

  it('skipChain, prevChain and done summary', () => {
    const { E, s: s0 } = toReveal(3);
    let s = act(E, s0, 'p1', 'skipChain');
    expect(s.rv).toEqual({ c: 1, s: 0 });
    s = act(E, s, 'p1', 'prevChain');
    expect(s.rv).toEqual({ c: 0, s: 2 });
    expect(act(E, s0, 'p1', 'prevChain')).toBe(s0);
    s = act(E, s, 'p1', 'skipChain'); s = act(E, s, 'p1', 'skipChain');
    expect(s.rv).toEqual({ c: 2, s: 0 });
    s = act(E, s, 'p1', 'skipChain');
    expect(s.phase).toBe('done');
    const pub = E.publicView(s);
    expect(pub.sum).toEqual([
      { owner: 'p0', first: 'p0 r0', last: 'p2 r2' },
      { owner: 'p1', first: 'p1 r0', last: 'p0 r2' },
      { owner: 'p2', first: 'p2 r0', last: 'p1 r2' },
    ]);
    expect(pub.chain).toBeUndefined();
  });

  it('next at the very end finishes the game', () => {
    const { E, s: s0 } = toReveal(2);
    let s = s0;
    let guard = 0;
    while (s.phase === 'reveal' && guard++ < 20) s = act(E, s, 'p1', 'next');
    expect(guard).toBe(4); // 2 chains x 2 steps
    expect(s.phase).toBe('done');
  });

  it('ignores reveal actions during play', () => {
    const E = eng();
    const s = start(E, 4);
    expect(act(E, s, 'p0', 'next')).toBe(s);
  });
});

describe('full online game', () => {
  it('10 players: 8 rounds, each chain has 8 steps by 8 different people', () => {
    const E = eng();
    let s = start(E, 10);
    let rounds = 0;
    while (s.phase === 'play') { s = playRound(E, s); rounds++; }
    expect(rounds).toBe(8);
    expect(s.phase).toBe('reveal');
    s.chains.forEach((ch, c) => {
      expect(ch.steps).toHaveLength(8);
      expect(ch.steps.map((x) => x.k)).toEqual(['write', 'draw', 'guess', 'draw', 'guess', 'draw', 'guess', 'draw']);
      expect(new Set(ch.steps.map((x) => x.by)).size).toBe(8);
      expect(ch.steps[0].by).toBe(`p${c}`);
    });
  });

  it('a player who goes quiet does not stall the game', () => {
    const E = eng();
    let s = start(E, 4);
    let guard = 0;
    while (s.phase === 'play' && guard++ < 20) {
      const r = s.round;
      for (const p of s.pl.slice(1)) {
        const kind = kindOf(r);
        s = act(E, s, p.id, 'submit', kind === 'draw' ? { r, kind, d: DOT } : { r, kind, text: 'ok' }, s.deadline - 10);
      }
      expect(s.round).toBe(r);
      s = E.tick(s, s.deadline + GRACE_MS + 1);
    }
    expect(s.phase).toBe('reveal');
    expect(guard).toBe(4);
  });
});

describe('one phone (local)', () => {
  const L = (n, opts = {}) => eng().init(mk(n), { ...opts, local: true });

  it('one chain, starts in play without a timer, only the first player has a task', () => {
    const E = eng();
    const s = E.init(mk(5), { local: true });
    expect(s.phase).toBe('play');
    expect(s.chains).toHaveLength(1);
    expect(s.deadline).toBeNull();
    expect(Object.keys(s.dealt)).toEqual(['p0']);
    expect(E.privateView(s, 'p0')).toMatchObject({ kind: 'write', dealt: s.dealt.p0, deadline: 0 });
    expect(E.privateView(s, 'p1')).toBeNull();
    expect(E.publicView(s).worker).toBe('p0');
    expect(E.tick(s, T0 + 10 ** 9)).toBe(s); // no timer until begin
  });

  it('begin starts the step timer, only for the current player', () => {
    const E = eng();
    const s = E.init(mk(4), { local: true, guess: 20 });
    expect(act(E, s, 'p1', 'begin', { r: 0 })).toBe(s);
    expect(act(E, s, 'p0', 'begin', { r: 1 })).toBe(s);
    expect(act(E, s, 'p0', 'submit', { r: 0, kind: 'write', text: 'too early' })).toBe(s); // must begin first
    const b = act(E, s, 'p0', 'begin', { r: 0 }, T0);
    expect(b.deadline).toBe(T0 + 35000);
    expect(act(E, b, 'p0', 'begin', { r: 0 }, T0 + 5)).toBe(b);
  });

  it('passes round the table in play order and ends after every player (cap 8)', () => {
    const E = eng();
    let s = E.init(mk(5), { local: true });
    for (let k = 0; k < 5; k++) {
      const id = `p${k}`;
      expect(E.publicView(s).worker).toBe(id);
      for (const other of s.pl) if (other.id !== id) expect(E.privateView(s, other.id)).toBeNull();
      s = act(E, s, id, 'begin', { r: k }, T0);
      const kind = kindOf(k);
      expect(act(E, s, `p${(k + 1) % 5}`, 'submit', kind === 'draw' ? { r: k, kind, d: DOT } : { r: k, kind, text: 'x' }, T0 + 10)).toBe(s);
      if (k > 0) expect(E.privateView(s, id).prev).toBeTruthy();
      s = act(E, s, id, 'submit', kind === 'draw' ? { r: k, kind, d: LINE() } : { r: k, kind, text: `step ${k}` }, T0 + 10);
      expect(s.deadline).toBeNull();
    }
    expect(s.phase).toBe('reveal');
    expect(s.chains[0].steps.map((x) => x.by)).toEqual(['p0', 'p1', 'p2', 'p3', 'p4']);
    expect(L(10).rounds).toBe(8);
  });

  it('timeout via tick fills a placeholder, reveal can be stepped by anyone', () => {
    const E = eng();
    let s = E.init(mk(4), { local: true });
    s = act(E, s, 'p0', 'begin', { r: 0 }, T0);
    s = E.tick(s, s.deadline + GRACE_MS + 1);
    expect(s.round).toBe(1);
    expect(s.chains[0].steps[0]).toMatchObject({ k: 'write', by: 'p0', auto: true, t: s.dealt.p0 });
    for (let k = 1; k < 4; k++) { s = act(E, s, `p${k}`, 'begin', { r: k }, T0); s = E.tick(s, s.deadline + GRACE_MS + 1); }
    expect(s.phase).toBe('reveal');
    s = act(E, s, 'p3', 'next');
    expect(s.rv).toEqual({ c: 0, s: 1 });
    s = act(E, s, 'p2', 'skipChain');
    expect(s.phase).toBe('done');
  });
});
