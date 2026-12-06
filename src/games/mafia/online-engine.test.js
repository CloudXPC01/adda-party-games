import { describe, it, expect } from 'vitest';
import { makeOnlineEngine, NIGHT_MS, VOTE_MS, DAWN_MS, RESULT_MS } from './online-engine.js';

const eng = makeOnlineEngine({ rng: () => 0.3 });
const mk = (n) => Array.from({ length: n }, (_, i) => ({ id: `p${i}`, name: `P${i}`, color: '#abc' }));
const T0 = 1000;

const start = (n = 6, opts = {}) => eng.init(mk(n), { hostId: 'p0', ...opts });
const act = (s, from, type, payload = null, at = T0) => eng.reduce(s, { from, type, payload, at });
const ids = (s, role) => s.players.filter((p) => p.role === role).map((p) => p.id);
const one = (s, role) => ids(s, role)[0];
const toNight = (s) => act(s, 'p0', 'next', null, T0);
/** Mafia all pick the same target, doctor/detective act with the given targets. */
function playNight(s, { victim, save, check, at = T0 + 100 }) {
  for (const m of ids(s, 'mafia')) s = act(s, m, 'pick', { target: victim }, at);
  const d = ids(s, 'doctor').find((id) => s.players.find((p) => p.id === id).alive);
  const t = ids(s, 'detective').find((id) => s.players.find((p) => p.id === id).alive);
  if (d && s.phase === 'night') s = act(s, d, 'pick', { target: save }, at);
  if (t && s.phase === 'night') s = act(s, t, 'pick', { target: check }, at);
  return s;
}

describe('init and roles phase', () => {
  it('deals the same roles as the one-phone game', () => {
    const s = start(8);
    expect(s.phase).toBe('roles');
    expect(ids(s, 'mafia')).toHaveLength(2);
    expect(ids(s, 'doctor')).toHaveLength(1);
    expect(ids(s, 'detective')).toHaveLength(1);
    expect(ids(s, 'villager')).toHaveLength(4);
    expect(start(5, { jester: true }).players.filter((p) => p.role === 'jester')).toHaveLength(1);
    expect(s.players.every((p) => p.color === '#abc')).toBe(true);
  });
  it('needs 5 players', () => { expect(() => start(4)).toThrow(); });
  it('everyone ready starts night 1 with a 60 s timer', () => {
    let s = start();
    for (const p of s.players.slice(0, 5)) s = act(s, p.id, 'ready');
    expect(s.phase).toBe('roles');
    s = act(s, 'p5', 'ready', null, 2000);
    expect(s.phase).toBe('night');
    expect(s.night).toBe(1);
    expect(s.endsAt).toBe(2000 + NIGHT_MS);
  });
  it('rejects ready from strangers, repeats, and wrong phase', () => {
    const s = start();
    expect(act(s, 'ghost', 'ready')).toBe(s);
    const r = act(s, 'p1', 'ready');
    expect(act(r, 'p1', 'ready')).toBe(r);
    expect(act(toNight(s), 'p1', 'ready').phase).toBe('night');
  });
  it('only the host can force continue', () => {
    const s = start();
    expect(act(s, 'p1', 'next')).toBe(s);
    expect(act(s, 'p0', 'next').phase).toBe('night');
  });
  it('ignores actions without a numeric time and unknown actions', () => {
    const s = start();
    expect(eng.reduce(s, { from: 'p0', type: 'next', payload: null })).toBe(s);
    expect(act(s, 'p0', 'wat')).toBe(s);
  });
});

