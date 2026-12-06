// Don't Say It: pure helpers (teams, turn order, scoring, cards). No DOM.

export function shuffled(arr, rng = Math.random) {
  const a = arr.slice();
  for (let i = a.length - 1; i > 0; i--) {
    const j = Math.floor(rng() * (i + 1));
    [a[i], a[j]] = [a[j], a[i]];
  }
  return a;
}

/** Two teams, as even as possible. Team A gets the extra player when odd. */
export function makeTeams(players, rng = Math.random) {
  const s = shuffled(players, rng);
  const a = []; const b = [];
  s.forEach((p, i) => (i % 2 ? b : a).push(p));
  return [a, b];
}

/** Turn n (0-based): teams alternate, describer rotates inside each team. */
export function turnInfo(teams, n) {
  const team = n % 2;
  const list = teams[team];
  const idx = Math.floor(n / 2) % list.length;
  return { team, describer: list[idx] };
}

/** A round = both teams describe once. */
export const totalTurns = (rounds) => rounds * 2;
export const roundOf = (n) => Math.floor(n / 2) + 1;

/** Points for one turn: +1 per got, -1 per buzz, skips are free. */
export function turnScore(results) {
  return results.reduce((s, r) => s + (r.res === 'got' ? 1 : r.res === 'buzz' ? -1 : 0), 0);
}

/** Skips left this turn. limit 99 = unlimited. */
export const skipsLeft = (limit, used) => Math.max(0, limit - used);

/** MVP describer: highest total, ties broken by more "got", then fewer buzzes. Returns {id, pts, got} or null. */
export function mvp(stats) {
  const rows = Object.entries(stats).map(([id, s]) => ({ id, ...s }));
  if (!rows.length) return null;
  rows.sort((x, y) => y.pts - x.pts || y.got - x.got || x.buzz - y.buzz);
  return rows[0].pts > 0 ? rows[0] : null;
}

/** Winner team index, or -1 for a draw. */
export function winner(scores) {
  if (scores[0] === scores[1]) return -1;
  return scores[0] > scores[1] ? 0 : 1;
}

/**
 * Parse a custom card: "word: banned1, banned2" or just "word".
 * Returns { word, banned: [] } or null when empty.
 */
export function parseCustom(text) {
  const t = String(text || '').trim();
  if (!t) return null;
  const i = t.indexOf(':');
  if (i < 0) return { word: t, banned: [] };
  const word = t.slice(0, i).trim();
  if (!word) return null;
  const banned = t.slice(i + 1).split(/[,;]/).map((s) => s.trim()).filter(Boolean).slice(0, 6);
  return { word, banned };
}

/** Parse a packed data line "Word|b1,b2,b3,b4". */
export function parsePacked(line) {
  const [word, rest = ''] = line.split('|');
  return { word: word.trim(), banned: rest.split(',').map((s) => s.trim()).filter(Boolean) };
}

export const cardKey = (c) => c.word.toLowerCase();

/**
 * Draw a card that was not used tonight. When the pool is exhausted, the used list for this pool resets.
 * Returns { card, used } where used is the new used-key array.
 */
export function drawCard(pool, used, rng = Math.random) {
  const usedSet = new Set(used);
  let fresh = pool.filter((c) => !usedSet.has(cardKey(c)));
  let base = used;
  if (!fresh.length) {
    const poolKeys = new Set(pool.map(cardKey));
    base = used.filter((k) => !poolKeys.has(k));
    fresh = pool;
  }
  const card = fresh[Math.floor(rng() * fresh.length)];
  return { card, used: [...base, cardKey(card)] };
}
