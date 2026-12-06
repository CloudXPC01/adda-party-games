import { describe, it, expect } from 'vitest';
import {
  init, assignRoles, mafiaCount, checkWin, targetsFor, startNight, nightAct, nightOrder, resolveNight,
  investigate, startDay, startVote, castVote, allVoted, resolveVote, groupDecide, alive, byId,
} from './engine.js';

const mk = (n) => Array.from({ length: n }, (_, i) => ({ id: `p${i}`, name: `P${i}` }));
const seq = (...vals) => { let i = 0; return () => vals[i++ % vals.length]; };
const count = (roles, r) => Object.values(roles).filter((x) => x === r).length;
const idOf = (s, role) => s.players.find((p) => p.role === role).id;

describe('role assignment', () => {
  it('1 mafia per 4 players, rounded', () => {
    expect([5, 6, 8, 9, 10, 12].map(mafiaCount)).toEqual([1, 2, 2, 2, 3, 3]);
  });
  it('gives each special role once, rest villagers', () => {
    const ids = mk(8).map((p) => p.id);
    const r = assignRoles(ids, { jester: false });
    expect(count(r, 'mafia')).toBe(2);
    expect(count(r, 'doctor')).toBe(1);
    expect(count(r, 'detective')).toBe(1);
    expect(count(r, 'jester')).toBe(0);
    expect(count(r, 'villager')).toBe(4);
  });
  it('optional jester', () => {
    const r = assignRoles(mk(5).map((p) => p.id), { jester: true });
    expect(count(r, 'jester')).toBe(1);
    expect(count(r, 'villager')).toBe(1);
    expect(Object.keys(r)).toHaveLength(5);
  });
  it('rejects fewer than 5 players', () => {
    expect(() => assignRoles(['a', 'b', 'c', 'd'])).toThrow();
  });
  it('is random but covers every player', () => {
    const a = assignRoles(mk(12).map((p) => p.id), {}, seq(0.1, 0.9, 0.4));
    expect(Object.keys(a)).toHaveLength(12);
    expect(count(a, 'mafia')).toBe(3);
  });
});

describe('win conditions', () => {
  const make = (roles) => ({ players: roles.map((r, i) => ({ id: `p${i}`, role: r, alive: true })) });
  it('town wins with no mafia', () => {
    const s = make(['villager', 'doctor', 'mafia']);
    s.players[2].alive = false;
    expect(checkWin(s)).toBe('town');
  });
  it('mafia win when they equal the rest', () => {
    expect(checkWin(make(['mafia', 'villager']))).toBe('mafia');
    expect(checkWin(make(['mafia', 'villager', 'doctor']))).toBeNull();
    expect(checkWin(make(['mafia', 'mafia', 'villager', 'doctor']))).toBe('mafia');
  });
});

