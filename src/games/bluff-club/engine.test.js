import { describe, it, expect } from 'vitest';
import {
  makeEngine, norm, cleanText, isRealAnswer, seeded, buildOptions,
  PTS_TRUTH, PTS_FOOL, WRITE_GRACE_MS, VOTE_GRACE_MS, VOTE_BASE_MS, VOTE_PER_OPT_MS,
  NONE_MS, FAKE_MS, REAL_MS, BOARD_MS, NEXT_LEAD_MS, MAX_LEN,
} from './engine.js';
import { QUESTIONS, packPool, PACK_IDS } from './data.js';

const pool = Array.from({ length: 12 }, (_, n) => ({
  id: `t${n}`, q: `Question ${n} is ___.`, a: `Truth${n}`, alts: [`Real ${n}`], fakes: [`House A${n}`, `House B${n}`, `House C${n}`],
}));
const noShuffle = () => 0.999999; // Fisher-Yates keeps order when rng ~ 1
const eng = makeEngine({ getPool: () => pool, rng: noShuffle });
const P = [{ id: 'a', name: 'Aman', color: '#fff' }, { id: 'b', name: 'Bela', color: '#000' }, { id: 'c', name: 'Chai', color: '#f00' }];
const opts = { pack: 'mixed', rounds: 3, write: 45, lead: 1000 };

const fake = (from, text, at) => ({ from, type: 'fake', payload: { text }, at });
const vote = (from, i, at) => ({ from, type: 'vote', payload: { i }, at });

/** Round 1 writing open: starts at 11_000, ends at 56_000. */
function writing(players = P, o = opts) {
  let s = eng.init(players, o);
  s = eng.tick(s, 10_000);
  return s;
}
/** Everyone writes a distinct fake: vote opens at 12_000. */
function voting(players = P) {
  let s = writing(players);
  players.forEach((p, n) => { s = eng.reduce(s, fake(p.id, `Fake by ${p.name}`, 11_500 + n * 250)); });
  return s;
}
const idxOf = (s, pred) => s.opts.findIndex(pred);
const realIdx = (s) => idxOf(s, (o) => o.real);
const fakeOf = (s, id) => idxOf(s, (o) => o.by.includes(id));

describe('text helpers', () => {
  it('cleanText collapses spaces, strips control characters and a trailing full stop', () => {
    expect(cleanText('  hello \n  world.  ')).toBe('hello world');
    expect(cleanText('wow!!')).toBe('wow');
    expect(cleanText(42)).toBe('');
  });
  it('norm ignores case, accents, punctuation, spaces, articles and a plural s', () => {
    expect(norm('The Doors!')).toBe(norm('door'));
    expect(norm('Café')).toBe(norm('cafe'));
    expect(norm('knocker-upper')).toBe(norm('Knocker Upper'));
    expect(norm('an apple')).toBe(norm('APPLE'));
    expect(norm('glass')).toBe(norm('glass'));
    expect(norm('the')).toBe('');
  });
  it('detects the real answer and its accepted spellings', () => {
    const q = { a: 'Mpemba', alts: ['mpemba effect'] };
    expect(isRealAnswer('  mpemba. ', q)).toBe(true);
    expect(isRealAnswer('The Mpemba Effect', q)).toBe(true);
    expect(isRealAnswer('Kelvin', q)).toBe(false);
    expect(isRealAnswer('', q)).toBe(false);
  });
  it('seeded rng is deterministic', () => {
    const a = seeded(123); const b = seeded(123);
    const xs = [a(), a(), a()];
    expect([b(), b(), b()]).toEqual(xs);
    xs.forEach((x) => { expect(x).toBeGreaterThanOrEqual(0); expect(x).toBeLessThan(1); });
  });
});