describe('night', () => {
  const s0 = () => toNight(start(7));
  it('only living power roles can pick, and only legal targets', () => {
    const s = s0();
    const vil = one(s, 'villager');
    const maf = one(s, 'mafia');
    const mate = ids(s, 'mafia')[1];
    const vic = one(s, 'villager');
    expect(act(s, vil, 'pick', { target: maf })).toBe(s);
    expect(act(s, maf, 'pick', { target: mate })).toBe(s); // Mafia cannot target Mafia
    expect(act(s, maf, 'pick', { target: 'ghost' })).toBe(s);
    expect(act(s, maf, 'pick', {})).toBe(s);
    expect(act(s, maf, 'pick', { target: vic }).acts[maf]).toBe(vic);
    expect(act(s, ids(s, 'detective')[0], 'pick', { target: ids(s, 'detective')[0] })).toBe(s); // not yourself
  });
  it('doctor may protect themselves, detective and doctor lock once', () => {
    let s = s0();
    const doc = one(s, 'doctor');
    s = act(s, doc, 'pick', { target: doc });
    expect(s.acts[doc]).toBe(doc);
    expect(act(s, doc, 'pick', { target: one(s, 'villager') })).toBe(s);
    const det = one(s, 'detective');
    const maf = one(s, 'mafia');
    s = act(s, det, 'pick', { target: maf });
    expect(s.checks).toEqual([{ night: 1, id: maf, mafia: true }]);
    expect(act(s, det, 'pick', { target: one(s, 'villager') })).toBe(s);
  });
  it('Mafia may change their pick; night waits until they agree', () => {
    let s = s0();
    const [m1, m2] = ids(s, 'mafia');
    const [v1, v2] = ids(s, 'villager');
    s = act(s, m1, 'pick', { target: v1 });
    s = act(s, m1, 'pick', { target: v2 });
    expect(s.acts[m1]).toBe(v2);
    s = act(s, one(s, 'doctor'), 'pick', { target: v1 });
    s = act(s, one(s, 'detective'), 'pick', { target: v1 });
    s = act(s, m2, 'pick', { target: v1 });
    expect(s.phase).toBe('night'); // disagree
    s = act(s, m2, 'pick', { target: v2 });
    expect(s.phase).toBe('dawn');
    expect(s.dawn.killedId).toBe(v2);
  });
  it('ends early once every living power role has acted, doctor save works', () => {
    let s = s0();
    const v = one(s, 'villager');
    s = playNight(s, { victim: v, save: v, check: ids(s, 'mafia')[0] });
    expect(s.phase).toBe('dawn');
    expect(s.dawn).toEqual({ killedId: null, saved: true, attempted: true });
    expect(s.players.every((p) => p.alive)).toBe(true);
    expect(s.nextAt).toBeGreaterThan(0);
  });
  it('kills the victim when not saved', () => {
    let s = s0();
    const [v1, v2] = ids(s, 'villager');
    s = playNight(s, { victim: v1, save: v2, check: v2 });
    expect(s.dawn.killedId).toBe(v1);
    expect(s.players.find((p) => p.id === v1).alive).toBe(false);
  });
  it('timer end resolves with majority, tie uses rng, nobody picked = quiet night', () => {
    let s = s0();
    const [m1, m2] = ids(s, 'mafia');
    const [v1, v2] = ids(s, 'villager');
    expect(eng.tick(s, T0 + NIGHT_MS - 1)).toBe(s);
    const quiet = eng.tick(s, T0 + NIGHT_MS);
    expect(quiet.phase).toBe('dawn');
    expect(quiet.dawn.killedId).toBeNull();
    expect(quiet.dawn.attempted).toBe(false);
    s = act(s, m1, 'pick', { target: v1 });
    const solo = eng.tick(s, T0 + NIGHT_MS);
    expect(solo.dawn.killedId).toBe(v1); // one pick is a majority
    s = act(s, m2, 'pick', { target: v2 });
    const tie = eng.tick(s, T0 + NIGHT_MS);
    expect([v1, v2]).toContain(tie.dawn.killedId);
  });
  it('late picks after the timer are rejected', () => {
    const s = s0();
    expect(act(s, one(s, 'doctor'), 'pick', { target: one(s, 'villager') }, s.endsAt + 1)).toBe(s);
  });
  it('host can force the night to end', () => {
    const s = s0();
    expect(act(s, 'p1', 'next')).toBe(s);
    expect(act(s, 'p0', 'next').phase).toBe('dawn');
  });
});

