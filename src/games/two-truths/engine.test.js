import { describe, it, expect } from 'vitest';
import {
  makeEngine, cleanText, seeded, shuffled, parseSubmission,
  MAX_LEN, VOTE_MS, REVEAL_MS, WRITE_GRACE_MS, VOTE_GRACE_MS,
} from './engine.js';

const P = [
  { id: 'a', name: 'Aman', color: '#fff' }, { id: 'b', name: 'Bela', color: '#000' },
  { id: 'c', name: 'Chai', color: '#f00' }, { id: 'd', name: 'Dev', color: '#0f0' },
];
const eng = makeEngine({ rng: () => 0.5 });
const sub = (from, lie, at, tag = from) => ({ from, type: 'submit', payload: { s: [`${tag} one`, `${tag} two`, `${tag} three`], lie }, at });
const vote = (from, i, at) => ({ from, type: 'vote', payload: { i }, at });
const fresh = (players = P, o = {}) => eng.init(players, { hostId: 'a', ...o });
/** Write phase running: starts at 1000, ends at 121000 (default 120 s). */
const writing = (players = P, o = {}) => eng.tick(fresh(players, o), 1000);
/** Everyone writes, lie = 0 for all. */
function voting(players = P) {
  let s = writing(players);
  players.forEach((p, n) => { s = eng.reduce(s, sub(p.id, 0, 2000 + n)); });
  return s;
}
/** displayed index of the lie for the player in the spotlight */
const lieOf = (s) => s.perm.indexOf(s.subs[s.spot].lie);
const wrong = (s) => (lieOf(s) + 1) % 3;

describe('helpers', () => {
  it('cleanText collapses whitespace and strips control chars', () => {
    expect(cleanText('  I  ate\n a   bug \t')).toBe('I ate a bug');
    expect(cleanText(7)).toBe('');
    expect(cleanText(null)).toBe('');
  });
  it('seeded is reproducible and shuffled keeps every item', () => {
    expect(seeded(5)()).toBe(seeded(5)());
    const a = shuffled([0, 1, 2, 3, 4, 5], seeded(9));
    expect([...a].sort()).toEqual([0, 1, 2, 3, 4, 5]);
    expect(shuffled([0, 1, 2], seeded(9))).toEqual(shuffled([0, 1, 2], seeded(9)));
  });
  it('parseSubmission validates length, count, emptiness and the lie index', () => {
    expect(parseSubmission({ s: ['a', 'b', 'c'], lie: 2 })).toEqual({ s: ['a', 'b', 'c'], lie: 2 });
    expect(parseSubmission({ s: ['a', 'b'], lie: 0 })).toBeNull();
    expect(parseSubmission({ s: ['a', 'b', ' '], lie: 0 })).toBeNull();
    expect(parseSubmission({ s: ['a', 'b', 'c'], lie: 3 })).toBeNull();
    expect(parseSubmission({ s: ['a', 'b', 'c'], lie: '1' })).toBeNull();
    expect(parseSubmission({ s: ['a', 'b', 5], lie: 1 })).toBeNull();
    expect(parseSubmission(null)).toBeNull();
    expect(parseSubmission({ s: ['x'.repeat(200), 'b', 'c'], lie: 0 }).s[0]).toHaveLength(MAX_LEN);
  });
});

