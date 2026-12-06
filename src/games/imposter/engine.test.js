import { describe, it, expect } from 'vitest';
import { init, reduce, tick, publicView, privateView, imposterCount, norm, topVoted, VOTE_MS } from './engine.js';

const mk = (n) => Array.from({ length: n }, (_, i) => ({ id: `p${i}`, name: `P${i}` }));
const act = (state, from, type, payload, at = 1000) => reduce(state, { from, type, payload, at });
const readyAll = (s) => s.players.reduce((st, p) => act(st, p.id, 'ready'), s);

describe('imposter engine', () => {
  it('limits imposters: 2 only with 6+ players', () => {
    expect(imposterCount(5, 2)).toBe(1);
    expect(imposterCount(6, 2)).toBe(2);
    expect(imposterCount(8, 1)).toBe(1);
    expect(init(mk(4), { imposters: 2 }).imposters).toHaveLength(1);
    expect(init(mk(7), { imposters: 2 }).imposters).toHaveLength(2);
  });

  it('private view: crew sees word, imposter does not', () => {
    const s = init(mk(5), { hint: true });
    for (const p of s.players) {
      const v = privateView(s, p.id);
      if (s.imposters.includes(p.id)) { expect(v.word).toBeNull(); expect(v.role).toBe('imposter'); expect(v.category).toBe(s.category); }
      else expect(v.word).toBe(s.word);
    }
  });

  it('hint off hides the category from the imposter and the public view', () => {
    const s = init(mk(4), { hint: false });
    const imp = privateView(s, s.imposters[0]);
    expect(imp.category).toBeNull();
    expect(publicView(s).category).toBeNull();
  });

  it('public view never leaks the word before the result', () => {
    let s = init(mk(4));
    expect(JSON.stringify(publicView(s))).not.toContain(s.word);
    s = readyAll(s);
    expect(s.phase).toBe('talk');
    expect(publicView(s).word).toBeUndefined();
    expect(publicView(s).imposters).toBeUndefined();
  });

  it('moves to talk only when everyone is ready, timer from action time', () => {
    let s = init(mk(3), { minutes: 2 });
    s = act(s, 'p0', 'ready'); s = act(s, 'p1', 'ready');
    expect(s.phase).toBe('reveal');
    s = act(s, 'p2', 'ready', null, 5000);
    expect(s.phase).toBe('talk');
    expect(s.talkEndsAt).toBe(5000 + 120000);
  });

  it('timer end moves to vote via tick', () => {
    let s = readyAll(init(mk(3)));
    expect(tick(s, s.talkEndsAt - 1)).toBe(s);
    const v = tick(s, s.talkEndsAt + 5);
    expect(v.phase).toBe('vote');
    expect(v.voteEndsAt).toBe(s.talkEndsAt + 5 + VOTE_MS);
  });

  it('majority call for vote', () => {
    let s = readyAll(init(mk(4)));
    s = act(s, 'p1', 'callVote'); s = act(s, 'p2', 'callVote');
    expect(s.phase).toBe('talk');
    s = act(s, 'p3', 'callVote');
    expect(s.phase).toBe('vote');
  });

  it('ignores self votes and double votes', () => {
    let s = readyAll(init(mk(3)));
    s = act(s, 'p0', 'forceVote');
    expect(s.phase).toBe('vote');
    expect(act(s, 'p1', 'vote', { target: 'p1' })).toBe(s);
    s = act(s, 'p1', 'vote', { target: 'p2' });
    expect(act(s, 'p1', 'vote', { target: 'p0' })).toBe(s);
  });

  function toVote(players = mk(4), opts = {}) {
    let s = init(players, opts);
    s = readyAll(s);
    return act(s, 'p0', 'forceVote');
  }
  const voteAll = (s, targetFor) => s.players.reduce((st, p) => {
    const t = targetFor(p.id);
    return t && t !== p.id ? act(st, p.id, 'vote', { target: t }) : st;
  }, s);

  it('wrong person voted out: imposter wins', () => {
    let s = toVote();
    const crew = s.players.find((p) => !s.imposters.includes(p.id)).id;
    s = voteAll(s, (id) => (id === crew ? s.imposters[0] : crew));
    expect(s.phase).toBe('result');
    expect(s.result.imposterWin).toBe(true);
    expect(s.result.reason).toBe('wrong');
  });

  it('tie: nobody caught, imposter wins', () => {
    let s = toVote(mk(4));
    // p0->p1, p1->p0, p2->p1? make 2-2 tie: p0->p1, p1->p0, p2->p0... craft explicit
    s = act(s, 'p0', 'vote', { target: 'p1' });
    s = act(s, 'p1', 'vote', { target: 'p0' });
    s = act(s, 'p2', 'vote', { target: 'p0' });
    s = act(s, 'p3', 'vote', { target: 'p1' });
    expect(s.result.reason).toBe('tie');
    expect(s.result.imposterWin).toBe(true);
  });

  it('caught imposter gets a guess: right steals, wrong loses', () => {
    const base = toVote();
    const imp = base.imposters[0];
    const caughtState = voteAll(base, (id) => (id === imp ? base.players.find((p) => p.id !== imp).id : imp));
    expect(caughtState.phase).toBe('guess');
    expect(caughtState.caught).toBe(imp);
    expect(publicView(caughtState).word).toBeUndefined();
    expect(publicView(caughtState).guessChoices).toContain(base.word);
    // only the caught imposter can guess
    const other = caughtState.players.find((p) => p.id !== imp).id;
    expect(act(caughtState, other, 'guess', { text: base.word })).toBe(caughtState);
    const right = act(caughtState, imp, 'guess', { text: ` ${base.word.toUpperCase()}! ` });
    expect(right.result.imposterWin).toBe(true);
    expect(right.result.reason).toBe('stolen');
    const wrong = act(caughtState, imp, 'guess', { text: 'definitely not it' });
    expect(wrong.result.imposterWin).toBe(false);
    expect(publicView(wrong).word).toBe(base.word);
  });

  it('group decides picks directly', () => {
    let s = toVote();
    s = act(s, 'p0', 'decide', { target: s.imposters[0] });
    expect(s.phase).toBe('guess');
  });

  it('vote timeout resolves with the votes cast', () => {
    let s = toVote();
    s = act(s, 'p0', 'vote', { target: s.imposters[0] === 'p0' ? 'p1' : s.imposters[0] });
    const done = tick(s, s.voteEndsAt + 1);
    expect(['guess', 'result']).toContain(done.phase);
  });

  it('play again keeps players, new word, avoids used words', () => {
    let s = toVote();
    s = act(s, 'p0', 'decide', { target: 'p1' });
    if (s.phase === 'guess') s = act(s, s.caught, 'guess', { text: 'nope' });
    expect(s.phase).toBe('result');
    expect(act(s, 'p1', 'again')).toBe(s);
    const n = act(s, 'p0', 'again');
    expect(n.phase).toBe('reveal');
    expect(n.round).toBe(2);
    expect(n.used).toHaveLength(2);
    expect(n.players).toHaveLength(4);
  });

  it('helpers', () => {
    expect(norm('Pav  Bhaji!')).toBe('pavbhaji');
    expect(topVoted({ a: 'x', b: 'x', c: 'y' })).toBe('x');
    expect(topVoted({ a: 'x', b: 'y' })).toBeNull();
  });
});
