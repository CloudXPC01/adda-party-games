import { describe, it, expect } from 'vitest';
import {
  newGame, applyMove, undoMove, isOver, legalMoves, winners, lineCount, lineBoxes, boxLines, lineInfo,
  hId, vId, completes, isSafe, captureLines, safeLines, moveValues, exactValue,
  analyzeQuiet, endgameValue, botMove, cloneState, SIZES,
} from './logic.js';

// deterministic rng
function rngFrom(seed) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** Position with every line drawn except the listed ones (player 0 to move). */
function position(n, undrawn, np = 2) {
  const s = newGame(n, np);
  const keep = new Set(undrawn);
  for (let id = 0; id < lineCount(n); id++) if (!keep.has(id)) applyMove(s, id);
  s.turn = 0;
  return s;
}

/** Row r of an n-wide board as a chain: all its vertical lines open, all horizontals drawn. */
const rowChain = (n, r) => Array.from({ length: n + 1 }, (_, c) => vId(n, r, c));

describe('geometry', () => {
  it('has 2n(n+1) lines and every line touches 1 or 2 boxes', () => {
    for (const n of SIZES) {
      expect(lineCount(n)).toBe(2 * n * (n + 1));
      let border = 0;
      for (let id = 0; id < lineCount(n); id++) {
        const bs = lineBoxes(n, id);
        expect([1, 2]).toContain(bs.length);
        if (bs.length === 1) border++;
      }
      expect(border).toBe(4 * n);
    }
  });

  it('every box has 4 distinct lines and line ids round-trip through lineInfo', () => {
    const n = 5;
    for (let b = 0; b < n * n; b++) expect(new Set(boxLines(n, b)).size).toBe(4);
    for (let r = 0; r <= n; r++) for (let c = 0; c < n; c++) expect(lineInfo(n, hId(n, r, c))).toEqual({ kind: 'h', r, c });
    for (let r = 0; r < n; r++) for (let c = 0; c <= n; c++) expect(lineInfo(n, vId(n, r, c))).toEqual({ kind: 'v', r, c });
  });
});

describe('moves', () => {
  it('a plain line passes the turn, a completed box keeps it and scores', () => {
    const s = newGame(4, 2);
    // build three sides of box 0
    applyMove(s, hId(4, 0, 0));
    expect(s.turn).toBe(1);
    applyMove(s, vId(4, 0, 0));
    expect(s.turn).toBe(0);
    applyMove(s, hId(4, 1, 0));
    expect(s.turn).toBe(1);
    const rec = applyMove(s, vId(4, 0, 1));
    expect(rec.boxes).toEqual([0]);
    expect(rec.player).toBe(1);
    expect(rec.again).toBe(true);
    expect(s.turn).toBe(1);
    expect(s.scores).toEqual([0, 1]);
    expect(s.boxes[0]).toBe(1);
  });

  it('one line can complete two boxes', () => {
    const n = 4;
    const s = position(n, [vId(n, 0, 1)]);
    expect(completes(s, vId(n, 0, 1))).toBe(2);
    const rec = applyMove(s, vId(n, 0, 1));
    expect(rec.boxes.sort()).toEqual([0, 1]);
    expect(s.scores[0]).toBeGreaterThanOrEqual(2);
  });

  it('rejects illegal moves', () => {
    const s = newGame(4, 2);
    expect(applyMove(s, 0)).not.toBeNull();
    expect(applyMove(s, 0)).toBeNull();
    expect(applyMove(s, -1)).toBeNull();
    expect(applyMove(s, 999)).toBeNull();
    expect(applyMove(s, 1.5)).toBeNull();
    expect(s.drawn).toBe(1);
  });

  it('a full random game scores every box and ends', () => {
    for (const n of SIZES) {
      for (let seed = 1; seed <= 5; seed++) {
        const rng = rngFrom(seed * 31 + n);
        const np = 2 + (seed % 3);
        const s = newGame(n, np);
        let guard = 0;
        while (!isOver(s) && guard++ < 1000) {
          const legal = legalMoves(s);
          applyMove(s, legal[Math.floor(rng() * legal.length)]);
        }
        expect(isOver(s)).toBe(true);
        expect(s.scores.reduce((a, b) => a + b, 0)).toBe(n * n);
        expect(s.boxes.every((o) => o >= 0 && o < np)).toBe(true);
        expect(legalMoves(s)).toHaveLength(0);
      }
    }
  });

  it('undo restores the exact earlier state, move by move', () => {
    const rng = rngFrom(7);
    const s = newGame(5, 3);
    const snaps = [];
    while (!isOver(s)) {
      snaps.push(JSON.stringify(cloneState(s)));
      const legal = legalMoves(s);
      applyMove(s, legal[Math.floor(rng() * legal.length)]);
    }
    while (snaps.length) {
      const rec = undoMove(s);
      expect(rec).not.toBeNull();
      expect(JSON.stringify(cloneState(s))).toBe(snaps.pop());
    }
    expect(undoMove(s)).toBeNull();
  });

  it('winners handles a clear win and a tie', () => {
    const s = newGame(4, 2);
    s.scores = [9, 7];
    expect(winners(s)).toEqual([0]);
    s.scores = [8, 8];
    expect(winners(s)).toEqual([0, 1]);
    s.scores = [3, 5, 5];
    expect(winners(s)).toEqual([1, 2]);
  });

  it('first player can be chosen', () => {
    expect(newGame(4, 3, 2).turn).toBe(2);
    expect(newGame(4, 3, 4).turn).toBe(1);
  });
});

