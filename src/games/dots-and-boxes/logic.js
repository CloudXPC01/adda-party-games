// Dots & Boxes: pure rules, no DOM.
//
// A board of n x n boxes has (n+1) x (n+1) dots and 2 n (n+1) lines.
// Line ids: horizontal H(r,c) = r*n + c           (r 0..n,   c 0..n-1)
//           vertical   V(r,c) = (n+1)*n + r*(n+1) + c  (r 0..n-1, c 0..n)
// Box ids:  r*n + c.
//
// State is a plain mutable object so the game can undo cheaply:
//   { n, np, lines[id] = owner|-1, boxes[b] = owner|-1, sides[b] = 0..4,
//     turn, scores[], history[{line, player, boxes[]}], drawn }

export const SIZES = [4, 5, 6];

const GEO = new Map();
function geometry(n) {
  let g = GEO.get(n);
  if (g) return g;
  const hCount = (n + 1) * n;
  const total = 2 * hCount;
  const lineBoxes = Array.from({ length: total }, () => []);
  const boxLines = [];
  for (let r = 0; r < n; r++) {
    for (let c = 0; c < n; c++) {
      const b = r * n + c;
      const top = r * n + c;
      const bottom = (r + 1) * n + c;
      const left = hCount + r * (n + 1) + c;
      const right = left + 1;
      boxLines[b] = [top, bottom, left, right];
      for (const id of boxLines[b]) lineBoxes[id].push(b);
    }
  }
  g = { n, hCount, total, lineBoxes, boxLines };
  GEO.set(n, g);
  return g;
}

export const lineCount = (n) => geometry(n).total;
export const lineBoxes = (n, id) => geometry(n).lineBoxes[id];
export const boxLines = (n, b) => geometry(n).boxLines[b];
export const hId = (n, r, c) => r * n + c;
export const vId = (n, r, c) => (n + 1) * n + r * (n + 1) + c;

/** {kind:'h'|'v', r, c} */
export function lineInfo(n, id) {
  const { hCount } = geometry(n);
  if (id < hCount) return { kind: 'h', r: Math.floor(id / n), c: id % n };
  const k = id - hCount;
  return { kind: 'v', r: Math.floor(k / (n + 1)), c: k % (n + 1) };
}

// ---------------------------------------------------------------- state

export function newGame(n, np, first = 0) {
  const g = geometry(n);
  return {
    n,
    np,
    lines: new Array(g.total).fill(-1),
    boxes: new Array(n * n).fill(-1),
    sides: new Array(n * n).fill(0),
    turn: first % np,
    scores: new Array(np).fill(0),
    history: [],
    drawn: 0,
  };
}

export function cloneState(s, keepHistory = false) {
  return {
    n: s.n,
    np: s.np,
    lines: s.lines.slice(),
    boxes: s.boxes.slice(),
    sides: s.sides.slice(),
    turn: s.turn,
    scores: s.scores.slice(),
    history: keepHistory ? s.history.map((r) => ({ ...r, boxes: r.boxes.slice() })) : [],
    drawn: s.drawn,
  };
}

export const isOver = (s) => s.drawn === s.lines.length;

export function legalMoves(s) {
  const out = [];
  for (let id = 0; id < s.lines.length; id++) if (s.lines[id] === -1) out.push(id);
  return out;
}

export const isLegal = (s, id) => Number.isInteger(id) && id >= 0 && id < s.lines.length && s.lines[id] === -1;

/** Draw a line for the player whose turn it is. Returns {line, player, boxes, again} or null if illegal. */
export function applyMove(s, id) {
  if (!isLegal(s, id)) return null;
  const g = geometry(s.n);
  const p = s.turn;
  s.lines[id] = p;
  s.drawn++;
  const done = [];
  for (const b of g.lineBoxes[id]) {
    s.sides[b]++;
    if (s.sides[b] === 4) {
      s.boxes[b] = p;
      s.scores[p]++;
      done.push(b);
    }
  }
  s.history.push({ line: id, player: p, boxes: done });
  if (!done.length) s.turn = (p + 1) % s.np;
  return { line: id, player: p, boxes: done, again: done.length > 0 && !isOver(s) };
}