describe('private and public views', () => {
  it('hides roles and picks from the public view until the end', () => {
    let s = toNight(start(7));
    s = act(s, one(s, 'mafia'), 'pick', { target: one(s, 'villager') });
    const json = JSON.stringify(eng.publicView(s));
    expect(json).not.toContain('"role"');
    expect(json).not.toContain('mafia');
    expect(json).not.toContain('detective');
    expect(json).not.toContain('acts');
    expect(eng.publicView(s).players[0]).toEqual({ id: 'p0', name: 'P0', color: '#abc', alive: true });
  });
  it('private view shows own role, Mafia see partners and their picks', () => {
    let s = toNight(start(8));
    const [m1, m2] = ids(s, 'mafia');
    const v = one(s, 'villager');
    s = act(s, m1, 'pick', { target: v });
    const pv1 = eng.privateView(s, m1);
    expect(pv1.role).toBe('mafia');
    expect(pv1.mates.map((m) => m.id)).toEqual([m2]);
    expect(pv1.pick).toBe(v);
    const pv2 = eng.privateView(s, m2);
    expect(pv2.teamPicks).toEqual({ [m1]: v });
    expect(pv2.pick).toBeNull();
    expect(pv2.targets).not.toContain(m1);
    const vv = eng.privateView(s, v);
    expect(vv.role).toBe('villager');
    expect(vv.mates).toEqual([]);
    expect(vv.targets).toBeUndefined();
    expect(JSON.stringify(vv)).not.toContain(m1);
    expect(eng.privateView(s, 'stranger')).toBeNull();
  });
  it('detective gets the answer privately and keeps the history', () => {
    let s = toNight(start(7));
    const det = one(s, 'detective');
    const maf = one(s, 'mafia');
    const jes = one(s, 'villager');
    s = act(s, det, 'pick', { target: jes });
    expect(eng.privateView(s, det).checks).toEqual([{ night: 1, id: jes, mafia: false }]);
    expect(eng.privateView(s, maf).checks).toEqual([]);
    expect(JSON.stringify(eng.publicView(s))).not.toContain('checks');
  });
  it('only the doctor/mafia/detective get a target list', () => {
    const s = toNight(start(7));
    expect(eng.privateView(s, one(s, 'doctor')).targets).toHaveLength(7);
    expect(eng.privateView(s, one(s, 'detective')).targets).toHaveLength(6);
    expect(eng.privateView(s, one(s, 'mafia')).targets).toHaveLength(5);
  });
  it('JSON-safe: no undefined anywhere', () => {
    let s = toNight(start(7));
    s = act(s, one(s, 'doctor'), 'pick', { target: one(s, 'mafia') });
    for (const v of [eng.publicView(s), ...s.players.map((p) => eng.privateView(s, p.id))]) {
      expect(JSON.parse(JSON.stringify(v))).toEqual(v);
    }
  });
});