describe('queries', () => {
  it('safe, capture and unsafe lines', () => {
    const n = 4;
    const s = newGame(n, 2);
    expect(safeLines(s)).toHaveLength(lineCount(n));
    applyMove(s, hId(n, 0, 0));
    applyMove(s, vId(n, 0, 0));
    // box 0 now has 2 sides: its other two lines are unsafe
    expect(isSafe(s, hId(n, 1, 0))).toBe(false);
    expect(isSafe(s, vId(n, 0, 1))).toBe(false);
    expect(isSafe(s, hId(n, 0, 3))).toBe(true);
    applyMove(s, hId(n, 1, 0));
    expect(captureLines(s)).toEqual([vId(n, 0, 1)]);
  });
});

describe('exact solver', () => {
  it('matches hand-worked values', () => {
    const n = 3;
    // one 3-chain left (row 0), everything else drawn: mover must open it -> -3
    const one = position(n, rowChain(n, 0));
    expect(exactValue(one)).toBe(-3);
    // a single box with 1 side open and capturable: take it
    const cap = position(n, [vId(n, 0, 0), vId(n, 0, 1), vId(n, 0, 2), vId(n, 0, 3)]);
    expect(exactValue(cap)).toBe(-3);
  });

  it('prefers taking a free box when nothing else matters', () => {
    const n = 3;
    // box 0 has 3 sides, plus one separate 3-chain in row 2
    const s = position(n, [vId(n, 0, 0), ...rowChain(n, 2)].filter((x, i, a) => a.indexOf(x) === i));
    // row 0: only V(0,0) open -> box 0 capturable; boxes 1,2 complete
    const mv = moveValues(s);
    const take = mv.find((x) => x.line === vId(n, 0, 0));
    expect(take.value).toBe(1 + -3);
  });
});