describe('phases and timers', () => {
  it('starts in ready, then tick opens writing after the lead', () => {
    let s = eng.init(P, opts);
    expect(s.phase).toBe('ready');
    expect(s.total).toBe(3);
    s = eng.tick(s, 10_000);
    expect(s.phase).toBe('write');
    expect(s.startedAt).toBe(11_000);
    expect(s.endsAt).toBe(56_000);
  });
  it('writing ends on the timer (plus grace) even if nobody wrote', () => {
    let s = writing();
    expect(eng.tick(s, 56_000).phase).toBe('write');
    s = eng.tick(s, 56_000 + WRITE_GRACE_MS);
    expect(s.phase).toBe('vote');
    expect(s.startedAt).toBe(56_000 + WRITE_GRACE_MS);
    expect(s.endsAt).toBe(s.startedAt + VOTE_BASE_MS + VOTE_PER_OPT_MS * s.opts.length);
  });
  it('writing ends early once every player has written', () => {
    const s = voting();
    expect(s.phase).toBe('vote');
    expect(s.startedAt).toBe(12_000);
    expect(s.opts).toHaveLength(4);
  });
  it('voting ends on the timer, then reveal, board and the next round follow the clock', () => {
    let s = voting();
    const end = s.endsAt + VOTE_GRACE_MS;
    expect(eng.tick(s, end - 1).phase).toBe('vote');
    s = eng.tick(s, end);
    expect(s.phase).toBe('reveal');
    expect(s.revealAt).toBe(end);
    const total = s.steps.reduce((t, x) => t + (x.k === 'none' ? NONE_MS : x.k === 'fake' ? FAKE_MS : REAL_MS), 0);
    expect(s.boardAt).toBe(end + total);
    expect(s.nextAt).toBe(s.boardAt + BOARD_MS);
    expect(eng.tick(s, s.nextAt - 1).phase).toBe('reveal');
    const nextAt = s.nextAt;
    s = eng.tick(s, nextAt);
    expect(s.phase).toBe('write');
    expect(s.i).toBe(1);
    expect(s.startedAt).toBe(nextAt + NEXT_LEAD_MS);
    expect(s.fakes).toEqual({});
    expect(s.votes).toEqual({});
  });
  it('voting ends early once every player has voted', () => {
    let s = voting();
    const r = realIdx(s);
    for (const p of P) s = eng.reduce(s, vote(p.id, r, 13_000));
    expect(s.phase).toBe('reveal');
    expect(s.revealAt).toBe(13_000);
  });
  it('after the last round the game is done', () => {
    let s = eng.init(P, { ...opts, rounds: 1 });
    s = eng.tick(s, 0);
    s = eng.tick(s, s.endsAt + WRITE_GRACE_MS);
    s = eng.tick(s, s.endsAt + VOTE_GRACE_MS);
    s = eng.tick(s, s.nextAt);
    expect(s.phase).toBe('done');
    expect(eng.tick(s, 9e12)).toBe(s);
  });
  it('rounds are capped by the pool size and default to 5', () => {
    expect(eng.init(P, { rounds: 99 }).total).toBe(12);
    expect(eng.init(P, {}).total).toBe(5);
  });
});

describe('writing validation', () => {
  it('ignores actions from players who are not in the game', () => {
    const s = writing();
    expect(eng.reduce(s, fake('zz', 'Something', 12_000))).toBe(s);
    expect(eng.reduce(s, fake(undefined, 'Something', 12_000))).toBe(s);
  });
  it('first fake only, trimmed, max 60 characters, not empty', () => {
    let s = writing();
    expect(eng.reduce(s, fake('a', '   ', 12_000))).toBe(s);
    expect(eng.reduce(s, fake('a', '!!!', 12_000))).toBe(s);
    expect(eng.reduce(s, fake('a', 'x'.repeat(MAX_LEN + 1), 12_000))).toBe(s);
    expect(eng.reduce(s, { from: 'a', type: 'fake', payload: null, at: 12_000 })).toBe(s);
    s = eng.reduce(s, fake('a', '  pigeons  ', 12_000));
    expect(s.fakes.a.t).toBe('pigeons');
    expect(eng.reduce(s, fake('a', 'changed my mind', 12_100))).toBe(s);
  });
  it('rejects fakes sent too late, accepts within the grace', () => {
    const s = writing();
    expect(eng.reduce(s, fake('a', 'late', s.endsAt + WRITE_GRACE_MS + 1))).toBe(s);
    expect(eng.reduce(s, fake('a', 'just in', s.endsAt + WRITE_GRACE_MS)).fakes.a.t).toBe('just in');
    expect(eng.reduce(s, fake('a', 'early', s.startedAt - 1))).toBe(s);
  });
  it('typing the real answer is refused and counted so the writer can be told', () => {
    let s = writing();
    s = eng.reduce(s, fake('a', 'the truth0.', 12_000));
    expect(s.fakes.a).toBeUndefined();
    expect(s.rej.a).toBe(1);
    expect(eng.privateView(s, 'a').rej).toBe(1);
    s = eng.reduce(s, fake('a', 'REAL 0', 12_100)); // accepted spelling
    expect(s.rej.a).toBe(2);
    s = eng.reduce(s, fake('a', 'Totally fake', 12_200));
    expect(s.fakes.a.t).toBe('Totally fake');
  });
  it('ignores bad timestamps and unknown action types', () => {
    const s = writing();
    expect(eng.reduce(s, { from: 'a', type: 'fake', payload: { text: 'x' }, at: 'now' })).toBe(s);
    expect(eng.reduce(s, { from: 'a', type: 'cheat', payload: {}, at: 12_000 })).toBe(s);
    expect(eng.reduce(s, null)).toBe(s);
    expect(eng.reduce(null, fake('a', 'x', 1))).toBe(null);
  });
  it('votes are refused while writing', () => {
    const s = writing();
    expect(eng.reduce(s, vote('a', 0, 12_000))).toBe(s);
  });
});

