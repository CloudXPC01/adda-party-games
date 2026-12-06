import { describe, it, expect } from 'vitest';
import { makeEngine, COUNT_MS, MIN_PLAYERS } from './engine.js';

const pool = () => [
  { word: 'Alpha', banned: ['a1'] }, { word: 'Beta', banned: ['b1'] }, { word: 'Gamma', banned: [] },
  { word: 'Delta', banned: ['d1'] }, { word: 'Eps', banned: ['e1'] }, { word: 'Zeta', banned: ['z1'] },
];
const players = (n) => Array.from({ length: n }, (_, i) => ({ id: `p${i}`, name: `P${i}`, color: '#fff' }));
const eng = () => makeEngine({ getPool: pool, rng: () => 0.5 });
const A = (from, type, payload, at) => ({ from, type, payload, at });

function startGame(n = 4, opts = {}) {
  const e = eng();
  let s = e.init(players(n), { hostId: 'p0', time: 60, rounds: 2, skips: 1, ...opts });
  s = e.reduce(s, A('p0', 'start', null, 1000));
  s = e.tick(s, 1000 + COUNT_MS);
  return { e, s };
}
const who = (e, s) => { const p = e.publicView(s); return { describer: p.describer, team: p.team, opp: s.teams[1 - p.team] }; };