describe('init and the write phase', () => {
  it('starts in write with zero scores and the host id', () => {
    const s = fresh();
    expect(s.phase).toBe('write');
    expect(s.hostId).toBe('a');
    expect(Object.values(s.scores)).toEqual([0, 0, 0, 0]);
    expect(s.endsAt).toBeNull();
  });
  it('write time option: 90/120/180 only, default 120', () => {
    expect(fresh(P, { write: 90 }).writeMs).toBe(90000);
    expect(fresh(P, { write: 180 }).writeMs).toBe(180000);
    expect(fresh(P, { write: 17 }).writeMs).toBe(120000);
    expect(fresh().writeMs).toBe(120000);
  });
  it('first tick opens the clock', () => {
    expect(writing().endsAt).toBe(121000);
  });
  it('accepts a submission and records it', () => {
    const s = eng.reduce(writing(), sub('b', 1, 5000));
    expect(s.subs.b.lie).toBe(1);
    expect(s.subs.b.s).toEqual(['b one', 'b two', 'b three']);
    expect(s.phase).toBe('write');
  });
  it('lets a player change their statements before the end', () => {
    let s = eng.reduce(writing(), sub('b', 1, 5000));
    s = eng.reduce(s, { from: 'b', type: 'submit', payload: { s: ['x', 'y', 'z'], lie: 2 }, at: 6000 });
    expect(s.subs.b).toEqual({ s: ['x', 'y', 'z'], lie: 2 });
  });
  it('rejects outsiders, bad payloads and late submissions', () => {
    const s = writing();
    expect(eng.reduce(s, sub('zed', 0, 5000))).toBe(s);
    expect(eng.reduce(s, { from: 'a', type: 'submit', payload: { s: ['a', 'b', 'c'], lie: 5 }, at: 5000 })).toBe(s);
    expect(eng.reduce(s, { from: 'a', type: 'submit', payload: { s: ['a', '', 'c'], lie: 1 }, at: 5000 })).toBe(s);
    expect(eng.reduce(s, sub('a', 0, 121000 + WRITE_GRACE_MS + 1))).toBe(s);
    expect(eng.reduce(s, sub('a', 0, 121000 + WRITE_GRACE_MS)).subs.a).toBeTruthy();
  });
  it('ignores actions without a numeric time', () => {
    const s = writing();
    expect(eng.reduce(s, { from: 'a', type: 'submit', payload: { s: ['a', 'b', 'c'], lie: 0 } })).toBe(s);
    expect(eng.reduce(null, sub('a', 0, 1))).toBeNull();
    expect(eng.reduce(s, null)).toBe(s);
  });
  it('moves to the spotlight as soon as everyone has written', () => {
    const s = voting();
    expect(s.phase).toBe('vote');
    expect(s.order).toHaveLength(4);
    expect(s.skipped).toEqual([]);
    expect(s.endsAt).toBe(2003 + VOTE_MS);
  });
  it('the timer ends writing and skips players who wrote nothing', () => {
    let s = writing();
    s = eng.reduce(s, sub('a', 0, 3000));
    s = eng.reduce(s, sub('c', 2, 3100));
    expect(eng.tick(s, 120999).phase).toBe('write');
    s = eng.tick(s, 121000);
    expect(s.phase).toBe('vote');
    expect(s.order.slice().sort()).toEqual(['a', 'c']);
    expect(s.skipped.slice().sort()).toEqual(['b', 'd']);
  });
  it('only the host can start now, and only when somebody wrote', () => {
    const s = writing();
    expect(eng.reduce(s, { from: 'a', type: 'start', at: 5000 })).toBe(s);
    let t = eng.reduce(s, sub('b', 0, 4000));
    expect(eng.reduce(t, { from: 'b', type: 'start', at: 5000 })).toBe(t);
    t = eng.reduce(t, { from: 'a', type: 'start', at: 5000 });
    expect(t.phase).toBe('vote');
    expect(t.order).toEqual(['b']);
    expect(t.endsAt).toBe(5000 + VOTE_MS);
  });
  it('nobody wrote anything: straight to the end', () => {
    const s = eng.tick(writing(), 121000);
    expect(s.phase).toBe('done');
    const pub = eng.publicView(s);
    expect(pub.total).toBe(0);
    expect(pub.skipped).toHaveLength(4);
    expect(pub.awards).toEqual({ liar: [], detector: [] });
  });
  it('submissions are not accepted once voting started', () => {
    const s = voting();
    expect(eng.reduce(s, sub('a', 1, 9000))).toBe(s);
  });
});