describe('answers on the vote screen', () => {
  it('has the truth plus one answer per distinct fake', () => {
    const s = voting();
    expect(s.opts.filter((o) => o.real)).toHaveLength(1);
    expect(s.opts.filter((o) => o.house)).toHaveLength(0);
    for (const p of P) expect(s.opts[fakeOf(s, p.id)].t).toBe(`Fake by ${p.name}`);
  });
  it('merges duplicate fakes (case/spacing/plural) and credits all their writers', () => {
    let s = writing();
    s = eng.reduce(s, fake('a', 'Pigeons', 11_500));
    s = eng.reduce(s, fake('b', '  the pigeon ', 11_600));
    s = eng.reduce(s, fake('c', 'Cats', 11_700));
    expect(s.phase).toBe('vote');
    const k = fakeOf(s, 'a');
    expect(s.opts[k].by).toEqual(['a', 'b']);
    expect(s.opts[k].t).toBe('Pigeons'); // the first writer's spelling
    // truth + merged + Cats = 3 answers, so no house fake needed
    expect(s.opts).toHaveLength(3);
  });
  it('fills in a house fake for every player who wrote nothing', () => {
    let s = writing();
    s = eng.reduce(s, fake('a', 'My fake', 12_000));
    s = eng.tick(s, s.endsAt + WRITE_GRACE_MS);
    expect(s.opts.filter((o) => o.house)).toHaveLength(2);
    expect(s.opts).toHaveLength(4);
    s.opts.filter((o) => o.house).forEach((o) => expect(o.by).toEqual([]));
  });
  it('tops up to at least 3 answers when everyone wrote the same fake', () => {
    let s = writing();
    for (const p of P) s = eng.reduce(s, fake(p.id, 'Same thing', 12_000));
    expect(s.opts).toHaveLength(3);
    expect(s.opts.filter((o) => o.house)).toHaveLength(1);
    expect(s.opts.find((o) => !o.real && !o.house).by).toEqual(['a', 'b', 'c']);
  });
  it('skips a house fake that matches a player fake', () => {
    let s = writing();
    s = eng.reduce(s, fake('a', 'house a0', 12_000)); // same as house fake #1
    s = eng.tick(s, s.endsAt + WRITE_GRACE_MS);
    const texts = s.opts.map((o) => norm(o.t));
    expect(new Set(texts).size).toBe(texts.length);
    expect(s.opts.filter((o) => o.house).map((o) => o.t)).toEqual(['House B0', 'House C0']);
  });
  it('the order is a seeded shuffle: same state, same order', () => {
    const real = makeEngine({ getPool: () => pool, rng: seeded(7) });
    let s = real.init(P, opts);
    s = real.tick(s, 0);
    for (const p of P) s = real.reduce(s, fake(p.id, `F ${p.id}`, s.startedAt + 10));
    const again = buildOptions({ ...s, phase: 'write' });
    expect(again.map((o) => o.t)).toEqual(s.opts.map((o) => o.t));
  });
});