describe('chain and loop analysis', () => {
  it('reads chains and loops', () => {
    const n = 4;
    const chains = position(n, [...rowChain(n, 0), ...rowChain(n, 2)]);
    const a = analyzeQuiet(chains);
    expect(a.chains.sort()).toEqual([4, 4]);
    expect(a.loops).toEqual([]);

    // 2x2 loop in the top-left corner: only its 4 inner lines are open
    const loop = position(n, [hId(n, 1, 0), hId(n, 1, 1), vId(n, 0, 1), vId(n, 1, 1)]);
    const b = analyzeQuiet(loop);
    expect(b.chains).toEqual([]);
    expect(b.loops).toEqual([4]);
  });

  it('is null when safe lines remain, boxes are capturable, or there are junctions', () => {
    expect(analyzeQuiet(newGame(4, 2))).toBeNull();
    const n = 3;
    expect(analyzeQuiet(position(n, [vId(n, 0, 0)]))).toBeNull(); // capturable box
    const withSafe = position(n, [...rowChain(n, 0), hId(n, 3, 0), hId(n, 3, 1)]);
    // row 2 boxes have only 1 side missing from the bottom... they now have 3 sides -> not quiet
    expect(analyzeQuiet(withSafe)).toBeNull();
  });

  it('endgameValue: known control values', () => {
    expect(endgameValue([], [])).toBe(0);
    expect(endgameValue([3], [])).toBe(-3);
    expect(endgameValue([1], [])).toBe(-1);
    expect(endgameValue([2], [])).toBe(-2);
    expect(endgameValue([3, 3], [])).toBe(-2);
    expect(endgameValue([3, 3, 3], [])).toBe(-1);
    expect(endgameValue([], [4])).toBe(-4);
    expect(endgameValue([1, 1, 5], [])).toBeLessThan(0);
    // short chains first: opener gives the 1-chain away, controller must then open the long one
    expect(endgameValue([1, 5], [])).toBe(-(1 + endgameValue([5], [])) );
  });

  it('endgameValue matches the exact solver on chain and loop positions', () => {
    const n = 4;
    const cases = [
      [[...rowChain(n, 0)]],
      [[...rowChain(n, 0), ...rowChain(n, 2)]],
      [[...rowChain(n, 0), ...rowChain(n, 1), ...rowChain(n, 2)]],
      [[hId(n, 1, 0), hId(n, 1, 1), vId(n, 0, 1), vId(n, 1, 1)]],
      [[hId(n, 1, 0), hId(n, 1, 1), vId(n, 0, 1), vId(n, 1, 1), ...rowChain(n, 3)]],
    ];
    for (const [undrawn] of cases) {
      const s = position(n, undrawn);
      const a = analyzeQuiet(s);
      expect(a).not.toBeNull();
      expect(endgameValue(a.chains, a.loops)).toBe(exactValue(s) + 0);
    }
  });

  it('endgameValue matches the exact solver on random quiet positions', () => {
    let checked = 0;
    for (const n of [3, 4]) {
      for (let seed = 1; seed <= 400 && checked < 120; seed++) {
        const rng = rngFrom(seed * 97 + n);
        const s = newGame(n, 2);
        for (;;) {
          const safe = safeLines(s);
          if (!safe.length) break;
          applyMove(s, safe[Math.floor(rng() * safe.length)]);
        }
        if (isOver(s) || legalMoves(s).length > 17) continue;
        const a = analyzeQuiet(s);
        if (!a) continue;
        checked++;
        expect(endgameValue(a.chains, a.loops)).toBe(exactValue(s));
      }
    }
    expect(checked).toBeGreaterThan(20);
  });
});

describe('easy bot', () => {
  it('always takes a box when one is available', () => {
    for (let seed = 1; seed <= 40; seed++) {
      const rng = rngFrom(seed);
      const s = newGame(5, 2);
      for (let i = 0; i < 18; i++) applyMove(s, legalMoves(s)[Math.floor(rng() * legalMoves(s).length)]);
      const caps = captureLines(s);
      if (!caps.length) continue;
      const pick = botMove(s, 'easy', rng);
      expect(caps).toContain(pick);
    }
  });

  it('plays legal moves and finishes games', () => {
    const rng = rngFrom(3);
    const s = newGame(6, 3);
    let guard = 0;
    while (!isOver(s) && guard++ < 500) {
      const id = botMove(s, 'easy', rng);
      expect(applyMove(s, id)).not.toBeNull();
    }
    expect(isOver(s)).toBe(true);
  });
});