describe('spotlight and voting', () => {
  it('the spotlight order covers every writer exactly once', () => {
    const s = voting();
    expect(s.order.slice().sort()).toEqual(['a', 'b', 'c', 'd']);
    expect(s.spot).toBe(s.order[0]);
  });
  it('the spotlight player cannot vote; others can, once', () => {
    let s = voting();
    expect(eng.reduce(s, vote(s.spot, 0, 5000))).toBe(s);
    const v = ['a', 'b', 'c', 'd'].find((id) => id !== s.spot);
    s = eng.reduce(s, vote(v, 1, 5000));
    expect(s.votes[v]).toBe(1);
    expect(eng.reduce(s, vote(v, 2, 5001))).toBe(s); // no changing
    expect(s.votes[v]).toBe(1);
  });
  it('rejects outsiders, bad indexes and late votes', () => {
    const s = voting();
    const v = ['a', 'b', 'c', 'd'].find((id) => id !== s.spot);
    expect(eng.reduce(s, vote('zed', 0, 5000))).toBe(s);
    expect(eng.reduce(s, vote(v, 3, 5000))).toBe(s);
    expect(eng.reduce(s, vote(v, -1, 5000))).toBe(s);
    expect(eng.reduce(s, vote(v, 0.5, 5000))).toBe(s);
    expect(eng.reduce(s, vote(v, '1', 5000))).toBe(s);
    expect(eng.reduce(s, vote(v, 1, s.endsAt + VOTE_GRACE_MS + 1))).toBe(s);
    expect(eng.reduce(s, vote(v, 1, s.endsAt + VOTE_GRACE_MS)).votes[v]).toBe(1);
  });
  it('the options are a permutation of the three statements and stable for the round', () => {
    const s = voting();
    const texts = s.subs[s.spot].s;
    const pub = eng.publicView(s);
    expect(pub.opts.slice().sort()).toEqual(texts.slice().sort());
    expect(eng.publicView(s).opts).toEqual(pub.opts);
    expect(pub.opts[lieOf(s)]).toBe(texts[s.subs[s.spot].lie]);
  });
  it('reveals early when every voter has voted', () => {
    let s = voting();
    const voters = ['a', 'b', 'c', 'd'].filter((id) => id !== s.spot);
    s = eng.reduce(s, vote(voters[0], 0, 5000));
    s = eng.reduce(s, vote(voters[1], 0, 5001));
    expect(s.phase).toBe('vote');
    s = eng.reduce(s, vote(voters[2], 0, 5002));
    expect(s.phase).toBe('reveal');
    expect(s.nextAt).toBe(5002 + REVEAL_MS);
  });
  it('reveals when the timer runs out, with whoever voted', () => {
    let s = voting();
    const [v] = ['a', 'b', 'c', 'd'].filter((id) => id !== s.spot);
    s = eng.reduce(s, vote(v, wrong(s), 5000));
    expect(eng.tick(s, s.endsAt - 1).phase).toBe('vote');
    s = eng.tick(s, s.endsAt);
    expect(s.phase).toBe('reveal');
    expect(s.result.fooled).toEqual([v]);
  });
});

