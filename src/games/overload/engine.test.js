import { describe, it, expect } from 'vitest';
import {
  engine, buildDeck, newRound, applyStrict, reduce, canPlay, botChoose, publicView, privateView,
  seatPlayers, normOpts, topCard, turnId, IllegalMove, DRAW_VALUE,
} from './engine.js';

const humans = (n) => Array.from({ length: n }, (_, i) => ({ id: `p${i}`, name: `P${i}`, color: '#fff' }));
const seat = (n, opts = {}) => seatPlayers(humans(n), normOpts(opts));
const round = (n, opts = {}, seed = 7) => newRound(seat(n, opts), opts, { seed });

let nextId = 1000;
const C = (c, k, n) => (n == null ? { id: nextId++, c, k } : { id: nextId++, c, k, n });

/** Build a controlled state: hands as given, top card, turn index. */
function rig(n, hands, { top = C('pink', 'num', 5), turn = 0, opts = {}, deck = null } = {}) {
  const s = round(n, opts);
  s.hands = {};
  hands.forEach((h, i) => { s.hands[`p${i}`] = h; });
  s.discard = [top];
  s.color = top.c === 'wild' ? 'pink' : top.c;
  s.turn = turn;
  s.phase = 'play';
  s.pending = null;
  s.lastCard = null;
  if (deck) s.deck = deck;
  return s;
}
const act = (s, from, type, payload = null, at = 0) => applyStrict(s, { from, type, payload, at });

describe('deck', () => {
  it('has 128 cards with the right mix', () => {
    const d = buildDeck();
    expect(d.length).toBe(128);
    expect(new Set(d.map((c) => c.id)).size).toBe(128);
    expect(d.filter((c) => c.c === 'wild').length).toBe(16);
    expect(d.filter((c) => c.c === 'pink').length).toBe(28);
    expect(d.filter((c) => c.k === 'w10').length).toBe(2);
    expect(d.filter((c) => c.k === 'num' && c.n === 7).length).toBe(8);
  });
  it('deals 7 each and starts on a number card, all 128 accounted for', () => {
    for (let seed = 1; seed < 40; seed++) {
      const s = newRound(seat(4), {}, { seed });
      expect(topCard(s).k).toBe('num');
      for (const p of s.players) expect(s.hands[p.id].length).toBe(7);
      expect(s.deck.length + s.discard.length + 28).toBe(128);
    }
  });
  it('is deterministic for a seed', () => {
    expect(JSON.stringify(newRound(seat(3), {}, { seed: 42 }))).toBe(JSON.stringify(newRound(seat(3), {}, { seed: 42 })));
  });
});

describe('matching', () => {
  it('matches colour, number and symbol; wilds anytime', () => {
    const s = rig(2, [[C('pink', 'num', 2), C('sky', 'num', 5), C('sky', 'num', 3), C('wild', 'wild'), C('sky', 'skip')], [C('sun', 'num', 1)]]);
    const [a, b, c, w, sk] = s.hands.p0;
    expect(canPlay(s, 'p0', a)).toBe(true);
    expect(canPlay(s, 'p0', b)).toBe(true);
    expect(canPlay(s, 'p0', c)).toBe(false);
    expect(canPlay(s, 'p0', w)).toBe(true);
    expect(canPlay(s, 'p0', sk)).toBe(false);
    expect(canPlay(s, 'p1', s.hands.p1[0])).toBe(false); // not their turn
  });
  it('rejects illegal plays without changing state', () => {
    const s = rig(2, [[C('sky', 'num', 3), C('sky', 'num', 4)], [C('sun', 'num', 1)]]);
    expect(() => act(s, 'p0', 'play', { cardId: s.hands.p0[0].id })).toThrow(IllegalMove);
    expect(reduce(s, { from: 'p0', type: 'play', payload: { cardId: s.hands.p0[0].id } })).toBe(s);
    expect(reduce(s, { from: 'p1', type: 'draw' })).toBe(s);
  });
  it('wild needs a colour and sets it', () => {
    const w = C('wild', 'wild');
    const s = rig(2, [[w, C('sky', 'num', 3)], [C('sun', 'num', 1), C('sun', 'num', 2)]]);
    expect(() => act(s, 'p0', 'play', { cardId: w.id })).toThrow(IllegalMove);
    const t = act(s, 'p0', 'play', { cardId: w.id, color: 'lime' });
    expect(t.color).toBe('lime');
    expect(turnId(t)).toBe('p1');
  });
});