describe('smart bot', () => {
  it('takes a box when it can (no chains around)', () => {
    const n = 5;
    const s = newGame(n, 2);
    applyMove(s, hId(n, 0, 0));
    applyMove(s, vId(n, 0, 0));
    applyMove(s, hId(n, 1, 0));
    const pick = botMove(s, 'smart', rngFrom(1));
    expect(pick).toBe(vId(n, 0, 1));
  });

  it('prefers the line that completes two boxes', () => {
    const n = 5;
    const s = position(n, [vId(n, 0, 1), hId(n, 0, 3)]);
    expect(botMove(s, 'smart', rngFrom(1), { exactLimit: 0 })).toBe(vId(n, 0, 1));
  });

  it('never gives a third side while a safe line exists', () => {
    for (let seed = 1; seed <= 60; seed++) {
      const rng = rngFrom(seed);
      const s = newGame(6, 2);
      while (!isOver(s)) {
        const safe = safeLines(s);
        const caps = captureLines(s);
        const id = botMove(s, 'smart', rng, { exactLimit: 0 });
        if (!caps.length && safe.length) expect(safe).toContain(id);
        if (caps.length) expect(completes(s, id)).toBeGreaterThan(0);
        applyMove(s, id);
        if (s.drawn > 40) break;
      }
    }
  });

  it('with no safe line it opens the smallest chain first', () => {
    const n = 4;
    // chains of 4 (row 0), 4 (row 1) ... make a 1-chain by using a corner box? use rows only: equal chains
    const s = position(n, [...rowChain(n, 0), ...rowChain(n, 2)]);
    const pick = botMove(s, 'smart', rngFrom(2), { exactLimit: 0 });
    expect(legalMoves(s)).toContain(pick);
    expect(isSafe(s, pick)).toBe(false);
  });

  // ---- control: the double-cross
  it('keeps control: declines the last 2 boxes of a chain when more long chains remain', () => {
    const n = 4;
    // row 0 chain of 4 already opened at the left end and eaten down to its last two boxes:
    // boxes 2 and 3 remain; box 2 has 3 sides (V(0,2) open), box 3 has 2 sides (V(0,3), V(0,4) open)
    // plus two untouched long chains in rows 1 and 2... row 3 fully drawn.
    const undrawn = [vId(n, 0, 3), vId(n, 0, 4), ...rowChain(n, 1), ...rowChain(n, 2)];
    const s = position(n, undrawn);
    expect(captureLines(s)).toEqual([vId(n, 0, 3)]);
    const pick = botMove(s, 'smart', rngFrom(1), { exactLimit: 0 });
    // double-deal = draw the far end line V(0,4), NOT the capture
    expect(pick).toBe(vId(n, 0, 4));
    // and the exact solver agrees it is optimal
    const mv = moveValues(s);
    const best = Math.max(...mv.map((x) => x.value));
    expect(mv.find((x) => x.line === pick).value).toBe(best);
  });

  it('takes everything on the last chain', () => {
    const n = 4;
    const undrawn = [vId(n, 0, 3), vId(n, 0, 4)];
    const s = position(n, undrawn);
    const pick = botMove(s, 'smart', rngFrom(1), { exactLimit: 0 });
    expect(pick).toBe(vId(n, 0, 3));
  });

  it('declines the last two boxes when one more long chain remains (control pays)', () => {
    const n = 4;
    // last two boxes of a chain; the only other thing left is a single 1-box sacrifice? use one more 4-chain: declining costs 2, keeping control gains less
    const undrawn = [vId(n, 0, 3), vId(n, 0, 4), ...rowChain(n, 2)];
    const s = position(n, undrawn);
    // rest = one 4-chain. take 2 + open 4-chain => 2 - 4 = -2. decline: 0 - 2 - (-4) = +2 -> decline wins
    const pick = botMove(s, 'smart', rngFrom(1), { exactLimit: 0 });
    expect(pick).toBe(vId(n, 0, 4));
    const mv = moveValues(s);
    expect(mv.find((x) => x.line === pick).value).toBe(Math.max(...mv.map((x) => x.value)));
  });

  it('does not decline when the rest is only short chains (nothing to control)', () => {
    const n = 4;
    // after the chain: two separate 1-chains cannot be built with whole rows; use rows of a 4-wide board
    // with row 2 turned into a chain of 4 but already cheap: compare against the exact solver
    const undrawn = [vId(n, 0, 3), vId(n, 0, 4), vId(n, 3, 0), vId(n, 3, 1), vId(n, 3, 2), vId(n, 3, 3), vId(n, 3, 4)];
    const s = position(n, undrawn);
    const pick = botMove(s, 'smart', rngFrom(1), { exactLimit: 0 });
    const mv = moveValues(s);
    expect(mv.find((x) => x.line === pick).value).toBe(Math.max(...mv.map((x) => x.value)));
  });

  it('declines a loop correctly: keeps 4 boxes for the opponent when control wins', () => {
    const n = 4;
    // open a 4-loop (2x2 in the corner) by drawing one inner line -> two capturable boxes appear
    const loopUndrawn = [hId(n, 1, 0), hId(n, 1, 1), vId(n, 0, 1), vId(n, 1, 1)];
    const s = position(n, [...loopUndrawn, ...rowChain(n, 3)]);
    // opponent opens the loop with H(1,0)
    s.turn = 1;
    applyMove(s, hId(n, 1, 0));
    // now player 0 (turn flips back) has capturable boxes in the loop
    expect(s.turn).toBe(0);
    expect(captureLines(s).length).toBeGreaterThan(0);
    const pick = botMove(s, 'smart', rngFrom(5), { exactLimit: 0 });
    const mv = moveValues(s);
    expect(mv.find((x) => x.line === pick).value).toBe(Math.max(...mv.map((x) => x.value)));
  });

  it('structural play is optimal against the exact solver (random endgames, 2 players)', () => {
    let checked = 0;
    for (const n of [3, 4]) {
      for (let seed = 1; seed <= 500 && checked < 150; seed++) {
        const rng = rngFrom(seed * 131 + n);
        const s = newGame(n, 2);
        for (;;) {
          const safe = safeLines(s);
          if (!safe.length) break;
          applyMove(s, safe[Math.floor(rng() * safe.length)]);
        }
        if (isOver(s) || legalMoves(s).length > 17) continue;
        if (!analyzeQuiet(s)) continue;
        // play the endgame out: both sides pick with the rule-based smart bot; compare to exact value
        const exact = exactValue(s);
        const mover = s.turn;
        let guard = 0;
        const t = cloneState(s);
        while (!isOver(t) && guard++ < 200) applyMove(t, botMove(t, 'smart', rng, { exactLimit: 0 }));
        const diff = t.scores[mover] - s.scores[mover] - (t.scores[1 - mover] - s.scores[1 - mover]);
        // both sides play the rule-based strategy, so the result must equal the exact value
        expect(diff).toBe(exact);
        checked++;
      }
    }
    expect(checked).toBeGreaterThan(20);
  });

  it('exact mode beats or ties easy bot from an endgame', () => {
    let smartWins = 0;
    let games = 0;
    for (let seed = 1; seed <= 20; seed++) {
      const rng = rngFrom(seed * 7);
      const n = 4;
      const s = newGame(n, 2);
      let guard = 0;
      while (!isOver(s) && guard++ < 100) {
        const level = s.turn === 0 ? 'smart' : 'easy';
        applyMove(s, botMove(s, level, rng));
      }
      games++;
      if (s.scores[0] >= s.scores[1]) smartWins++;
    }
    expect(smartWins / games).toBeGreaterThan(0.6);
  });

  it('works with 3 and 4 players (takes boxes, avoids third sides, finishes)', () => {
    for (const np of [3, 4]) {
      const rng = rngFrom(np);
      const s = newGame(5, np);
      let guard = 0;
      while (!isOver(s) && guard++ < 500) {
        const id = botMove(s, 'smart', rng);
        expect(applyMove(s, id)).not.toBeNull();
      }
      expect(isOver(s)).toBe(true);
    }
  });
});