describe('scoring', () => {
  it('+1 per right guess, spotlight +1 per person fooled, non-voters score nothing', () => {
    let s = voting();
    const spot = s.spot;
    const [r, f1, nv] = ['a', 'b', 'c', 'd'].filter((id) => id !== spot);
    s = eng.reduce(s, vote(r, lieOf(s), 5000));
    s = eng.reduce(s, vote(f1, wrong(s), 5001));
    s = eng.tick(s, s.endsAt);
    expect(s.result.right).toEqual([r]);
    expect(s.result.fooled).toEqual([f1]);
    expect(s.scores[r]).toBe(1);
    expect(s.scores[f1]).toBe(0);
    expect(s.scores[nv]).toBe(0);
    expect(s.scores[spot]).toBe(1);
    expect(s.result.gain).toEqual({ [r]: 1, [spot]: 1 });
    expect(s.caught[r]).toBe(1);
    expect(s.fooled[spot]).toBe(1);
  });
  it('fooling everyone pays the spotlight player per voter', () => {
    let s = voting();
    const spot = s.spot;
    for (const id of ['a', 'b', 'c', 'd'].filter((x) => x !== spot)) s = eng.reduce(s, vote(id, wrong(s), 5000));
    expect(s.phase).toBe('reveal');
    expect(s.scores[spot]).toBe(3);
    expect(s.result.right).toEqual([]);
  });
  it('everybody guessing right gives the liar nothing', () => {
    let s = voting();
    const spot = s.spot;
    for (const id of ['a', 'b', 'c', 'd'].filter((x) => x !== spot)) s = eng.reduce(s, vote(id, lieOf(s), 5000));
    expect(s.scores[spot]).toBe(0);
    expect(s.result.right).toHaveLength(3);
    expect(s.result.gain[spot]).toBeUndefined();
  });
  it('the lie index follows the shuffle (lie not always at the same place)', () => {
    let s = writing();
    for (const p of P) s = eng.reduce(s, sub(p.id, 2, 3000));
    expect(s.perm[lieOf(s)]).toBe(2);
    const pub = eng.publicView(eng.tick(s, s.endsAt));
    expect(pub.result.lieAt).toBe(lieOf(s));
  });
});

describe('reveal, advancing and the end', () => {
  function toReveal(s) {
    for (const id of ['a', 'b', 'c', 'd'].filter((x) => x !== s.spot)) s = eng.reduce(s, vote(id, lieOf(s), 5000));
    return s;
  }
  it('only the host skips the reveal; others cannot', () => {
    const r = toReveal(voting());
    expect(eng.reduce(r, { from: 'b', type: 'next', at: 6000 })).toBe(r);
    const n = eng.reduce(r, { from: 'a', type: 'next', at: 6000 });
    expect(n.phase).toBe('vote');
    expect(n.spot).toBe(r.order[1]);
    expect(n.endsAt).toBe(6000 + VOTE_MS);
    expect(n.votes).toEqual({});
  });
  it('the reveal advances by itself', () => {
    const r = toReveal(voting());
    expect(eng.tick(r, r.nextAt - 1).phase).toBe('reveal');
    expect(eng.tick(r, r.nextAt).phase).toBe('vote');
  });
  it('plays every writer once and then ends', () => {
    let s = voting();
    let rounds = 0;
    const seen = [];
    while (s.phase !== 'done' && rounds < 20) {
      seen.push(s.spot);
      s = toReveal(s);
      s = eng.tick(s, s.nextAt);
      rounds += 1;
    }
    expect(s.phase).toBe('done');
    expect(seen.slice().sort()).toEqual(['a', 'b', 'c', 'd']);
    expect(Object.values(s.scores).reduce((x, y) => x + y, 0)).toBe(12); // 4 rounds x 3 right guesses
  });
  it('awards: best liar and lie detector, with ties', () => {
    let s = voting();
    // round 1: spotlight is fooled-by-all
    const first = s.spot;
    for (const id of ['a', 'b', 'c', 'd'].filter((x) => x !== first)) s = eng.reduce(s, vote(id, wrong(s), 5000));
    s = eng.tick(s, s.nextAt);
    while (s.phase !== 'done') {
      for (const id of ['a', 'b', 'c', 'd'].filter((x) => x !== s.spot)) s = eng.reduce(s, vote(id, lieOf(s), 5000));
      s = eng.tick(s, s.nextAt);
    }
    const pub = eng.publicView(s);
    expect(pub.awards.liar).toEqual([first]);
    // everyone except `first` was right 3 times; `first` was right 3 times in rounds 2-4 too, minus own round: ties
    expect(pub.awards.detector.length).toBeGreaterThan(0);
    for (const id of pub.awards.detector) expect(pub.caught[id]).toBe(Math.max(...Object.values(pub.caught)));
  });
  it('a missing player (never votes) just does not score', () => {
    let s = voting();
    const voters = ['a', 'b', 'c', 'd'].filter((id) => id !== s.spot);
    s = eng.reduce(s, vote(voters[0], lieOf(s), 5000));
    s = eng.tick(s, s.endsAt);
    expect(s.phase).toBe('reveal');
    expect(s.scores[voters[1]]).toBe(0);
    expect(s.scores[voters[0]]).toBe(1);
  });
  it('two players still work: the one voter decides', () => {
    const two = P.slice(0, 2);
    let s = voting(two);
    const v = two.find((p) => p.id !== s.spot).id;
    s = eng.reduce(s, vote(v, wrong(s), 5000));
    expect(s.phase).toBe('reveal');
    expect(s.scores[s.spot]).toBe(1);
  });
});