describe('day and vote', () => {
  /** A game at the start of day 1 with villager v1 dead. */
  function day1() {
    let s = toNight(start(7));
    const [v1, v2] = ids(s, 'villager');
    s = playNight(s, { victim: v1, save: v2, check: v2 });
    s = act(s, 'p0', 'next', null, 5000);
    return { s, v1, v2 };
  }
  it('dawn goes to day by timer or host', () => {
    let s = toNight(start(7));
    s = playNight(s, { victim: one(s, 'villager'), save: one(s, 'villager'), check: one(s, 'mafia') });
    const at = s.nextAt;
    expect(eng.tick(s, at - 1)).toBe(s);
    const d = eng.tick(s, at);
    expect(d.phase).toBe('day');
    expect(d.endsAt).toBe(at + 3 * 60000);
    expect(act(s, 'p0', 'next').phase).toBe('day');
  });
  it('day ends by timer or host move to vote', () => {
    const { s } = day1();
    expect(s.phase).toBe('day');
    expect(act(s, 'p1', 'next')).toBe(s);
    expect(eng.tick(s, s.endsAt).phase).toBe('vote');
    const v = act(s, 'p0', 'next', null, 6000);
    expect(v.phase).toBe('vote');
    expect(v.endsAt).toBe(6000 + VOTE_MS);
  });
  it('votes are secret in the public view, only who has voted shows', () => {
    let { s } = day1();
    s = act(s, 'p0', 'next', null, 6000);
    const voter = s.players.find((p) => p.alive).id;
    const tgt = s.players.filter((p) => p.alive && p.id !== voter)[0].id;
    s = act(s, voter, 'vote', { target: tgt }, 6100);
    const pub = eng.publicView(s);
    expect(pub.voted).toEqual([voter]);
    expect(JSON.stringify(pub)).not.toContain(tgt + '"]'); // no target mapping
    expect(JSON.stringify(pub)).not.toContain('votes');
    expect(eng.privateView(s, voter)).toMatchObject({ voted: true, vote: tgt });
  });
  it('rejects dead voters, self votes, double votes, dead targets, wrong phase, late votes', () => {
    let { s, v1 } = day1();
    expect(act(s, 'p1', 'vote', { target: 'p2' })).toBe(s); // still day
    s = act(s, 'p0', 'next', null, 6000);
    const a = s.players.filter((p) => p.alive).map((p) => p.id);
    expect(act(s, v1, 'vote', { target: a[0] }, 6100)).toBe(s);
    expect(act(s, a[0], 'vote', { target: a[0] }, 6100)).toBe(s);
    expect(act(s, a[0], 'vote', { target: v1 }, 6100)).toBe(s);
    expect(act(s, a[0], 'vote', { target: a[1] }, s.endsAt + 1)).toBe(s);
    const once = act(s, a[0], 'vote', { target: a[1] }, 6100);
    expect(act(once, a[0], 'vote', { target: a[2] }, 6200)).toBe(once);
  });
  it('majority votes someone out; role stays hidden; goes to result then next night', () => {
    let { s } = day1();
    s = act(s, 'p0', 'next', null, 6000);
    const a = s.players.filter((p) => p.alive).map((p) => p.id);
    const out = a.find((id) => s.players.find((p) => p.id === id).role === 'villager');
    const others = a.filter((id) => id !== out);
    for (const id of others) s = act(s, id, 'vote', { target: out }, 6100);
    expect(s.phase).toBe('vote');
    s = act(s, out, 'vote', { target: null }, 6200);
    expect(s.phase).toBe('result');
    const pub = eng.publicView(s);
    expect(pub.result.out).toBe(out);
    expect(JSON.stringify(pub)).not.toContain('"role"');
    expect(s.players.find((p) => p.id === out).alive).toBe(false);
    expect(eng.tick(s, s.nextAt - 1)).toBe(s);
    const n = eng.tick(s, s.nextAt);
    expect(n.phase).toBe('night');
    expect(n.night).toBe(2);
    expect(n.acts).toEqual({});
    expect(n.endsAt).toBe(s.nextAt + NIGHT_MS);
    expect(act(s, 'p0', 'next', null, 7000).phase).toBe('night');
  });
  it('a tie or all skips voted out nobody', () => {
    let { s } = day1();
    s = act(s, 'p0', 'next', null, 6000);
    const a = s.players.filter((p) => p.alive).map((p) => p.id);
    // a0<->a1 vote each other, rest skip: 1 vs 1 tie
    s = act(s, a[0], 'vote', { target: a[1] }, 6100);
    s = act(s, a[1], 'vote', { target: a[0] }, 6100);
    for (const id of a.slice(2)) s = act(s, id, 'vote', { target: null }, 6100);
    expect(s.phase).toBe('result');
    expect(s.voteResult.out).toBeNull();
    expect(s.voteResult.tie).toBe(true);
    expect(s.players.filter((p) => p.alive)).toHaveLength(a.length);
  });
  it('vote timer end counts what is in; host can close the vote', () => {
    let { s } = day1();
    s = act(s, 'p0', 'next', null, 6000);
    const a = s.players.filter((p) => p.alive).map((p) => p.id);
    s = act(s, a[0], 'vote', { target: a[1] }, 6100);
    const t = eng.tick(s, s.endsAt);
    expect(t.phase).toBe('result');
    expect(t.voteResult.out).toBe(a[1]);
    expect(act(s, 'p0', 'next', null, 6200).phase).toBe('result');
  });
});