describe('voting validation', () => {
  it('cannot vote for your own fake', () => {
    const s = voting();
    expect(eng.reduce(s, vote('a', fakeOf(s, 'a'), 13_000))).toBe(s);
  });
  it('cannot vote for a merged fake you co-wrote', () => {
    let s = writing();
    s = eng.reduce(s, fake('a', 'Pigeons', 11_500));
    s = eng.reduce(s, fake('b', 'pigeon', 11_600));
    s = eng.reduce(s, fake('c', 'Cats', 11_700));
    const k = fakeOf(s, 'a');
    expect(eng.reduce(s, vote('b', k, 13_000))).toBe(s);
    expect(eng.reduce(s, vote('c', k, 13_000)).votes.c).toBe(k);
  });
  it('first vote only, valid index only, from players only, not too late', () => {
    let s = voting();
    expect(eng.reduce(s, vote('a', -1, 13_000))).toBe(s);
    expect(eng.reduce(s, vote('a', s.opts.length, 13_000))).toBe(s);
    expect(eng.reduce(s, vote('a', 1.5, 13_000))).toBe(s);
    expect(eng.reduce(s, vote('zz', realIdx(s), 13_000))).toBe(s);
    expect(eng.reduce(s, vote('a', realIdx(s), s.endsAt + VOTE_GRACE_MS + 1))).toBe(s);
    s = eng.reduce(s, vote('a', realIdx(s), 13_000));
    expect(eng.reduce(s, vote('a', fakeOf(s, 'b'), 13_100))).toBe(s);
  });
  it('fakes are refused while voting', () => {
    const s = voting();
    expect(eng.reduce(s, fake('a', 'another', 13_000))).toBe(s);
  });
});

describe('scoring and reveal', () => {
  it('+1000 for the truth, +500 to the writer for every player fooled', () => {
    let s = voting();
    s = eng.reduce(s, vote('a', realIdx(s), 13_000));      // a finds the truth
    s = eng.reduce(s, vote('b', fakeOf(s, 'a'), 13_000));  // b fooled by a
    s = eng.reduce(s, vote('c', fakeOf(s, 'a'), 13_000));  // c fooled by a
    expect(s.phase).toBe('reveal');
    expect(s.score).toEqual({ a: PTS_TRUTH + 2 * PTS_FOOL, b: 0, c: 0 });
    expect(s.pts).toEqual({ a: 2000, b: 0, c: 0 });
    expect(s.fooled).toEqual({ a: 2, b: 0, c: 0 });
    expect(s.truths).toEqual({ a: 1, b: 0, c: 0 });
  });
  it('duplicate writers each get the full fooled points', () => {
    let s = writing();
    s = eng.reduce(s, fake('a', 'Pigeons', 11_500));
    s = eng.reduce(s, fake('b', 'pigeon', 11_600));
    s = eng.reduce(s, fake('c', 'Cats', 11_700));
    s = eng.reduce(s, vote('c', fakeOf(s, 'a'), 13_000));
    s = eng.reduce(s, vote('a', realIdx(s), 13_000));
    s = eng.reduce(s, vote('b', fakeOf(s, 'c'), 13_000));
    expect(s.score).toEqual({ a: PTS_FOOL + PTS_TRUTH, b: PTS_FOOL, c: PTS_FOOL });
  });
  it('house fakes fool people but score nobody', () => {
    let s = writing();
    s = eng.tick(s, s.endsAt + WRITE_GRACE_MS); // nobody wrote
    const h = idxOf(s, (o) => o.house);
    for (const p of P) s = eng.reduce(s, vote(p.id, h, s.startedAt + 1));
    expect(s.score).toEqual({ a: 0, b: 0, c: 0 });
    expect(s.opts[h].votes).toEqual(['a', 'b', 'c']);
  });
  it('players who never vote score nothing for the truth', () => {
    let s = voting();
    s = eng.reduce(s, vote('a', fakeOf(s, 'b'), 13_000));
    s = eng.tick(s, s.endsAt + VOTE_GRACE_MS);
    expect(s.score).toEqual({ a: 0, b: PTS_FOOL, c: 0 });
  });
  it('reveal steps: unpicked fakes first, then fakes by fewest fooled, the truth last', () => {
    const four = [...P, { id: 'd', name: 'Dev', color: '#0f0' }];
    let s = voting(four);
    s = eng.reduce(s, vote('a', fakeOf(s, 'b'), 13_000));
    s = eng.reduce(s, vote('c', fakeOf(s, 'b'), 13_000));
    s = eng.reduce(s, vote('b', fakeOf(s, 'c'), 13_000));
    s = eng.reduce(s, vote('d', realIdx(s), 13_000));
    const kinds = s.steps.map((x) => x.k);
    expect(kinds).toEqual(['none', 'fake', 'fake', 'real']);
    expect(s.steps[0].o.sort()).toEqual([fakeOf(s, 'a'), fakeOf(s, 'd')].sort());
    expect(s.steps[1].o).toBe(fakeOf(s, 'c'));
    expect(s.steps[2].o).toBe(fakeOf(s, 'b'));
    expect(s.steps[3].o).toBe(realIdx(s));
  });
  it('the board ranks by score and reports moves', () => {
    let s = voting();
    s = eng.reduce(s, vote('a', fakeOf(s, 'c'), 13_000));
    s = eng.reduce(s, vote('b', realIdx(s), 13_000));
    s = eng.reduce(s, vote('c', realIdx(s), 13_000));
    const v = eng.publicView(s);
    expect(v.board.map((r) => r.id)).toEqual(['c', 'b', 'a']);
    expect(v.board[0]).toMatchObject({ score: 1500, pts: 1500, rank: 0, move: 2 });
  });
});