describe('stacking', () => {
  it('allows equal or higher, refuses lower, ignores colour', () => {
    const d4 = C('pink', 'd4');
    const s0 = rig(3, [[d4, C('pink', 'num', 1)], [C('sky', 'd2'), C('lime', 'd4'), C('wild', 'wr4'), C('wild', 'w6'), C('sun', 'num', 9)], [C('sun', 'num', 1)]]);
    const s = act(s0, 'p0', 'play', { cardId: d4.id });
    expect(s.pending).toEqual({ total: 4, last: 4 });
    expect(turnId(s)).toBe('p1');
    const [d2, l4, wr4, w6, nine] = s.hands.p1;
    expect(canPlay(s, 'p1', d2)).toBe(false);
    expect(canPlay(s, 'p1', l4)).toBe(true);
    expect(canPlay(s, 'p1', wr4)).toBe(true);
    expect(canPlay(s, 'p1', w6)).toBe(true);
    expect(canPlay(s, 'p1', nine)).toBe(false);
    const t = act(s, 'p1', 'play', { cardId: l4.id });
    expect(t.pending).toEqual({ total: 8, last: 4 });
    expect(t.color).toBe('lime');
    expect(turnId(t)).toBe('p2');
  });
  it('value order is +2 < +4 = R+4 < +6 < +10', () => {
    expect(DRAW_VALUE.d2).toBeLessThan(DRAW_VALUE.d4);
    expect(DRAW_VALUE.d4).toBe(DRAW_VALUE.wr4);
    expect(DRAW_VALUE.wr4).toBeLessThan(DRAW_VALUE.w6);
    expect(DRAW_VALUE.w6).toBeLessThan(DRAW_VALUE.w10);
  });
  it('Wild Reverse +4 stack reverses and passes the total onward', () => {
    const d2 = C('pink', 'd2');
    const wr = C('wild', 'wr4');
    const s0 = rig(4, [[d2, C('pink', 'num', 1)], [wr, C('sky', 'num', 1)], [C('sun', 'num', 1)], [C('sun', 'num', 2)]]);
    const s1 = act(s0, 'p0', 'play', { cardId: d2.id });
    const s2 = act(s1, 'p1', 'play', { cardId: wr.id, color: 'sky' });
    expect(s2.dir).toBe(-1);
    expect(turnId(s2)).toBe('p0');
    expect(s2.pending.total).toBe(6);
  });
  it('taking the stack draws the whole total and ends the turn', () => {
    const d2 = C('pink', 'd2');
    const s0 = rig(3, [[d2, C('pink', 'num', 1)], [C('sky', 'num', 1)], [C('sun', 'num', 1)]]);
    const s1 = act(s0, 'p0', 'play', { cardId: d2.id });
    const s2 = act(s1, 'p1', 'take');
    expect(s2.hands.p1.length).toBe(3);
    expect(s2.pending).toBe(null);
    expect(turnId(s2)).toBe('p2');
  });
  it('with stacking off the next player draws at once and is skipped', () => {
    const d2 = C('pink', 'd2');
    const s0 = rig(3, [[d2, C('pink', 'num', 1)], [C('sky', 'd2')], [C('sun', 'num', 1)]], { opts: { stacking: false } });
    const s1 = act(s0, 'p0', 'play', { cardId: d2.id });
    expect(s1.pending).toBe(null);
    expect(s1.hands.p1.length).toBe(3);
    expect(turnId(s1)).toBe('p2');
  });
});