describe('full games', () => {
  it('town wins by voting out the last Mafia (5 players, one Mafia)', () => {
    let s = toNight(start(5));
    const maf = one(s, 'mafia');
    const det = one(s, 'detective');
    const doc = one(s, 'doctor');
    const [v1] = ids(s, 'villager');
    // night 1: Mafia target a villager, doctor saves them, detective finds the Mafia
    s = playNight(s, { victim: v1, save: v1, check: maf });
    expect(s.phase).toBe('dawn');
    expect(eng.privateView(s, det).checks[0].mafia).toBe(true);
    s = act(s, 'p0', 'next', null, 3000); // day
    s = act(s, 'p0', 'next', null, 3100); // vote
    for (const p of s.players) s = act(s, p.id, 'vote', { target: p.id === maf ? v1 : maf }, 3200);
    expect(s.phase).toBe('over');
    expect(s.winner).toBe('town');
    const pub = eng.publicView(s);
    expect(pub.roles[maf]).toBe('mafia');
    expect(pub.roles[doc]).toBe('doctor');
    expect(pub.winners).toHaveLength(4);
    expect(pub.winners).not.toContain(maf);
    expect(pub.last).toMatchObject({ kind: 'vote', out: maf });
    // nothing more happens
    expect(eng.tick(s, 999999)).toBe(s);
    expect(act(s, 'p0', 'next', null, 4000)).toBe(s);
  });
  it('Mafia win when they equal the rest, over by night', () => {
    let s = toNight(start(5)); // 1 mafia, 4 others
    const maf = one(s, 'mafia');
    const vs = ids(s, 'villager');
    s = playNight(s, { victim: vs[0], save: maf, check: vs[1] }); // 3 left vs 1
    expect(s.phase).toBe('dawn');
    s = act(s, 'p0', 'next', null, 3000);
    s = act(s, 'p0', 'next', null, 3100);
    // everyone skips: nobody out
    for (const p of s.players.filter((q) => q.alive)) s = act(s, p.id, 'vote', { target: null }, 3200);
    expect(s.phase).toBe('result');
    s = eng.tick(s, s.nextAt);
    expect(s.night).toBe(2);
    const alive = s.players.filter((p) => p.alive);
    expect(alive).toHaveLength(4);
    const victim = alive.find((p) => p.role !== 'mafia' && p.role !== 'doctor').id;
    const docAlive = alive.find((p) => p.role === 'doctor');
    s = playNight(s, { victim, save: docAlive ? docAlive.id : maf, check: maf, at: s.endsAt - 5000 });
    // 2 vs 1 left? 4 alive -1 = 3: 1 mafia vs 2 -> game continues
    expect(s.phase).toBe('dawn');
    s = act(s, 'p0', 'next', null, 9000);
    s = act(s, 'p0', 'next', null, 9100);
    for (const p of s.players.filter((q) => q.alive)) s = act(s, p.id, 'vote', { target: null }, 9200);
    s = eng.tick(s, s.nextAt);
    expect(s.night).toBe(3);
    const left = s.players.filter((p) => p.alive);
    const victim2 = left.find((p) => p.role !== 'mafia' && p.role !== 'doctor')?.id || left.find((p) => p.role !== 'mafia').id;
    s = playNight(s, { victim: victim2, save: maf, check: maf, at: s.endsAt - 5000 });
    // after this night: 1 mafia vs 1 other -> Mafia win
    expect(s.phase).toBe('over');
    expect(s.winner).toBe('mafia');
    const pub = eng.publicView(s);
    expect(pub.last.kind).toBe('night');
    expect(pub.winners).toEqual([maf]);
  });
  it('Jester wins alone when voted out', () => {
    let s = toNight(start(6, { jester: true }));
    const jes = one(s, 'jester');
    const maf = one(s, 'mafia');
    const v = one(s, 'villager');
    s = playNight(s, { victim: v, save: v, check: maf });
    s = act(s, 'p0', 'next', null, 3000);
    s = act(s, 'p0', 'next', null, 3100);
    for (const p of s.players) s = act(s, p.id, 'vote', { target: p.id === jes ? maf : jes }, 3200);
    expect(s.phase).toBe('over');
    expect(s.winner).toBe('jester');
    expect(eng.publicView(s).winners).toEqual([jes]);
  });
  it('dead players cannot act but still get a view', () => {
    let s = toNight(start(7));
    const [v1, v2] = ids(s, 'villager');
    s = playNight(s, { victim: v1, save: v2, check: v2 });
    s = act(s, 'p0', 'next', null, 3000);
    s = act(s, 'p0', 'next', null, 3100);
    expect(act(s, v1, 'vote', { target: v2 }, 3200)).toBe(s);
    const pv = eng.privateView(s, v1);
    expect(pv.alive).toBe(false);
    expect(pv.role).toBe('villager');
    expect(eng.publicView(s).players.find((p) => p.id === v1).alive).toBe(false);
  });
  it('a dead Mafia member no longer blocks the night', () => {
    let s = toNight(start(8)); // 2 mafia
    const [m1, m2] = ids(s, 'mafia');
    const vs = ids(s, 'villager');
    s = playNight(s, { victim: vs[0], save: vs[1], check: vs[1] });
    s = act(s, 'p0', 'next', null, 3000);
    s = act(s, 'p0', 'next', null, 3100);
    for (const p of s.players.filter((q) => q.alive)) s = act(s, p.id, 'vote', { target: p.id === m1 ? vs[1] : m1 }, 3200);
    expect(s.phase).toBe('result');
    s = eng.tick(s, s.nextAt);
    s = playNight(s, { victim: vs[2], save: vs[3], check: m2, at: s.endsAt - 5000 });
    expect(['dawn', 'over']).toContain(s.phase);
    expect(s.players.find((p) => p.id === m1).alive).toBe(false);
  });
  it('exports sane timings', () => {
    expect(DAWN_MS).toBeGreaterThan(0);
    expect(RESULT_MS).toBeGreaterThan(0);
  });
});