describe('views', () => {
  it('ready view is tiny; state not written yet gives null', () => {
    expect(eng.publicView(null)).toBe(null);
    const v = eng.publicView(eng.init(P, opts));
    expect(v).toEqual({ phase: 'ready', i: 0, total: 3, players: P.map(({ id, name, color }) => ({ id, name, color })) });
  });
  it('writing: only who has submitted, never the texts or the answer', () => {
    let s = writing();
    s = eng.reduce(s, fake('b', 'secret bluff', 12_000));
    const v = eng.publicView(s);
    expect(v.in).toEqual(['b']);
    const json = JSON.stringify(v);
    expect(json).not.toContain('secret bluff');
    expect(json).not.toContain('Truth0');
    expect(json).not.toContain('House');
  });
  it('voting: answer texts only, no authors, no truth flag, no votes', () => {
    let s = voting();
    s = eng.reduce(s, vote('a', realIdx(s), 13_000));
    const v = eng.publicView(s);
    expect(v.opts).toHaveLength(4);
    v.opts.forEach((o) => expect(typeof o).toBe('string'));
    expect(v.in).toEqual(['a']);
    const json = JSON.stringify(v);
    expect(json).not.toContain('"by"');
    expect(json).not.toContain('"real"');
    expect(json).not.toContain('"votes"');
    expect(json).not.toContain('"a":');
  });
  it('reveal: authors, votes, the truth and the board', () => {
    let s = voting();
    for (const p of P) s = eng.reduce(s, vote(p.id, realIdx(s), 13_000));
    const v = eng.publicView(s);
    expect(v.a).toBe('Truth0');
    expect(v.opts[realIdx(s)]).toMatchObject({ real: true, votes: ['a', 'b', 'c'] });
    expect(v.opts[fakeOf(s, 'a')].by).toEqual(['a']);
    expect(v.steps.length).toBe(v.stepMs.length);
    expect(v.board).toHaveLength(3);
  });
  it('privateView: your own fake, your vote and which answer is yours; nothing for strangers', () => {
    let s = writing();
    expect(eng.privateView(s, 'a')).toEqual({ i: 0, phase: 'write', rej: 0, fake: null });
    s = eng.reduce(s, fake('a', 'mine', 12_000));
    expect(eng.privateView(s, 'a').fake).toBe('mine');
    expect(eng.privateView(s, 'b').fake).toBe(null);
    expect(eng.privateView(s, 'zz')).toBe(null);
    s = eng.reduce(s, fake('b', 'hers', 12_000));
    s = eng.reduce(s, fake('c', 'his', 12_000));
    let pa = eng.privateView(s, 'a');
    expect(pa.own).toBe(fakeOf(s, 'a'));
    expect(pa.vote).toBe(-1);
    s = eng.reduce(s, vote('a', realIdx(s), 13_000));
    pa = eng.privateView(s, 'a');
    expect(pa.vote).toBe(realIdx(s));
    expect(eng.privateView(s, 'b').vote).toBe(-1);
  });
  it('done: podium board plus Biggest liar and Truth seeker awards', () => {
    let s = eng.init(P, { ...opts, rounds: 1 });
    s = eng.tick(s, 0);
    for (const p of P) s = eng.reduce(s, fake(p.id, `F ${p.id}`, s.startedAt + 1));
    s = eng.reduce(s, vote('a', fakeOf(s, 'b'), s.startedAt + 1));
    s = eng.reduce(s, vote('c', fakeOf(s, 'b'), s.startedAt + 1));
    s = eng.reduce(s, vote('b', realIdx(s), s.startedAt + 1));
    s = eng.tick(s, s.nextAt);
    const v = eng.publicView(s);
    expect(v.phase).toBe('done');
    expect(v.board[0].id).toBe('b');
    expect(v.liar).toEqual({ ids: ['b'], n: 2 });
    expect(v.seeker).toEqual({ ids: ['b'], n: 1 });
    expect(eng.privateView(s, 'a')).toBe(null);
  });
  it('awards are empty when nobody earned them; ties list everyone', () => {
    let s = eng.init(P, { ...opts, rounds: 1 });
    s = eng.tick(s, 0);
    for (const p of P) s = eng.reduce(s, fake(p.id, `F ${p.id}`, s.startedAt + 1));
    s = eng.reduce(s, vote('a', realIdx(s), s.startedAt + 1));
    s = eng.reduce(s, vote('b', realIdx(s), s.startedAt + 1));
    s = eng.tick(s, s.endsAt + VOTE_GRACE_MS);
    s = eng.tick(s, s.nextAt);
    const v = eng.publicView(s);
    expect(v.liar).toEqual({ ids: [], n: 0 });
    expect(v.seeker).toEqual({ ids: ['a', 'b'], n: 1 });
  });
  it('views are JSON-safe (no undefined, no Map/Set)', () => {
    let s = voting();
    s = eng.reduce(s, vote('a', realIdx(s), 13_000));
    s = eng.tick(s, s.endsAt + VOTE_GRACE_MS);
    for (const v of [eng.publicView(s), eng.privateView(s, 'a')]) {
      expect(JSON.parse(JSON.stringify(v))).toEqual(v);
    }
  });
  it('does not mutate the previous state', () => {
    const s = voting();
    const snap = JSON.stringify(s);
    eng.reduce(s, vote('a', realIdx(s), 13_000));
    eng.tick(s, s.endsAt + VOTE_GRACE_MS);
    expect(JSON.stringify(s)).toBe(snap);
  });
});

