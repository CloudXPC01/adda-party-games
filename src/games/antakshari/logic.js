// Antakshari: pure helpers (teams, rotation, letters, tick speed, scoring). No DOM.

export const LETTERS = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ'.split('');
export const HARD = ['Q', 'X', 'Z'];
export const isHard = (l) => HARD.includes(l);

export function shuffled(arr, rng = Math.random) {
  const a = arr.slice();
  for (let i = a.length - 1; i > 0; i--) {
    const j = Math.floor(rng() * (i + 1));
    [a[i], a[j]] = [a[j], a[i]];
  }
  return a;
}

/** Two teams, as even as possible (2 players = one each). */
export function makeTeams(players, rng = Math.random) {
  const s = shuffled(players, rng);
  const a = []; const b = [];
  s.forEach((p, i) => (i % 2 ? b : a).push(p));
  return [a, b];
}

/** Turn n: teams alternate, the singer rotates inside the team. */
export function turnInfo(teams, n) {
  const team = n % 2;
  const list = teams[team];
  return { team, singer: list[Math.floor(n / 2) % list.length] };
}

/** Random letter; avoids `avoid` and, when skipHard, the hard letters. */
export function randomLetter({ skipHard = false, avoid = null, rng = Math.random } = {}) {
  let pool = LETTERS.filter((l) => l !== avoid && !(skipHard && isHard(l)));
  if (!pool.length) pool = LETTERS;
  return pool[Math.floor(rng() * pool.length)];
}

/** A tapped letter -> the letter to play. Hard letters get bumped to a random easy one when skipHard. */
export function resolveLetter(letter, skipHard, rng = Math.random) {
  const l = String(letter || '').toUpperCase();
  if (skipHard && isHard(l)) return { letter: randomLetter({ skipHard: true, avoid: l, rng }), bumped: true };
  return { letter: l, bumped: false };
}

/** Milliseconds between ticks: 1000 at the start, speeding up to 260 at zero. */
export function tickInterval(remainMs, totalMs) {
  const f = Math.max(0, Math.min(1, remainMs / totalMs));
  return Math.round(260 + 740 * f * f);
}

/** Has the game reached its turn limit? perTeam null = play until someone taps finish. */
export function isOver(turnsDone, perTeam) {
  if (!perTeam) return false;
  return turnsDone >= perTeam * 2;
}

/** Winner team index or -1 for a draw. */
export function winner(scores) {
  if (scores[0] === scores[1]) return -1;
  return scores[0] > scores[1] ? 0 : 1;
}

/** Best singer: most songs sung, ties go to the earlier name in the list. Returns {id, songs} or null. */
export function topSinger(songs) {
  const rows = Object.entries(songs).filter(([, n]) => n > 0).sort((a, b) => b[1] - a[1]);
  return rows.length ? { id: rows[0][0], songs: rows[0][1] } : null;
}