describe('night', () => {
  const game = (n = 6, opts = {}) => startNight(init(mk(n), opts));

  it('mafia cannot target mafia, others can target anyone alive', () => {
    const s = game(8);
    const m = idOf(s, 'mafia');
    expect(targetsFor(s, m).every((p) => p.role !== 'mafia')).toBe(true);
    expect(targetsFor(s, idOf(s, 'doctor'))).toHaveLength(8);
    expect(targetsFor(s, idOf(s, 'detective'))).toHaveLength(7);
  });

  it('mafia kill resolves; victim dies', () => {
    let s = game(6);
    const victim = s.players.find((p) => p.role === 'villager').id;
    for (const p of s.players.filter((x) => x.role === 'mafia')) s = nightAct(s, p.id, victim);
    s = resolveNight(s);
    expect(byId(s, victim).alive).toBe(false);
    expect(s.dawn.killedId).toBe(victim);
    expect(s.phase).toBe('dawn');
  });

  it('doctor save cancels the kill', () => {
    let s = game(6);
    const victim = s.players.find((p) => p.role === 'villager').id;
    for (const p of s.players.filter((x) => x.role === 'mafia')) s = nightAct(s, p.id, victim);
    s = nightAct(s, idOf(s, 'doctor'), victim);
    s = resolveNight(s);
    expect(s.dawn.killedId).toBeNull();
    expect(s.dawn.saved).toBe(true);
    expect(alive(s)).toHaveLength(6);
  });

  it('mafia split votes: one of the picks dies', () => {
    let s = game(8);
    const [m1, m2] = s.players.filter((p) => p.role === 'mafia').map((p) => p.id);
    const [a, b] = s.players.filter((p) => p.role === 'villager').map((p) => p.id);
    s = nightAct(s, m1, a); s = nightAct(s, m2, b);
    s = resolveNight(s, () => 0.99);
    expect([a, b]).toContain(s.dawn.killedId);
  });

  it('actions are final and dead players cannot act', () => {
    let s = game(6);
    const v = s.players.find((p) => p.role === 'villager').id;
    s = nightAct(s, v, 'p0');
    expect(nightAct(s, v, 'p1')).toBe(s);
    const dead = { ...s, players: s.players.map((p) => (p.id === 'p2' ? { ...p, alive: false } : p)) };
    expect(nightAct(dead, 'p2', 'p0')).toBe(dead);
    expect(nightOrder(dead)).not.toContain('p2');
  });

  it('detective reads mafia as true, jester and others as false', () => {
    const s = game(6, { jester: true });
    expect(investigate(s, idOf(s, 'mafia'))).toBe(true);
    expect(investigate(s, idOf(s, 'jester'))).toBe(false);
    expect(investigate(s, idOf(s, 'doctor'))).toBe(false);
  });

  it('night kill can end the game for the mafia', () => {
    let s = game(5); // 1 mafia vs 4: set up 2 alive town + mafia
    s = { ...s, players: s.players.map((p, i) => (p.role === 'mafia' || i < 2 ? p : { ...p, alive: false })) };
    // ensure exactly: mafia + 2 town alive -> kill one -> 1 v 1
    const aliveTown = s.players.filter((p) => p.alive && p.role !== 'mafia');
    const target = aliveTown[0].id;
    s = nightAct(s, idOf(s, 'mafia'), target);
    const r = resolveNight(s);
    expect(r.winner).toBe('mafia');
    expect(r.phase).toBe('over');
  });
});

describe('day vote', () => {
  const toVote = (n = 6, opts = {}) => startVote(startDay({ ...resolveNight(startNight(init(mk(n), opts))) }));
  const fresh = (n = 6, opts = {}) => ({ ...startNight(init(mk(n), opts)), phase: 'vote', votes: {} });
  const everyone = (s, target) => s.players.filter((p) => p.alive).reduce((st, p) => (p.id === target ? castVote(st, p.id, null) : castVote(st, p.id, target)), s);

  it('moves through dawn -> day -> vote', () => {
    const s = toVote();
    expect(['vote', 'over']).toContain(s.phase);
  });

  it('majority is voted out and revealed', () => {
    let s = fresh(6);
    const target = s.players.find((p) => p.role === 'villager').id;
    s = everyone(s, target);
    expect(allVoted(s)).toBe(true);
    s = resolveVote(s);
    expect(byId(s, target).alive).toBe(false);
    expect(s.voteResult.out).toBe(target);
    expect(s.phase).toBe('voteResult');
  });

  it('tie or all-skip eliminates nobody', () => {
    let s = fresh(6);
    s = castVote(s, 'p0', 'p1'); s = castVote(s, 'p1', 'p0');
    for (const id of ['p2', 'p3', 'p4', 'p5']) s = castVote(s, id, null);
    s = resolveVote(s);
    expect(s.voteResult.out).toBeNull();
    expect(alive(s)).toHaveLength(6);
  });

  it('voting out the jester wins for the jester', () => {
    let s = fresh(6, { jester: true });
    s = resolveVote(everyone(s, idOf(s, 'jester')));
    expect(s.winner).toBe('jester');
    expect(s.phase).toBe('over');
  });

  it('voting out the last mafia wins for town', () => {
    let s = fresh(5);
    s = resolveVote(everyone(s, idOf(s, 'mafia')));
    expect(s.winner).toBe('town');
  });

  it('voting out town can hand the mafia the win', () => {
    let s = fresh(5);
    // leave mafia + 2 town alive; voting out a town member makes it 1 v 1
    s = { ...s, players: s.players.map((p, i) => (p.role === 'mafia' || i < 2 ? p : { ...p, alive: false })) };
    const t = s.players.find((p) => p.alive && p.role !== 'mafia').id;
    s = resolveVote(everyone(s, t));
    expect(s.winner).toBe('mafia');
  });

  it('group decide picks directly; invalid votes are ignored', () => {
    let s = fresh(6);
    expect(castVote(s, 'p0', 'p0')).toBe(s);
    expect(castVote(s, 'p0', 'nope')).toBe(s);
    s = resolveVote(groupDecide(s, 'p3'));
    expect(s.voteResult.out).toBe('p3');
  });
});