describe('action cards', () => {
  it('reverse with 2 players acts as skip', () => {
    const r = C('pink', 'rev');
    const s = act(rig(2, [[r, C('sky', 'num', 1)], [C('sun', 'num', 1)]]), 'p0', 'play', { cardId: r.id });
    expect(turnId(s)).toBe('p0');
  });
  it('reverse with 3 players flips direction', () => {
    const r = C('pink', 'rev');
    const s = act(rig(3, [[r, C('sky', 'num', 1)], [C('sun', 'num', 1)], [C('sun', 'num', 2)]]), 'p0', 'play', { cardId: r.id });
    expect(s.dir).toBe(-1);
    expect(turnId(s)).toBe('p2');
  });
  it('skip and skip all', () => {
    const sk = C('pink', 'skip');
    const sa = C('pink', 'skipall');
    const s = act(rig(3, [[sk, sa, C('sky', 'num', 1)], [C('sun', 'num', 1)], [C('sun', 'num', 2)]]), 'p0', 'play', { cardId: sk.id });
    expect(turnId(s)).toBe('p2');
    const s2 = act(rig(3, [[sa, C('sky', 'num', 1)], [C('sun', 'num', 1)], [C('sun', 'num', 2)]]), 'p0', 'play', { cardId: sa.id });
    expect(turnId(s2)).toBe('p0');
  });
  it('0 Spin passes every hand to the next player in direction', () => {
    const z = C('pink', 'num', 0);
    const a = [z, C('sky', 'num', 1)]; const b = [C('sun', 'num', 1), C('sun', 'num', 2)]; const c = [C('lime', 'num', 3), C('lime', 'num', 4), C('lime', 'num', 5)];
    const s0 = rig(3, [a, b, c]);
    const ids = (arr) => arr.map((x) => x.id).sort();
    const s = act(s0, 'p0', 'play', { cardId: z.id });
    expect(ids(s.hands.p1)).toEqual(ids([a[1]]));
    expect(ids(s.hands.p2)).toEqual(ids(b));
    expect(ids(s.hands.p0)).toEqual(ids(c));
  });
  it('7 Swap swaps hands with the chosen player and needs a target', () => {
    const seven = C('pink', 'num', 7);
    const b = [C('sun', 'num', 1)];
    const s0 = rig(3, [[seven, C('sky', 'num', 1), C('sky', 'num', 2)], [C('sun', 'num', 3), C('sun', 'num', 4)], b]);
    expect(() => act(s0, 'p0', 'play', { cardId: seven.id })).toThrow(IllegalMove);
    expect(() => act(s0, 'p0', 'play', { cardId: seven.id, target: 'p0' })).toThrow(IllegalMove);
    const s = act(s0, 'p0', 'play', { cardId: seven.id, target: 'p2' });
    expect(s.hands.p0.map((x) => x.id)).toEqual(b.map((x) => x.id));
    expect(s.hands.p2.length).toBe(2);
  });
  it('0/7 rule off makes them plain numbers', () => {
    const seven = C('pink', 'num', 7);
    const s0 = rig(2, [[seven, C('sky', 'num', 1)], [C('sun', 'num', 3)]], { opts: { zeroSeven: false } });
    const s = act(s0, 'p0', 'play', { cardId: seven.id });
    expect(s.hands.p0.length).toBe(1);
    expect(s.hands.p1.length).toBe(1);
  });
  it('Colour Dump discards every other card of that colour', () => {
    const dump = C('pink', 'dump');
    const s0 = rig(2, [[dump, C('pink', 'num', 1), C('pink', 'd2'), C('sky', 'num', 4)], [C('sun', 'num', 3)]]);
    const s = act(s0, 'p0', 'play', { cardId: dump.id });
    expect(s.hands.p0.map((x) => x.c)).toEqual(['sky']);
    expect(topCard(s).id).toBe(dump.id);
    expect(s.discard.length).toBe(4);
  });
  it('Colour Dump can win the round', () => {
    const dump = C('pink', 'dump');
    const s = act(rig(2, [[dump, C('pink', 'num', 1)], [C('sun', 'num', 3)]]), 'p0', 'play', { cardId: dump.id });
    expect(s.phase).toBe('over');
    expect(s.winner).toBe('p0');
  });
  it('Wild Roulette: next player flips until their colour, then is skipped', () => {
    const roul = C('wild', 'roul');
    const deck = [C('lime', 'num', 1), C('sky', 'num', 2), C('sun', 'num', 3), C('wild', 'wild')]; // pop order: wild, sun, sky, lime
    const s0 = rig(3, [[roul, C('sky', 'num', 1)], [C('sun', 'num', 1)], [C('sun', 'num', 2)]], { deck });
    const s1 = act(s0, 'p0', 'play', { cardId: roul.id });
    expect(s1.phase).toBe('roulette');
    expect(turnId(s1)).toBe('p1');
    expect(reduce(s1, { from: 'p1', type: 'draw' })).toBe(s1);
    const s2 = act(s1, 'p1', 'roulette', { color: 'sky' });
    expect(s2.hands.p1.length).toBe(4); // 1 + wild, sun, sky
    expect(s2.color).toBe('sky');
    expect(turnId(s2)).toBe('p2');
  });
});