describe('views never leak the lie early', () => {
  const noLie = (s) => {
    const json = JSON.stringify(eng.publicView(s));
    expect(json).not.toContain('"lie"');
    expect(json).not.toContain('lieAt');
    expect(json).not.toContain('perm');
  };
  it('write phase: public shows who finished, never the text', () => {
    let s = eng.reduce(writing(), sub('b', 1, 5000, 'SECRET'));
    const pub = eng.publicView(s);
    expect(pub.submitted).toEqual(['b']);
    expect(JSON.stringify(pub)).not.toContain('SECRET');
    noLie(s);
  });
  it('write phase: private view returns only my own statements', () => {
    let s = eng.reduce(writing(), sub('b', 1, 5000, 'MINE'));
    expect(eng.privateView(s, 'b').sub).toEqual({ s: ['MINE one', 'MINE two', 'MINE three'], lie: 1 });
    expect(eng.privateView(s, 'a').sub).toBeNull();
    expect(JSON.stringify(eng.privateView(s, 'a'))).not.toContain('MINE');
  });
  it('vote phase: public has the shuffled statements but no lie or votes', () => {
    let s = voting();
    const v = ['a', 'b', 'c', 'd'].find((id) => id !== s.spot);
    s = eng.reduce(s, vote(v, 2, 5000));
    noLie(s);
    const pub = eng.publicView(s);
    expect(pub.opts).toHaveLength(3);
    expect(pub.voted).toEqual([v]);
    expect(pub.votes).toBeUndefined();
    expect(pub.result).toBeUndefined();
  });
  it('vote phase: voters never learn the lie; the spotlight player sees where theirs is', () => {
    const s = voting();
    for (const id of ['a', 'b', 'c', 'd']) {
      const pv = eng.privateView(s, id);
      if (id === s.spot) expect(pv.lieAt).toBe(lieOf(s));
      else { expect(pv.lieAt).toBeUndefined(); expect(pv.vote).toBeNull(); }
    }
  });
  it('vote phase: my private view shows only my own vote', () => {
    let s = voting();
    const [v, w] = ['a', 'b', 'c', 'd'].filter((id) => id !== s.spot);
    s = eng.reduce(s, vote(v, 2, 5000));
    expect(eng.privateView(s, v).vote).toBe(2);
    expect(eng.privateView(s, w).vote).toBeNull();
  });
  it('reveal shows the lie and who guessed what', () => {
    let s = voting();
    for (const id of ['a', 'b', 'c', 'd'].filter((x) => x !== s.spot)) s = eng.reduce(s, vote(id, 0, 5000));
    const pub = eng.publicView(s);
    expect(pub.phase).toBe('reveal');
    expect(pub.result.lieAt).toBe(lieOf(s));
    expect(Object.keys(pub.result.votes)).toHaveLength(3);
    expect(eng.privateView(s, 'a')).toBeNull();
  });
  it('public views are JSON-safe', () => {
    let s = voting();
    expect(() => JSON.stringify(eng.publicView(s))).not.toThrow();
    expect(JSON.parse(JSON.stringify(eng.publicView(s)))).toEqual(eng.publicView(s));
    s = eng.tick(s, s.endsAt);
    expect(JSON.parse(JSON.stringify(eng.publicView(s)))).toEqual(eng.publicView(s));
  });
});