describe('real data', () => {
  it('120+ questions, every pack 30+, one blank each, short answers, false house fakes, no duplicates', () => {
    let total = 0;
    const seen = new Set();
    for (const [pack, list] of Object.entries(QUESTIONS)) {
      expect(PACK_IDS).toContain(pack);
      expect(list.length, pack).toBeGreaterThanOrEqual(30);
      total += list.length;
      for (const x of list) {
        expect(x.q.split('___').length, x.q).toBe(2);
        expect(x.a.length).toBeGreaterThan(0);
        expect(cleanText(x.a).length).toBeLessThanOrEqual(MAX_LEN);
        expect(norm(x.a), x.q).not.toBe('');
        expect((x.fakes || []).length, x.q).toBeGreaterThanOrEqual(2);
        for (const f of x.fakes) {
          expect(isRealAnswer(f, x), `house fake matches the answer: ${x.q} / ${f}`).toBe(false);
          expect(cleanText(f).length).toBeLessThanOrEqual(MAX_LEN);
        }
        expect(new Set(x.fakes.map(norm)).size, x.q).toBe(x.fakes.length);
        expect(seen.has(x.q), `duplicate question in ${pack}: ${x.q}`).toBe(false);
        seen.add(x.q);
      }
    }
    expect(total).toBeGreaterThanOrEqual(120);
    expect(packPool('mixed')).toHaveLength(total);
    expect(packPool('nope')).toHaveLength(total);
    expect(packPool('food')).toHaveLength(QUESTIONS.food.length);
  });
  it('a full game with the real engine and data runs start to finish', () => {
    const real = makeEngine();
    let s = real.init(P, { pack: 'mixed', rounds: 5, write: 45 });
    let t = 0;
    s = real.tick(s, t);
    for (let r = 0; r < 5; r++) {
      expect(s.phase).toBe('write');
      t = s.startedAt + 100;
      for (const p of P) s = real.reduce(s, fake(p.id, `Bluff ${p.id} ${r}`, t));
      expect(s.phase).toBe('vote');
      for (const p of P) {
        const own = s.opts.findIndex((o) => o.by.includes(p.id));
        s = real.reduce(s, vote(p.id, (own + 1) % s.opts.length, t));
      }
      expect(s.phase).toBe('reveal');
      s = real.tick(s, s.nextAt);
    }
    expect(s.phase).toBe('done');
    const v = real.publicView(s);
    expect(v.board).toHaveLength(3);
  });
});