describe('drawing', () => {
  it('draw-until-playable stops on a playable card and lets you play or keep it', () => {
    const deck = [C('pink', 'num', 9), C('sky', 'num', 1), C('sun', 'num', 2)];
    const s0 = rig(2, [[C('sky', 'num', 3)], [C('sun', 'num', 1)]], { deck });
    const s1 = act(s0, 'p0', 'draw');
    expect(s1.hands.p0.length).toBe(4);
    expect(s1.phase).toBe('drawn');
    expect(turnId(s1)).toBe('p0');
    const other = s1.hands.p0.find((c) => c.k === 'num' && c.n === 3);
    expect(() => act(s1, 'p0', 'play', { cardId: other.id })).toThrow(IllegalMove);
    const kept = act(s1, 'p0', 'keep');
    expect(turnId(kept)).toBe('p1');
    const played = act(s1, 'p0', 'play', { cardId: s1.drawnId });
    expect(topCard(played).n).toBe(9);
  });
  it('draw-1 mode draws only one', () => {
    const deck = [C('pink', 'num', 9), C('sky', 'num', 1), C('sun', 'num', 2)];
    const s1 = act(rig(2, [[C('sky', 'num', 3)], [C('sun', 'num', 1)]], { deck, opts: { drawUntil: false } }), 'p0', 'draw');
    expect(s1.hands.p0.length).toBe(2);
    expect(turnId(s1)).toBe('p1');
  });
  it('reshuffles the discard pile (minus the top) when the deck runs out', () => {
    const s0 = rig(2, [[C('sky', 'num', 3)], [C('sun', 'num', 1)]], { deck: [] });
    const under = [C('lime', 'num', 1), C('lime', 'num', 2), C('lime', 'num', 3)];
    const top = topCard(s0);
    s0.discard = [...under, top];
    const s1 = act(s0, 'p0', 'draw', null);
    expect(s1.discard.length).toBe(1);
    expect(topCard(s1).id).toBe(top.id);
    expect(s1.hands.p0.length + s1.deck.length).toBe(4);
    expect(s1.events.some((e) => e.t === 'shuffle')).toBe(true);
  });
});

