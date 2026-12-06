// Mafia Narrator: pure rules. No DOM. The phone is the narrator; this holds the truth.

export const ROLES = {
  mafia: { name: 'Mafia', short: 'Mafia', blurb: 'Each night, pick someone to eliminate. Stay hidden by day.' },
  doctor: { name: 'Doctor', short: 'Doctor', blurb: 'Each night, pick one person to protect. If the Mafia pick them, they live.' },
  detective: { name: 'Detective', short: 'Detective', blurb: 'Each night, check one person: are they Mafia or not?' },
  jester: { name: 'Jester', short: 'Jester', blurb: 'You win alone if the group votes you out. Act suspicious, but not too much.' },
  villager: { name: 'Villager', short: 'Villager', blurb: 'No powers. Talk, watch, and vote out the Mafia.' },
};

export function mafiaCount(n) { return Math.max(1, Math.round(n / 4)); }

function shuffled(arr, rng) {
  const a = arr.slice();
  for (let i = a.length - 1; i > 0; i--) {
    const j = Math.floor(rng() * (i + 1));
    [a[i], a[j]] = [a[j], a[i]];
  }
  return a;
}

/** Returns { [playerId]: role } */
export function assignRoles(ids, { jester = false } = {}, rng = Math.random) {
  const n = ids.length;
  if (n < 5) throw new Error('Mafia needs at least 5 players');
  const roles = [];
  for (let i = 0; i < mafiaCount(n); i++) roles.push('mafia');
  roles.push('doctor', 'detective');
  if (jester) roles.push('jester');
  while (roles.length < n) roles.push('villager');
  const mixed = shuffled(roles, rng);
  const out = {};
  ids.forEach((id, i) => { out[id] = mixed[i]; });
  return out;
}

export function init(players, options = {}, rng = Math.random) {
  const roles = assignRoles(players.map((p) => p.id), { jester: !!options.jester }, rng);
  return {
    phase: 'roles', // roles | night | dawn | day | vote | voteResult | over
    night: 0,
    options: { jester: !!options.jester, discuss: Number(options.discuss) || 3 },
    players: players.map((p) => ({ id: p.id, name: p.name, role: roles[p.id], alive: true })),
    acts: {},       // night actions: { [playerId]: targetId }
    dawn: null,     // { killedId, saved }
    votes: {},      // day votes: { [voterId]: targetId | null }
    voteResult: null, // { out: id|null, tally, tie }
    winner: null,   // 'town' | 'mafia' | 'jester'
    log: [],
  };
}

export const alive = (s) => s.players.filter((p) => p.alive);
export const byId = (s, id) => s.players.find((p) => p.id === id);

/** Mafia win when they equal or outnumber everyone else alive. Town wins when no Mafia remain. */
export function checkWin(s) {
  const a = alive(s);
  const m = a.filter((p) => p.role === 'mafia').length;
  const rest = a.length - m;
  if (m === 0) return 'town';
  if (m >= rest) return 'mafia';
  return null;
}

/** Who can this player target tonight? */
export function targetsFor(s, playerId) {
  const p = byId(s, playerId);
  if (!p?.alive) return [];
  const a = alive(s);
  if (p.role === 'mafia') return a.filter((x) => x.role !== 'mafia');
  if (p.role === 'doctor') return a;
  return a.filter((x) => x.id !== playerId);
}

export function startNight(s) {
  return { ...s, phase: 'night', night: s.night + 1, acts: {}, dawn: null, votes: {}, voteResult: null };
}

/** Everyone alive takes the phone each night; villagers and the jester just tap a dummy target. */
export function nightOrder(s) { return alive(s).map((p) => p.id); }

export function nightAct(s, playerId, targetId) {
  if (s.phase !== 'night') return s;
  const p = byId(s, playerId);
  if (!p?.alive || s.acts[playerId] !== undefined) return s;
  if (targetId !== null && !byId(s, targetId)?.alive) return s;
  return { ...s, acts: { ...s.acts, [playerId]: targetId } };
}