/** Take back the last move. Returns the undone record or null. */
export function undoMove(s) {
  const rec = s.history.pop();
  if (!rec) return null;
  const g = geometry(s.n);
  s.lines[rec.line] = -1;
  s.drawn--;
  for (const b of g.lineBoxes[rec.line]) {
    if (s.sides[b] === 4) { s.boxes[b] = -1; s.scores[rec.player]--; }
    s.sides[b]--;
  }
  s.turn = rec.player;
  return rec;
}

/** Indexes of the players with the top score (all of them on a tie). */
export function winners(s) {
  const top = Math.max(...s.scores);
  return s.scores.map((v, i) => (v === top ? i : -1)).filter((i) => i >= 0);
}

// ---------------------------------------------------------------- queries

/** Boxes this line would complete right now (0, 1 or 2). */
export function completes(s, id) {
  let c = 0;
  for (const b of geometry(s.n).lineBoxes[id]) if (s.sides[b] === 3) c++;
  return c;
}

/** True if drawing this line gives no box a third side (and completes nothing). */
export function isSafe(s, id) {
  for (const b of geometry(s.n).lineBoxes[id]) if (s.sides[b] >= 2) return false;
  return true;
}

export function captureLines(s) {
  const out = [];
  for (let id = 0; id < s.lines.length; id++) if (s.lines[id] === -1 && completes(s, id) > 0) out.push(id);
  return out;
}

export function safeLines(s) {
  const out = [];
  for (let id = 0; id < s.lines.length; id++) if (s.lines[id] === -1 && isSafe(s, id)) out.push(id);
  return out;
}

// ---------------------------------------------------------------- exact solver (two players)

/**
 * Exact value of every legal move for the player to move, as boxes gained minus boxes the
 * opponent gains for the rest of the game, both sides playing perfectly. Two-player model.
 * Only practical when few lines remain (about 18 or fewer).
 */
export function moveValues(s) {
  const g = geometry(s.n);
  const rem = legalMoves(s);
  const m = rem.length;
  const sides = Int8Array.from(s.sides);
  const memo = new Map();
  const rec = (mask) => {
    if (mask === 0) return 0;
    const hit = memo.get(mask);
    if (hit !== undefined) return hit;
    let best = -Infinity;
    for (let i = 0; i < m; i++) if (mask & (1 << i)) { const v = play(i, mask); if (v > best) best = v; }
    memo.set(mask, best);
    return best;
  };
  const play = (i, mask) => {
    const bs = g.lineBoxes[rem[i]];
    let c = 0;
    for (const b of bs) { sides[b]++; if (sides[b] === 4) c++; }
    const nm = mask & ~(1 << i);
    const v = c > 0 ? c + rec(nm) : -rec(nm);
    for (const b of bs) sides[b]--;
    return v;
  };
  const full = m >= 31 ? -1 : (1 << m) - 1;
  return rem.map((line, i) => ({ line, value: play(i, full), captures: completes(s, line) }));
}

/** Exact value for the player to move (max of moveValues). 0 when the game is over. */
export function exactValue(s) {
  const mv = moveValues(s);
  return mv.length ? Math.max(...mv.map((x) => x.value)) : 0;
}

// ---------------------------------------------------------------- chains, loops, double-dealing

/**
 * When no box is capturable, no safe line is left, and every open box has exactly two sides
 * drawn, the open boxes form simple chains (both ends on the border/ground) and loops.
 * Returns {chains:[lengths], loops:[lengths], comps:[{type,len,lines,ground,inner}]} or null
 * when the position is anything else (junction boxes, safe lines left, capturable boxes).
 */
