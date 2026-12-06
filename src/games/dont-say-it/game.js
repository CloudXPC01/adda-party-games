// Don't Say It: two teams, one describer per turn holds the phone. Describe the word without the banned words.
import { PACKS, poolFor } from './data.js';
import {
  makeTeams, turnInfo, totalTurns, roundOf, turnScore, skipsLeft, mvp, winner, parseCustom, drawCard,
} from './logic.js';
import { mountOnline } from './online.js';
import './style.css';

const TEAM = [
  { name: 'Team A', color: 'pink' },
  { name: 'Team B', color: 'sky' },
];

export function mount(root, ctx) {
  if (ctx.mode === 'online') return mountOnline(root, ctx);
  const { h, ui, sound, haptic } = ctx;
  const players = ctx.players;
  const turnSec = Number(ctx.options.time) || 60;
  const rounds = Number(ctx.options.rounds) || 5;
  const skipLimit = ctx.options.skips == null ? 3 : Number(ctx.options.skips);
  const packId = ctx.options.pack || 'mix';
  const packLabel = PACKS.find((p) => p.id === packId)?.label || 'All packs';
  const turns = totalTurns(rounds);

  let alive = true;
  let raf = 0;
  let wake = null;
  let phase = 'lineup'; // lineup | pass | play | results
  let teams = makeTeams(players);
  let scores = [0, 0];
  let stats = {};
  let turn = 0;
  let lastTurn = null; // { team, describer, results, pts }
  let used = ctx.store.get('used', []);
  if (!Array.isArray(used)) used = [];

  // ---------- cards ----------
  function pool() {
    const base = poolFor(packId);
    const custom = (ctx.customCards || []).filter((c) => c.kind === 'word').map((c) => parseCustom(c.text)).filter(Boolean);
    return base.concat(custom);
  }
  function nextCard() {
    const r = drawCard(pool(), used);
    used = r.used.slice(-600);
    ctx.store.set('used', used);
    return r.card;
  }

  // ---------- screen plumbing ----------
  let body = null;
  function show(el, sub) {
    body?.remove();
    body = el;
    root.replaceChildren(ctx.topbar("Don't Say It", { sub }), body);
  }

  async function lockWake() {
    try {
      if (navigator.wakeLock && !wake && document.visibilityState === 'visible') {
        wake = await navigator.wakeLock.request('screen');
        wake.addEventListener?.('release', () => { wake = null; });
      }
    } catch { wake = null; }
  }
  function unlockWake() { try { wake?.release?.(); } catch { /* ignore */ } wake = null; }
  function onVisible() { if (alive && phase === 'play' && document.visibilityState === 'visible') lockWake(); }
  document.addEventListener('visibilitychange', onVisible);

  // ---------- lineup ----------
  function teamBox(i) {
    return h(`div.stk.dsi-team.c-${TEAM[i].color}`, { style: { '--r': '0deg' } },
      h('div.print.dsi-team__name', TEAM[i].name),
      h('div.dsi-team__list', teams[i].map((p) => h('div.dsi-member', ui.playerChip(p, 32), h('span.dsi-member__name', p.name)))));
  }

  function lineupView() {
    phase = 'lineup';
    scores = [0, 0]; stats = {}; turn = 0; lastTurn = null;
    const el = h('div.scroll.dsi-lineup',
      ui.tape('Pick your sides', { rotate: -2 }),
      h('div.dsi-teams', teamBox(0), teamBox(1)),
      h('div.dsi-meta',
        h('span.pill', packLabel), h('span.pill', `${turnSec} s turns`), h('span.pill', `${rounds} rounds`),
        h('span.pill', skipLimit === 0 ? 'No skips' : skipLimit >= 99 ? 'Unlimited skips' : `${skipLimit} skips`)),
      ui.button('Reshuffle teams', () => { teams = makeTeams(players); lineupView(); }, { color: 'sky', block: true, sfx: 'shuffle' }),
      ui.button('Start game', () => passView(), { color: 'sun', size: 'xl', block: true, sfx: 'pop' }));
    show(el, `${players.length} players`);
  }

  // ---------- pass the phone ----------
  function scoreboard() {
    return h('div.dsi-board', [0, 1].map((i) => h(`div.stk.dsi-board__tile.c-${TEAM[i].color}`, { style: { '--r': '0deg' } },
      h('div.dsi-board__name', TEAM[i].name),
      h('div.print.dsi-board__pts', String(scores[i])))));
  }

  function summaryList(t) {
    if (!t) return null;
    const rows = t.results.length
      ? t.results.map((r) => h('div.dsi-sum', { class: `dsi-sum--${r.res}` },
        h('span.print.dsi-sum__mark', r.res === 'got' ? '+1' : r.res === 'buzz' ? '-1' : '0'),
        h('span.dsi-sum__word', r.word)))
      : [h('p.on-kraft', 'No words this turn.')];
    return h('div.dsi-summary',
      h('div.label.on-kraft', `${TEAM[t.team].name}, ${t.describer.name}: ${t.pts > 0 ? '+' : ''}${t.pts} this turn`),
      h('div.dsi-summary__list', rows));
  }

  function passView() {
    phase = 'pass';
    const { team, describer } = turnInfo(teams, turn);
    const el = h('div.scroll.dsi-pass',
      h('div.dsi-pass__who',
        h('div.label.on-kraft', 'Pass the phone to'),
        ui.playerChip(describer, 72),
        h('div.marker.dsi-pass__name', describer.name),
        h(`span.pill.dsi-teamtag.dsi-teamtag--${TEAM[team].color}`, `of ${TEAM[team].name}`),
        h('p.dsi-pass__tip', `Describe the word for ${TEAM[team].name} without saying the banned words. The other team watches for slips.`)),
      scoreboard(),
      summaryList(lastTurn),
      ui.button(`Start ${turnSec} s`, () => startTurn(), { color: 'sun', size: 'xl', block: true, sfx: 'pop' }));
    show(el, `Round ${roundOf(turn)} of ${rounds}`);
  }

  // ---------- play ----------
  let results = [];
  let skipsUsed = 0;
  let card = null;
  let endAt = 0;
  let lastSec = -1;
  let els = {};

  async function startTurn() {
    if (phase !== 'pass') return;
    phase = 'counting';
    await lockWake();
    await ui.countIn(3, { go: 'Go!' });
    if (!alive) return;
    results = []; skipsUsed = 0; lastSec = -1;
    playView();
    endAt = performance.now() + turnSec * 1000;
    loop();
  }

  function playView() {
    phase = 'play';
    const { team, describer } = turnInfo(teams, turn);
    els.time = h('div.print.dsi-time');
    els.bar = h('div.dsi-bar__fill');
    els.pts = h('div.pill.dsi-pts', '0 pts');
    els.word = h('div.print.dsi-word');
    els.banned = h('div.dsi-banned');
    els.card = h('div.paper.dsi-card',
      h('div.label', 'Describe this'),
      els.word,
      h('div.label.dsi-card__no', 'Do not say'),
      els.banned);
    els.got = ui.button('Got it', () => act('got'), { color: 'lime', size: 'xl', block: true, sfx: null });
    els.buzz = ui.button('Buzz!', () => act('buzz'), { color: 'pink', block: true, sub: 'said a banned word', sfx: null });
    els.skip = ui.button('Skip', () => act('skip'), { color: 'white', block: true, sfx: null });
    els.skip.classList.add('dsi-skip');
    const actions = h('div.dsi-actions',
      els.got,
      h('div.dsi-actions__row', els.buzz, els.skip));
    const el = h('div.stage.dsi-play',
      h('div.dsi-hud', h('div.dsi-hud__who', h('span.marker', describer.name), h('span.dsi-hud__team', TEAM[team].name)), els.time, els.pts),
      h('div.dsi-bar', els.bar),
      els.card,
      actions);
    show(el, `Round ${roundOf(turn)} of ${rounds}`);
    setCard();
    paintSkip();
  }

  function setCard(animate = false) {
    card = nextCard();
    els.word.textContent = card.word;
    els.word.classList.toggle('dsi-word--long', card.word.length > 14);
    els.banned.replaceChildren(...(card.banned.length
      ? card.banned.map((b) => h('span.stk.dsi-ban', { style: { '--r': '0deg' } }, b))
      : [h('span.dsi-ban-none', 'No banned words, just play fair')]));
    if (animate) els.card.animate([{ transform: 'scale(.92) rotate(-2deg)', opacity: 0 }, { transform: 'none', opacity: 1 }], { duration: 240, easing: 'cubic-bezier(.3,1.5,.5,1)' });
  }

  function paintSkip() {
    const left = skipsLeft(skipLimit, skipsUsed);
    const label = skipLimit >= 99 ? 'Skip' : `Skip (${left})`;
    els.skip.replaceChildren(h('span', label));
    els.skip.disabled = skipLimit < 99 && left <= 0;
  }

  function paintPts() {
    const p = turnScore(results);
    els.pts.textContent = `${p > 0 ? '+' : ''}${p} pts`;
  }

  function act(res) {
    if (phase !== 'play') return;
    if (res === 'skip' && skipLimit < 99 && skipsLeft(skipLimit, skipsUsed) <= 0) return;
    results.push({ word: card.word, res });
    if (res === 'got') { sound.play('correct', { volume: 0.9 }); haptic('success'); }
    else if (res === 'buzz') {
      sound.play('buzzer', { volume: 0.9 }); haptic('fail');
      els.card.classList.remove('dsi-card--buzz'); void els.card.offsetWidth; els.card.classList.add('dsi-card--buzz');
    } else { skipsUsed++; sound.play('whoosh', { volume: 0.6 }); haptic('tap'); }
    paintPts();
    paintSkip();
    setCard(res !== 'buzz');
  }

  function loop() {
    if (!alive || phase !== 'play') return;
    const remain = Math.max(0, endAt - performance.now());
    const sec = Math.ceil(remain / 1000);
    els.time.textContent = ui.fmtTime(sec);
    els.bar.style.transform = `scaleX(${remain / (turnSec * 1000)})`;
    if (sec !== lastSec) {
      lastSec = sec;
      if (sec <= 5 && sec > 0) { sound.play('tick', { volume: 0.7 }); els.bar.classList.add('dsi-bar__fill--low'); els.time.classList.add('dsi-time--low'); }
    }
    if (remain <= 0) { endTurn(); return; }
    raf = requestAnimationFrame(loop);
  }

  function endTurn() {
    if (phase !== 'play') return;
    phase = 'between';
    cancelAnimationFrame(raf);
    unlockWake();
    sound.play('buzzer', { volume: 0.9 }); haptic('heavy');
    const { team, describer } = turnInfo(teams, turn);
    const pts = turnScore(results);
    scores[team] += pts;
    const s = stats[describer.id] || { pts: 0, got: 0, buzz: 0 };
    s.pts += pts;
    s.got += results.filter((r) => r.res === 'got').length;
    s.buzz += results.filter((r) => r.res === 'buzz').length;
    stats[describer.id] = s;
    lastTurn = { team, describer, results, pts };
    turn++;
    // let the buzzer be heard before the screen changes
    timer = setTimeout(() => { if (!alive) return; if (turn >= turns) resultsView(); else passView(); }, 900);
  }
  let timer = 0;

  // ---------- results ----------
  function resultsView() {
    phase = 'results';
    const w = winner(scores);
    const best = mvp(stats);
    const bestPlayer = best ? players.find((p) => p.id === best.id) : null;
    const el = h('div.scroll.dsi-results',
      ui.tape(w < 0 ? 'Draw!' : `${TEAM[w].name} wins`, { size: 'clamp(1.5rem, 8vw, 2.2rem)', rotate: -2 }),
      scoreboard(),
      bestPlayer ? h('div.stk.c-sun.dsi-mvp', { style: { '--r': '0deg' } },
        ui.playerChip(bestPlayer, 48),
        h('div.dsi-mvp__txt', h('div.label', 'MVP describer'), h('div.marker.dsi-mvp__name', bestPlayer.name),
          h('div.dsi-mvp__sub', `${best.pts} pts, ${best.got} words got`))) : null,
      h('div.dsi-teams', teamBox(0), teamBox(1)),
      ui.button('Play again', () => lineupView(), { color: 'sun', size: 'xl', block: true }),
      ui.button('Done', () => ctx.exit(), { color: 'white', block: true }));
    show(el, 'Final');
    if (w >= 0) ctx.celebrate({ count: 70 });
  }

  lineupView();

  return () => {
    alive = false;
    cancelAnimationFrame(raf);
    clearTimeout(timer);
    document.removeEventListener('visibilitychange', onVisible);
    unlockWake();
    document.querySelectorAll('.curtain').forEach((c) => c.remove());
  };
}