describe('knockout', () => {
  it('knocks out at the limit and sends cards to the bottom of the deck', () => {
    const big = Array.from({ length: 23 }, (_, i) => C('sun', 'num', (i % 9) + 1));
    const w10 = C('wild', 'w10');
    const s0 = rig(3, [[w10, C('pink', 'num', 1)], big, [C('sun', 'num', 1)]], { deck: Array.from({ length: 30 }, () => C('lime', 'num', 4)) });
    const s1 = act(s0, 'p0', 'play', { cardId: w10.id, color: 'pink' });
    const s2 = act(s1, 'p1', 'take');
    expect(s2.out).toEqual(['p1']);
    expect(s2.hands.p1.length).toBe(0);
    expect(s2.deck[0].c).toBe('sun');
    expect(turnId(s2)).toBe('p2');
  });
  it('last player standing wins', () => {
    const big = Array.from({ length: 23 }, () => C('sun', 'num', 2));
    const w10 = C('wild', 'w10');
    const s0 = rig(2, [[w10, C('pink', 'num', 1)], big], { deck: Array.from({ length: 30 }, () => C('lime', 'num', 4)) });
    const s1 = act(act(s0, 'p0', 'play', { cardId: w10.id, color: 'pink' }), 'p1', 'take');
    expect(s1.phase).toBe('over');
    expect(s1.winner).toBe('p0');
    expect(s1.reason).toBe('standing');
  });
  it('knockout off never knocks out', () => {
    const big = Array.from({ length: 40 }, () => C('sun', 'num', 2));
    const w10 = C('wild', 'w10');
    const s0 = rig(2, [[w10, C('pink', 'num', 1)], big], { deck: Array.from({ length: 30 }, () => C('lime', 'num', 4)), opts: { knockout: 0 } });
    const s1 = act(act(s0, 'p0', 'play', { cardId: w10.id, color: 'pink' }), 'p1', 'take');
    expect(s1.out).toEqual([]);
    expect(s1.hands.p1.length).toBe(50);
  });
});

describe('last card', () => {
  const setup = () => {
    const a = C('pink', 'num', 1);
    return rig(3, [[a, C('pink', 'num', 2)], [C('sun', 'num', 1), C('sun', 'num', 2), C('sun', 'num', 5)], [C('sun', 'num', 3), C('sun', 'num', 4)]]);
  };
  it('opens a window; a catch inside it costs 2 cards', () => {
    const s0 = setup();
    const s1 = act(s0, 'p0', 'play', { cardId: s0.hands.p0[0].id }, 1000);
    expect(s1.lastCard.pid).toBe('p0');
    const s2 = act(s1, 'p2', 'catch', null, 2500);
    expect(s2.hands.p0.length).toBe(3);
    expect(s2.lastCard).toBe(null);
  });
  it('calling protects you; catching after the window fails', () => {
    const s0 = setup();
    const s1 = act(s0, 'p0', 'play', { cardId: s0.hands.p0[0].id }, 1000);
    const called = act(s1, 'p0', 'last', null, 1500);
    expect(() => act(called, 'p1', 'catch', null, 1600)).toThrow(IllegalMove);
    expect(() => act(s1, 'p1', 'catch', null, 5000)).toThrow(IllegalMove);
    expect(() => act(s1, 'p0', 'catch', null, 1200)).toThrow(IllegalMove);
  });
  it('the next player acting closes the window', () => {
    const s0 = setup();
    const s1 = act(s0, 'p0', 'play', { cardId: s0.hands.p0[0].id }, 1000);
    const s2 = act(s1, 'p1', 'play', { cardId: s1.hands.p1[0].id }, 1200);
    expect(s2.lastCard).toBe(null);
    expect(() => act(s2, 'p2', 'catch', null, 1300)).toThrow(IllegalMove);
  });
  it('tick expires the window', () => {
    const s0 = setup();
    const s1 = act(s0, 'p0', 'play', { cardId: s0.hands.p0[0].id }, 1000);
    expect(engine.tick(s1, 5000).lastCard).toBe(null);
  });
});