export function analyzeQuiet(s) {
  const g = geometry(s.n);
  const open = [];
  for (let b = 0; b < s.n * s.n; b++) {
    if (s.boxes[b] === -1) {
      if (s.sides[b] !== 2) return null;
      open.push(b);
    }
  }
  const seen = new Uint8Array(s.n * s.n);
  const comps = [];
  for (const b0 of open) {
    if (seen[b0]) continue;
    seen[b0] = 1;
    const stack = [b0];
    let len = 0;
    const lines = new Set();
    const ground = [];
    const inner = [];
    while (stack.length) {
      const b = stack.pop();
      len++;
      for (const id of g.boxLines[b]) {
        if (s.lines[id] !== -1) continue;
        if (!lines.has(id)) {
          lines.add(id);
          if (g.lineBoxes[id].length === 1) ground.push(id); else inner.push(id);
        }
        for (const nb of g.lineBoxes[id]) if (nb !== b && !seen[nb]) { seen[nb] = 1; stack.push(nb); }
      }
    }
    if (ground.length !== 0 && ground.length !== 2) return null;
    comps.push({ type: ground.length === 0 ? 'loop' : 'chain', len, lines: [...lines], ground, inner });
  }
  return {
    chains: comps.filter((c) => c.type === 'chain').map((c) => c.len),
    loops: comps.filter((c) => c.type === 'loop').map((c) => c.len),
    comps,
  };
}

const EG_MEMO = new Map();

/**
 * Value for the player who must open something next (boxes gained minus boxes lost from
 * here on), in a position made only of chains and loops, with the other side playing the
 * "keep control" strategy: take everything or decline the last 2 (chain) / 4 (loop).
 * Short chains (1, 2) cannot be declined: a 2-chain is opened in the middle.
 */
export function endgameValue(chains, loops) {
  const cs = chains.slice().sort((a, b) => a - b);
  const ls = loops.slice().sort((a, b) => a - b);
  if (!cs.length && !ls.length) return 0;
  const key = `${cs.join(',')}|${ls.join(',')}`;
  const hit = EG_MEMO.get(key);
  if (hit !== undefined) return hit;
  let best = -Infinity;
  const seenLen = new Set();
  cs.forEach((L, i) => {
    if (seenLen.has(L)) return;
    seenLen.add(L);
    const r = endgameValue(cs.filter((_, j) => j !== i), ls);
    best = Math.max(best, openValue(L, false, r));
  });
  seenLen.clear();
  ls.forEach((L, i) => {
    if (seenLen.has(L)) return;
    seenLen.add(L);
    const r = endgameValue(cs, ls.filter((_, j) => j !== i));
    best = Math.max(best, openValue(L, true, r));
  });
  best += 0; // normalise -0
  EG_MEMO.set(key, best);
  return best;
}

/** Value to the opener of opening one component, given r = value of the rest for whoever opens it next. */
function openValue(L, isLoop, r) {
  if (isLoop) return -Math.max(L + r, L - 8 - r);
  if (L <= 2) return -(L + r);
  return -Math.max(L + r, L - 4 - r);
}

// ---------------------------------------------------------------- bots

const pickOf = (arr, rng) => arr[Math.floor(rng() * arr.length)];

/** Take every box available, doubles first. Mutates s. Returns the lines used. */
function greedyCapture(s) {
  const used = [];
  for (;;) {
    const caps = captureLines(s);
    if (!caps.length) return used;
    const id = caps.find((x) => completes(s, x) === 2) ?? caps[0];
    applyMove(s, id);
    used.push(id);
  }
}

/** How many boxes the next player could grab by greedy capture if `id` were drawn. */
function sacrificeSize(s, id) {
  const t = cloneState(s);
  const rec = applyMove(t, id);
  if (rec.boxes.length) return -1; // it is a capture for us
  const mid = t.scores.reduce((a, b) => a + b, 0);
  greedyCapture(t);
  return t.scores.reduce((a, b) => a + b, 0) - mid;
}

function minSacrifice(s, rng) {
  let best = Infinity;
  let pool = [];
  for (const id of legalMoves(s)) {
    const v = sacrificeSize(s, id);
    if (v < best) { best = v; pool = [id]; } else if (v === best) pool.push(id);
  }
  return pickOf(pool, rng);
}

/**
 * Smart play while boxes are capturable (two players). Takes boxes, except when keeping
 * control pays: it then plays the double-dealing line that leaves 2 boxes (or two pairs, for
 * a loop) for the opponent, so the opponent must open the next chain.
 */