describe('dont say it engine', () => {
  it('only the host starts, and needs 4 players', () => {
    const e = eng();
    let s = e.init(players(3), { hostId: 'p0' });
    expect(e.reduce(s, A('p0', 'start', null, 1)).phase).toBe('lobby');
    s = e.init(players(4), { hostId: 'p0' });
    expect(e.reduce(s, A('p1', 'start', null, 1)).phase).toBe('lobby');
    expect(e.reduce(s, A('p0', 'start', null, 1)).phase).toBe('count');
    expect(MIN_PLAYERS).toBe(4);
  });

  it('host can reshuffle in the lobby, others cannot', () => {
    const e = makeEngine({ getPool: pool });
    const s = e.init(players(6), { hostId: 'p0' });
    expect(e.reduce(s, A('p2', 'shuffle', null, 1))).toBe(s);
    const t = e.reduce(s, A('p0', 'shuffle', null, 1));
    expect(t.teams[0].length + t.teams[1].length).toBe(6);
  });

  it('privateView gives the card to the describer and the opposing team only', () => {
    const { e, s } = startGame(6);
    const { describer, opp } = who(e, s);
    expect(e.privateView(s, describer).role).toBe('describer');
    expect(e.privateView(s, describer).word).toBeTruthy();
    for (const id of opp) expect(e.privateView(s, id).role).toBe('buzzer');
    const mates = s.teams[e.publicView(s).team].filter((id) => id !== describer);
    for (const id of mates) expect(e.privateView(s, id)).toBeNull();
    expect(JSON.stringify(e.publicView(s))).not.toContain(s.card.word);
  });

  it('no card before the countdown ends', () => {
    const e = eng();
    let s = e.init(players(4), { hostId: 'p0' });
    s = e.reduce(s, A('p0', 'start', null, 1000));
    expect(s.phase).toBe('count');
    expect(e.privateView(s, who(e, s).describer)).toBeNull();
    s = e.tick(s, 1000 + COUNT_MS - 1);
    expect(s.phase).toBe('count');
    s = e.tick(s, 1000 + COUNT_MS);
    expect(s.phase).toBe('play');
  });

  it('got +1, skip free and limited, buzz only by opponents', () => {
    const { e, s: s0 } = startGame(4);
    let s = s0;
    const { describer, opp } = who(e, s);
    const t = 5000;
    const n1 = s.cardN;
    expect(e.reduce(s, A(opp[0], 'got', { n: n1 }, t))).toBe(s);
    expect(e.reduce(s, A(describer, 'buzz', { n: n1 }, t))).toBe(s);
    s = e.reduce(s, A(describer, 'got', { n: n1 }, t));
    expect(e.publicView(s).pts).toBe(1);
    s = e.reduce(s, A(describer, 'skip', { n: s.cardN }, t));
    expect(s.skipsUsed).toBe(1);
    expect(e.reduce(s, A(describer, 'skip', { n: s.cardN }, t))).toBe(s);
    s = e.reduce(s, A(opp[0], 'buzz', { n: s.cardN }, t));
    expect(e.publicView(s).pts).toBe(0);
    expect(s.results.map((r) => r.res)).toEqual(['got', 'skip', 'buzz']);
  });

  it('several buzzes on the same card count once', () => {
    const { e, s: s0 } = startGame(6);
    let s = s0;
    const { opp } = who(e, s);
    const n = s.cardN;
    s = e.reduce(s, A(opp[0], 'buzz', { n }, 5000));
    const after = s;
    s = e.reduce(s, A(opp[1], 'buzz', { n }, 5001));
    s = e.reduce(s, A(opp[0], 'buzz', { n }, 5002));
    expect(s).toBe(after);
    expect(s.results.filter((r) => r.res === 'buzz').length).toBe(1);
  });

  it('ignores actions outside the turn window', () => {
    const { e, s } = startGame(4);
    const { describer } = who(e, s);
    expect(e.reduce(s, A(describer, 'got', { n: s.cardN }, s.startedAt - 1))).toBe(s);
    expect(e.reduce(s, A(describer, 'got', { n: s.cardN }, s.endsAt + 1000))).toBe(s);
    expect(e.reduce(s, A(describer, 'got', { n: s.cardN }, s.endsAt + 100)).results.length).toBe(1);
  });

  it('ends the turn on the timer, scores the team, then runs between -> next describer', () => {
    const { e, s: s0 } = startGame(4);
    let s = s0;
    const first = who(e, s);
    s = e.reduce(s, A(first.describer, 'got', { n: s.cardN }, 5000));
    const end = s.endsAt;
    s = e.tick(s, end);
    expect(s.phase).toBe('between');
    expect(s.scores[first.team]).toBe(1);
    expect(e.publicView(s).team).toBe(1 - first.team);
    expect(e.publicView(s).last.results.length).toBe(1);
    expect(s.nextAt).toBeGreaterThan(end - 1);
    expect(e.tick(s, s.nextAt - 1).phase).toBe('between');
    expect(e.tick(s, s.nextAt).phase).toBe('count');
  });

  it('describer or host can start the next turn early, others cannot', () => {
    const { e, s: s0 } = startGame(4);
    const s = e.tick(s0, s0.endsAt);
    const next = e.publicView(s).describer;
    const other = s.pl.map((p) => p.id).find((id) => id !== next && id !== 'p0');
    expect(e.reduce(s, A(other, 'begin', null, 99999))).toBe(s);
    expect(e.reduce(s, A(next, 'begin', null, 99999)).phase).toBe('count');
    expect(e.reduce(s, A('p0', 'begin', null, 99999)).phase).toBe('count');
  });

  it('plays all turns, rotates describers fairly, finishes with mvp and winner', () => {
    const { e, s: s0 } = startGame(5);
    let s = s0;
    const seen = [];
    for (let k = 0; k < 4; k++) {
      const d = e.publicView(s).describer;
      seen.push(d);
      s = e.reduce(s, A(d, 'got', { n: s.cardN }, s.startedAt + 100));
      s = e.tick(s, s.endsAt);
      if (s.phase === 'between') { s = e.tick(s, s.nextAt); s = e.tick(s, s.startedAt); }
    }
    expect(s.phase).toBe('done');
    expect(new Set(seen).size).toBe(4);
    const v = e.publicView(s);
    expect(v.winner).toBeGreaterThanOrEqual(-1);
    expect(v.mvp.pts).toBe(1);
    expect(e.privateView(s, 'p0')).toBeNull();
  });

  it('an id that is not in the game gets nothing and cannot act', () => {
    const { e, s } = startGame(4);
    expect(e.privateView(s, 'ghost')).toBeNull();
    expect(e.reduce(s, A('ghost', 'buzz', { n: s.cardN }, 5000))).toBe(s);
  });
});
