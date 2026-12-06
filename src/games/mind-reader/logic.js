// Mind Reader: pure helpers (scoring, teams, turn order). No DOM.

/** Half-widths on the 0..100 line. */
export const ZONES = { bullseye: 4.5, near: 10, edge: 16 };
export const MIN_TARGET = ZONES.edge + 1;
export const MAX_TARGET = 100 - ZONES.edge - 1;

export function randomTarget(rng = Math.random) {
  return MIN_TARGET + rng() * (MAX_TARGET - MIN_TARGET);
}

/** Points for a guess: 4 bullseye, 3 near, 2 edge, 0 miss. */
export function score(target, guess) {
  const d = Math.abs(target - guess);
  if (d <= ZONES.bullseye) return 4;
  if (d <= ZONES.near) return 3;
  if (d <= ZONES.edge) return 2;
  return 0;
}

export const zoneName = (pts) => ({ 4: 'Bullseye', 3: 'Close', 2: 'Edge', 0: 'Miss' }[pts]);

function shuffled(arr, rng) {
  const a = arr.slice();
  for (let i = a.length - 1; i > 0; i--) {
    const j = Math.floor(rng() * (i + 1));
    [a[i], a[j]] = [a[j], a[i]];
  }
  return a;
}

/** 4+ players: two teams, split as evenly as possible. 2-3 players: free for all (null). */
export function makeTeams(players, rng = Math.random) {
  if (players.length < 4) return null;
  const s = shuffled(players, rng);
  const a = []; const b = [];
  s.forEach((p, i) => (i % 2 ? b : a).push(p));
  return [a, b];
}

/**
 * Build the sequence of turns. Teams alternate; inside a team the clue-giver rotates.
 * FFA: the clue-giver rotates through everyone, all the others guess in turn.
 * Returns a function turn(n) -> { giver, guessers: [player], team: 0|1|null }.
 */
export function turnPlanner(players, teams) {
  if (!teams) {
    return (n) => {
      const giver = players[n % players.length];
      return { giver, guessers: players.filter((p) => p.id !== giver.id), team: null };
    };
  }
  return (n) => {
    const team = n % 2;
    const idx = Math.floor(n / 2) % teams[team].length;
    return { giver: teams[team][idx], guessers: teams[team].filter((_, i) => i !== idx), team };
  };
}

/** Winner check after a round. Returns the index/id of the unique leader at or above target, else null. */
export function leader(scores, goal) {
  const entries = Object.entries(scores);
  const top = Math.max(...entries.map(([, v]) => v));
  if (top < goal) return null;
  const leaders = entries.filter(([, v]) => v === top);
  return leaders.length === 1 ? leaders[0][0] : null;
}