function smartCapture(s) {
  const first = (() => {
    const caps = captureLines(s);
    return caps.find((x) => completes(s, x) === 2) ?? caps[0];
  })();
  if (s.np !== 2) return first;

  // follow the greedy capture sequence, remembering each state along the way
  const steps = [];
  let t = cloneState(s);
  let gained = 0;
  for (;;) {
    steps.push({ state: t, gained });
    const caps = captureLines(t);
    if (!caps.length) break;
    const id = caps.find((x) => completes(t, x) === 2) ?? caps[0];
    t = cloneState(t);
    gained += applyMove(t, id).boxes.length;
  }
  const finalA = analyzeQuiet(t);
  if (!finalA) return first; // not a pure chain/loop endgame: just take everything
  const takeNet = gained + endgameValue(finalA.chains, finalA.loops);

  let best = { net: takeNet, line: -1, step: -1 };
  steps.forEach((st, j) => {
    if (!captureLines(st.state).length) return;
    for (const d of legalMoves(st.state)) {
      if (completes(st.state, d) > 0) continue;
      const u = cloneState(st.state);
      applyMove(u, d);
      const caps = captureLines(u);
      if (!caps.length || !caps.every((x) => completes(u, x) === 2)) continue;
      const handed = caps.length * 2;
      for (const x of caps) applyMove(u, x);
      const qa = analyzeQuiet(u);
      if (!qa) continue;
      const net = st.gained - handed - endgameValue(qa.chains, qa.loops);
      if (net > best.net) best = { net, line: d, step: j };
    }
  });
  if (best.step === 0) return best.line;
  return first;
}

/** Quiet position, nothing safe left: open the cheapest component. */
function openCheapest(s, a, rng) {
  let bestV = -Infinity;
  let pool = [];
  a.comps.forEach((comp, i) => {
    const rest = a.comps.filter((_, j) => j !== i);
    const r = endgameValue(rest.filter((c) => c.type === 'chain').map((c) => c.len), rest.filter((c) => c.type === 'loop').map((c) => c.len));
    const v = openValue(comp.len, comp.type === 'loop', r);
    let line;
    if (comp.type === 'chain') line = comp.len === 2 ? comp.inner[0] : comp.ground[0];
    else line = comp.lines[0];
    if (v > bestV) { bestV = v; pool = [line]; } else if (v === bestV) pool.push(line);
  });
  return pickOf(pool, rng);
}

export const EXACT_LIMIT = 14;

/**
 * Choose a line for the player to move.
 * level 'easy': completes any box it can, otherwise mostly avoids giving a third side.
 * level 'smart': completes boxes, never gives the third side while it has a choice, and with
 *   two players keeps control of the endgame (double-dealing) and plays the last few lines exactly.
 */
export function botMove(s, level = 'easy', rng = Math.random, opts = {}) {
  const legal = legalMoves(s);
  if (!legal.length) return -1;
  const caps = captureLines(s);

  if (level !== 'smart') {
    if (caps.length) return pickOf(caps.filter((x) => completes(s, x) === 2).length ? caps.filter((x) => completes(s, x) === 2) : caps, rng);
    const safe = safeLines(s);
    if (safe.length && rng() < 0.85) return pickOf(safe, rng);
    return pickOf(legal, rng);
  }

  const limit = opts.exactLimit ?? EXACT_LIMIT;
  if (s.np === 2 && legal.length <= limit) {
    const mv = moveValues(s);
    const top = Math.max(...mv.map((x) => x.value));
    let pool = mv.filter((x) => x.value === top);
    const takes = pool.filter((x) => x.captures > 0);
    if (takes.length) pool = takes;
    return pickOf(pool, rng).line;
  }

  if (caps.length) return smartCapture(s);
  const safe = safeLines(s);
  if (safe.length) return pickOf(safe, rng);
  if (s.np === 2) {
    const a = analyzeQuiet(s);
    if (a) return openCheapest(s, a, rng);
  }
  return minSacrifice(s, rng);
}