describe('win', () => {
  it('emptying your hand wins and counts a round win; again deals a new round', () => {
    const a = C('pink', 'num', 1);
    const s = act(rig(2, [[a], [C('sun', 'num', 1)]]), 'p0', 'play', { cardId: a.id });
    expect(s.phase).toBe('over');
    expect(s.winner).toBe('p0');
    expect(s.wins.p0).toBe(1);
    expect(s.standings.map((x) => x.id)).toEqual(['p0', 'p1']);
    const n = act(s, 'p1', 'again');
    expect(n.round).toBe(2);
    expect(n.wins.p0).toBe(1);
    expect(n.hands.p0.length).toBe(7);
  });
  it('only the host can deal again online', () => {
    const a = C('pink', 'num', 1);
    const s = act(rig(2, [[a], [C('sun', 'num', 1)]], { opts: { hostId: 'p0' } }), 'p0', 'play', { cardId: a.id });
    expect(() => act(s, 'p1', 'again')).toThrow(IllegalMove);
    expect(act(s, 'p0', 'again').round).toBe(2);
  });
});

describe('views', () => {
  it('are JSON-only and hide other hands', () => {
    const s = engine.init(humans(3), { seed: 3, bots: 1 });
    const pub = publicView(s);
    expect(JSON.parse(JSON.stringify(pub))).toEqual(pub);
    expect(pub.players.length).toBe(4);
    expect(JSON.stringify(pub)).not.toContain('"hands"');
    const mine = privateView(s, 'p0');
    expect(mine.hand.length).toBe(7);
    expect(JSON.stringify(s)).not.toContain('undefined');
  });
  it('caps seats at 6', () => {
    expect(seatPlayers(humans(5), normOpts({ bots: 3 })).length).toBe(6);
  });
});

describe('bots', () => {
  function playOut(seed, n, opts) {
    const bots = Array.from({ length: n }, (_, i) => ({ id: `b${i}`, name: `B${i}`, color: '#fff', bot: true }));
    let s = newRound(bots, opts, { seed });
    let steps = 0;
    let now = 0;
    while (s.phase !== 'over' && steps < 20000) {
      const pid = turnId(s);
      const d = JSON.parse(JSON.stringify(s));
      const a = botChoose(d, pid);
      now += 1000;
      const next = applyStrict(d, { ...a, from: pid, at: now }); // throws if illegal
      expect(next).not.toBe(d);
      s = next;
      // occasionally let a tick run (expiry + bot catches)
      if (steps % 3 === 0) s = engine.tick(s, now + 2600);
      const total = s.deck.length + s.discard.length + Object.values(s.hands).reduce((t, h) => t + h.length, 0);
      expect(total).toBe(128);
      steps++;
    }
    return { s, steps };
  }
  it('200 bot-only games finish with only legal moves', () => {
    const variants = [{}, { stacking: false }, { drawUntil: false }, { knockout: 30 }, { knockout: 0 }, { zeroSeven: false }];
    let finished = 0;
    for (let g = 0; g < 200; g++) {
      const { s } = playOut(g + 1, 2 + (g % 5), variants[g % variants.length]);
      expect(s.phase).toBe('over');
      expect(s.winner).toBeTruthy();
      finished++;
    }
    expect(finished).toBe(200);
  }, 120000);
  it('tick drives bots to the end of a round', () => {
    let s = engine.init(humans(0), { seed: 11, bots: 3 });
    let now = 0;
    for (let i = 0; i < 200000 && s.phase !== 'over'; i++) { now += 250; s = engine.tick(s, now); }
    expect(s.phase).toBe('over');
  }, 60000);
  it('prefers stacking when attacked', () => {
    const d2 = C('pink', 'd2');
    const s0 = rig(3, [[d2, C('pink', 'num', 1)], [C('sky', 'd4'), C('sky', 'num', 1)], [C('sun', 'num', 1)]]);
    const s1 = act(s0, 'p0', 'play', { cardId: d2.id });
    const a = botChoose(JSON.parse(JSON.stringify(s1)), 'p1');
    expect(a.type).toBe('play');
  });
});

describe('init validation', () => {
  it('fewer than 2 seats is invalid', () => {
    const s = engine.init(humans(1), { bots: 0 });
    expect(s.phase).toBe('invalid');
    expect(engine.init(humans(1), { bots: 1 }).phase).toBe('play');
  });
});