/** What the detective sees for a target (the jester reads as not Mafia). */
export const investigate = (s, targetId) => byId(s, targetId)?.role === 'mafia';

/** Mafia choose by majority; a tie is broken by rng. */
export function mafiaVictim(s, rng = Math.random) {
  const counts = {};
  for (const p of alive(s)) {
    if (p.role !== 'mafia') continue;
    const t = s.acts[p.id];
    if (t) counts[t] = (counts[t] || 0) + 1;
  }
  const best = Math.max(0, ...Object.values(counts));
  if (!best) return null;
  const top = Object.keys(counts).filter((k) => counts[k] === best);
  return top[Math.floor(rng() * top.length)];
}

export function doctorSave(s) {
  const d = alive(s).find((p) => p.role === 'doctor');
  return d ? s.acts[d.id] ?? null : null;
}

/** Resolve the night: kill unless saved. Checks the win condition. */
export function resolveNight(s, rng = Math.random) {
  const victim = mafiaVictim(s, rng);
  const saved = victim && doctorSave(s) === victim;
  const killedId = victim && !saved ? victim : null;
  const players = s.players.map((p) => (p.id === killedId ? { ...p, alive: false } : p));
  const next = { ...s, players, dawn: { killedId, saved: !!saved, attempted: !!victim } };
  const winner = checkWin(next);
  return { ...next, phase: winner ? 'over' : 'dawn', winner, log: [...s.log, { night: s.night, killedId, saved: !!saved }] };
}

export function startDay(s) { return s.phase === 'dawn' ? { ...s, phase: 'day' } : s; }
export function startVote(s) { return s.phase === 'day' ? { ...s, phase: 'vote', votes: {} } : s; }

/** voteId: a player id, or null to skip. */
export function castVote(s, voterId, targetId) {
  if (s.phase !== 'vote') return s;
  if (!byId(s, voterId)?.alive || voterId in s.votes) return s;
  if (targetId !== null && (!byId(s, targetId)?.alive || targetId === voterId)) return s;
  return { ...s, votes: { ...s.votes, [voterId]: targetId } };
}

export const allVoted = (s) => alive(s).every((p) => p.id in s.votes);

export function tally(votes) {
  const t = {};
  for (const v of Object.values(votes)) if (v) t[v] = (t[v] || 0) + 1;
  return t;
}

/** Group decision (one tap) replaces the secret ballots. */
export function groupDecide(s, targetId) {
  if (s.phase !== 'vote') return s;
  if (targetId !== null && !byId(s, targetId)?.alive) return s;
  const votes = {};
  if (targetId) votes[alive(s).find((p) => p.id !== targetId).id] = targetId;
  return { ...s, votes };
}

/** Tally the day vote. Highest count is voted out; ties or all-skip: nobody goes. */
export function resolveVote(s) {
  if (s.phase !== 'vote') return s;
  const t = tally(s.votes);
  const entries = Object.entries(t);
  const best = Math.max(0, ...entries.map(([, c]) => c));
  const top = entries.filter(([, c]) => c === best).map(([id]) => id);
  const out = best > 0 && top.length === 1 ? top[0] : null;
  const players = s.players.map((p) => (p.id === out ? { ...p, alive: false } : p));
  const next = { ...s, players, voteResult: { out, tally: t, tie: best > 0 && top.length > 1 } };
  let winner = null;
  if (out && byId(s, out).role === 'jester') winner = 'jester';
  else winner = checkWin(next);
  return { ...next, phase: winner ? 'over' : 'voteResult', winner, log: [...s.log, { day: s.night, out }] };
}

export function winnerText(w) {
  return { town: 'The town wins', mafia: 'The Mafia wins', jester: 'The Jester wins' }[w] || '';
}

export default { init };
