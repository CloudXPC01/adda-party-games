// Mind Reader: a paper dial with a hidden zone. One phone, passed between clue-giver and guessers.
import { PAIRS } from './data.js';
import { score, zoneName, randomTarget, makeTeams, turnPlanner, leader } from './logic.js';
import { makeDial } from './dial.js';
import { mountOnline } from './online.js';
import './style.css';

const TEAM = [
  { name: 'Team A', color: 'pink', css: 'var(--pink)' },
  { name: 'Team B', color: 'sky', css: 'var(--sky)' },
];

export function mount(root, ctx) {
  if (ctx.mode === 'online') return mountOnline(root, ctx);
  const { h, ui, sound, haptic } = ctx;
  const players = ctx.players;
  const goal = Number(ctx.options.goal) || 10;
  const teams = makeTeams(players);
  const plan = turnPlanner(players, teams);
  let alive = true;
  let gen = 0;
  const timeouts = new Set();
  const later = (fn, ms) => { const t = setTimeout(() => { timeouts.delete(t); fn(); }, ms); timeouts.add(t); };
  let cleanups = [];

  const scores = {};
  const resetScores = () => { for (const k of Object.keys(scores)) delete scores[k]; if (teams) { scores[0] = 0; scores[1] = 0; } else players.forEach((p) => { scores[p.id] = 0; }); };
  resetScores();

  const body = h('div.stage');
  root.append(ctx.topbar('Mind Reader', { sub: `First to ${goal}` }), body);
  const screen = (...kids) => { cleanups.forEach((c) => c()); cleanups = []; body.replaceChildren(...kids.flat().filter(Boolean)); };
  const wait = (render) => new Promise((resolve) => render(resolve));
  const live = (g) => alive && g === gen;

  const ends = (pair) => h('div.mr-ends',
    h('div.stk.c-paper.mr-end', { style: { '--r': '-1deg' } }, h('span.label', '0'), h('span.print', pair[0])),
    h('div.stk.c-paper.mr-end', { style: { '--r': '1deg' } }, h('span.label', '100'), h('span.print', pair[1])));

  const dialBlock = (dial, pair) => h('div.mr-dialwrap', dial.el, ends(pair));
  const scroll = (...kids) => h('div.mr-scroll', ...kids);

  const who = (turn) => (teams ? `${TEAM[turn.team].name} · ` : '');
  function scoreStrip() {
    const items = teams
      ? teams.map((_, i) => h('span.stk.mr-chip', { class: `c-${TEAM[i].color}`, style: { '--r': `${i ? 1 : -1}deg` } }, h('span.label', TEAM[i].name), h('span.print', String(scores[i]))))
      : players.map((p) => h('span.stk.mr-chip.c-white', { style: { '--r': '0deg' } }, ui.playerChip(p, 22), h('span.print', String(scores[p.id]))));
    return h('div.mr-strip', items);
  }

  // ---------- game loop ----------
  const used = new Set(ctx.store.get('used', []));
  function pickPair() {
    let pool = PAIRS.map((_, i) => i).filter((i) => !used.has(i));
    if (!pool.length) { used.clear(); pool = PAIRS.map((_, i) => i); }
    const i = pool[Math.floor(Math.random() * pool.length)];
    used.add(i);
    ctx.store.set('used', [...used].slice(-140));
    const p = PAIRS[i];
    return Math.random() < 0.5 ? [p[0], p[1]] : [p[1], p[0]];
  }

  async function intro(g) {
    await wait((done) => screen(
      ui.tape(teams ? 'Two teams' : 'Everyone guesses', { size: 'var(--t-md)' }),
      scroll(teams
        ? teams.map((t, i) => h('div.stk.mr-team', { class: `c-${TEAM[i].color}`, style: { '--r': `${i ? 1 : -1}deg` } },
          h('div.print', TEAM[i].name), h('div.marker.mr-members', t.map((p) => p.name).join(', '))))
        : h('div.paper', h('p', 'Only 2 or 3 of you, so there are no teams. One person gives the clue, everyone else guesses in turn. Only guessers score.')),
        h('p.mr-note.on-kraft', `First to ${goal} points wins. Bullseye 4, close 3, edge 2.`)),
      ui.button('Start', done, { color: 'sun', size: 'xl', block: true, sfx: 'sticker' }),
    ));
    return live(g);
  }

  async function playRound(g, n) {
    const turn = plan(n);
    const pair = pickPair();
    const target = randomTarget();
    const giver = turn.giver;

    // 1. clue-giver peeks
    screen(h('div.mr-center', ui.tape(`${who(turn)}${giver.name} gives the clue`, { size: 'var(--t-md)' })));
    await ui.passPhone(giver, { note: 'Only the clue-giver looks. Everyone else, look away.', cta: `I'm ${giver.name}, show me` });
    if (!live(g)) return null;
    sound.play('flip', { volume: 0.6 });
    await wait((done) => {
      const dial = makeDial();
      dial.showZone(target);
      screen(
        h('div.marker.on-kraft.mr-banner', `${giver.name}, here is the spot`),
        scroll(dialBlock(dial, pair), h('div.paper.mr-tip', h('p', 'Say ONE clue out loud that points to the coloured zone. Don\'t use words from the two ends.'))),
        ui.button('Got it, hide', done, { color: 'sun', size: 'xl', block: true }),
      );
    });
    if (!live(g)) return null;
    sound.play('whoosh', { volume: 0.4 });

    // 2. guessers drag the needle
    const guesses = [];
    const seats = teams ? [{ label: TEAM[turn.team].name, color: TEAM[turn.team].css, id: `t${turn.team}`, name: TEAM[turn.team].name }] : turn.guessers.map((p) => ({ label: p.name, color: p.color || 'var(--white)', id: p.id, name: p.name }));
    for (const seat of seats) {
      const val = await wait((done) => {
        const dial = makeDial();
        dial.useNeedle(seat.color);
        let touched = false;
        const lock = ui.button('Lock it in', () => done(dial.value), { color: 'sun', size: 'xl', block: true, disabled: true });
        dial.enable(true, () => { if (!touched) { touched = true; lock.disabled = false; } });
        screen(
          ui.tape(teams ? `${seat.label}: drag the needle` : `${seat.label}: your guess`, { size: 'var(--t-md)' }),
          scroll(dialBlock(dial, pair), h('p.mr-note.on-kraft', teams ? `${giver.name} is the clue-giver. Talk it over, then drag.` : `${giver.name} gave the clue. Drag the needle to where you think the zone is.`)),
          lock,
        );
      });
      if (!live(g)) return null;
      sound.play('sticker', { volume: 0.6 });
      guesses.push({ seat, val, pts: score(target, val) });
    }

    // 3. reveal
    const best = Math.max(...guesses.map((x) => x.pts));
    if (teams) scores[turn.team] += guesses[0].pts;
    else guesses.forEach((x) => { scores[x.seat.id] += x.pts; });
    const lead = leader(scores, goal);

    await wait((done) => {
      const dial = makeDial();
      dial.showZone(target, true);
      dial.setNeedles(guesses.map((x) => ({ val: x.val, color: x.seat.color })));
      const rows = guesses.map((x) => h('div.mr-res', { class: x.pts ? '' : 'mr-res--miss' },
        h('span.marker', x.seat.name),
        h('span.stk.print.mr-pts', { class: x.pts === 4 ? 'c-sun' : x.pts ? 'c-lime' : 'c-pink', style: { '--r': '-2deg' } }, x.pts ? `+${x.pts}` : '0'),
        h('span.label', zoneName(x.pts))));
      screen(
        ui.tape(`${who(turn)}${giver.name}'s clue`, { size: 'var(--t-md)' }),
        scroll(dialBlock(dial, pair), h('div.mr-results', rows), scoreStrip()),
        ui.button(lead ? 'See results' : 'Next round', done, { color: 'sun', size: 'xl', block: true }),
      );
      later(() => {
        if (best === 4) { sound.play('correct', { volume: 0.8 }); haptic('success'); } else if (best) { sound.play('pop', { volume: 0.7 }); haptic('tap'); } else { sound.play('wrong', { volume: 0.7 }); haptic('fail'); }
      }, 350);
    });
    return { lead };
  }

  async function results(g, lead) {
    const winName = teams ? TEAM[Number(lead)].name : players.find((p) => p.id === lead)?.name;
    const rows = teams
      ? [0, 1].map((i) => h('div.mr-final', { class: String(i) === lead ? 'mr-final--win' : '' }, h('span.print', TEAM[i].name), h('span.mr-members', teams[i].map((p) => p.name).join(', ')), h('span.print', String(scores[i]))))
      : [...players].sort((a, b) => scores[b.id] - scores[a.id]).map((p) => h('div.mr-final', { class: p.id === lead ? 'mr-final--win' : '' }, ui.playerChip(p, 30), h('span.marker.mr-name', p.name), h('span.print', String(scores[p.id]))));
    ctx.celebrate({ count: 110 });
    return wait((done) => screen(
      scroll(
        h('div.stk.c-lilac.mr-head.stk--slap', { style: { '--r': '-1.5deg' } }, h('div.label', 'Mind reader'), h('div.print.mr-winner', `${winName} wins`)),
        h('div.mr-finals', rows)),
      ui.button('Play again', () => done('again'), { color: 'sun', size: 'xl', block: true }),
      ui.button('Done', () => ctx.exit(), { color: 'white', block: true }),
    ));
  }

  (async function run() {
    while (alive) {
      const g = ++gen;
      resetScores();
      if (!(await intro(g))) return;
      let n = 0; let lead = null;
      while (!lead) {
        const r = await playRound(g, n++);
        if (!r) return;
        lead = r.lead;
      }
      if (!live(g)) return;
      await results(g, lead);
    }
  }());

  return () => {
    alive = false; gen++;
    timeouts.forEach(clearTimeout); timeouts.clear();
    cleanups.forEach((c) => c());
    document.querySelectorAll('.curtain').forEach((c) => c.remove());
  };
}
