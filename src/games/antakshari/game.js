// Antakshari: two teams sing songs in a chain. The phone shows the letter, runs the clock and keeps score.
// No song audio at all (copyright): people sing it themselves.
import {
  LETTERS, isHard, makeTeams, turnInfo, randomLetter, resolveLetter, tickInterval, isOver, winner, topSinger,
} from './logic.js';
import './style.css';

const TEAM = [
  { name: 'Team A', color: 'pink' },
  { name: 'Team B', color: 'sky' },
];

export function mount(root, ctx) {
  const { h, ui, sound, haptic } = ctx;
  const players = ctx.players;
  const turnSec = Number(ctx.options.time) || 30;
  const perTeam = Number(ctx.options.rounds) || 0; // 0 = until someone taps finish
  const skipHard = ctx.options.hard !== 'any';

  let alive = true;
  let raf = 0;
  let timer = 0;
  let wake = null;
  let phase = 'lineup'; // lineup | pick | counting | play | between | results
  let teams = makeTeams(players);
  let scores = [0, 0];
  let songs = {};
  let turn = 0;
  let letter = null;
  let note = '';

  // ---------- plumbing ----------
  let body = null;
  function show(el, sub) {
    body?.remove();
    body = el;
    root.replaceChildren(ctx.topbar('Antakshari', { sub }), body);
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

  const progress = () => (perTeam ? `Song ${Math.min(turn + 1, perTeam * 2)} of ${perTeam * 2}` : `Song ${turn + 1}`);

  function scoreboard(active = -1) {
    return h('div.ak-board', [0, 1].map((i) => h(`div.stk.ak-board__tile.c-${TEAM[i].color}`, { class: i === active ? 'ak-board__tile--on' : '', style: { '--r': '0deg' } },
      h('div.ak-board__name', TEAM[i].name),
      h('div.print.ak-board__pts', String(scores[i])))));
  }

  // ---------- lineup ----------
  function teamBox(i) {
    return h(`div.stk.ak-team.c-${TEAM[i].color}`, { style: { '--r': '0deg' } },
      h('div.print.ak-team__name', TEAM[i].name),
      h('div.ak-team__list', teams[i].map((p) => h('div.ak-member', ui.playerChip(p, 32), h('span.ak-member__name', p.name)))));
  }

  function lineupView() {
    phase = 'lineup';
    scores = [0, 0]; songs = {}; turn = 0; letter = null; note = '';
    const el = h('div.scroll.ak-lineup',
      ui.tape('Pick your sides', { rotate: -2 }),
      h('div.ak-teams', teamBox(0), teamBox(1)),
      h('div.ak-meta',
        h('span.pill', `${turnSec} s per song`),
        h('span.pill', perTeam ? `${perTeam} songs each` : 'Until you finish'),
        h('span.pill', skipHard ? 'Hard letters skipped' : 'Every letter')),
      ui.button('Reshuffle teams', () => { teams = makeTeams(players); lineupView(); }, { color: 'sky', block: true, sfx: 'shuffle' }),
      ui.button('Start', () => pickView(), { color: 'sun', size: 'xl', block: true, sfx: 'pop' }));
    show(el, `${players.length} players`);
  }

  // ---------- pick the letter ----------
  function pickView() {
    phase = 'pick';
    const { team, singer } = turnInfo(teams, turn);
    const keys = {};
    const grid = h('div.ak-keys', LETTERS.map((l) => {
      const k = h('button.stk.press.ak-key', {
        type: 'button',
        class: isHard(l) && skipHard ? 'ak-key--hard' : '',
        'aria-pressed': 'false',
        'aria-label': `Letter ${l}`,
        onclick: () => choose(l, true),
      }, h('span.print', l));
      keys[l] = k;
      return k;
    }));
    const startBtn = ui.button('', () => startTurn(), { color: 'sun', size: 'xl', block: true, sfx: 'pop' });
    const prompt = h('p.ak-prompt');

    function paint() {
      for (const [l, k] of Object.entries(keys)) k.setAttribute('aria-pressed', l === letter ? 'true' : 'false');
      startBtn.disabled = !letter;
      startBtn.replaceChildren(h('span', letter ? `Start ${turnSec} s with ${letter}` : 'Pick a letter'));
      prompt.textContent = note || (turn === 0
        ? 'Tap a starting letter, or let the phone pick one.'
        : `${TEAM[team].name}: tap the last letter of the previous song.`);
    }
    function choose(l, fromTap) {
      const r = resolveLetter(l, skipHard);
      letter = r.letter;
      note = r.bumped ? `${l} is too hard. Switched to ${letter}.` : '';
      if (r.bumped) ui.toast(`${l} is hard, switched to ${letter}`, { color: 'sky' });
      if (fromTap) haptic('select');
      paint();
    }

    const el = h('div.scroll.ak-pick',
      scoreboard(team),
      h('div.ak-turn',
        ui.playerChip(singer, 40),
        h('div.ak-turn__txt',
          h('div.ak-turn__team.label.on-kraft', `${TEAM[team].name} to sing`),
          h('div.marker.ak-turn__name', singer.name))),
      prompt,
      grid,
      h('div.btn-row.ak-row',
        ui.button('Random letter', () => {
          letter = randomLetter({ skipHard, avoid: letter });
          note = '';
          sound.play('flip', { volume: 0.7 }); haptic('select');
          paint();
        }, { color: 'lilac', sfx: null }),
        ui.button('End game', async () => {
          if (await ui.confirm('End the game now?', 'The scores so far decide the winner.', { yes: 'End game', danger: true })) resultsView();
        }, { color: 'white' })),
      startBtn);
    show(el, progress());
    paint();
  }

  // ---------- play ----------
  let els = {};
  let endAt = 0;
  let nextTick = 0;
  let lastSec = -1;

  async function startTurn() {
    if (phase !== 'pick' || !letter) return;
    phase = 'counting';
    await lockWake();
    await ui.countIn(3, { go: 'Sing!' });
    if (!alive) return;
    playView();
    const now = performance.now();
    endAt = now + turnSec * 1000;
    nextTick = now + 1000;
    lastSec = -1;
    loop();
  }

  function playView() {
    phase = 'play';
    const { team, singer } = turnInfo(teams, turn);
    els.time = h('div.print.ak-time');
    els.bar = h('div.ak-bar__fill');
    els.letter = h('div.print.ak-letter', letter);
    const el = h('div.stage.ak-play',
      scoreboard(team),
      h('div.ak-hud', h('div.ak-hud__who', h('span.marker', singer.name), h('span.ak-hud__team', `${TEAM[team].name}, sing a song starting with`)), els.time),
      h('div.ak-bar', els.bar),
      h('div.paper.ak-card', els.letter),
      h('div.ak-actions',
        ui.button('Sang it!', () => finishTurn(true), { color: 'lime', size: 'xl', block: true, sfx: null }),
        ui.button('Out of time', () => finishTurn(false), { color: 'pink', block: true, sfx: null })));
    show(el, progress());
  }

  function loop() {
    if (!alive || phase !== 'play') return;
    const now = performance.now();
    const remain = Math.max(0, endAt - now);
    const sec = Math.ceil(remain / 1000);
    if (sec !== lastSec) {
      lastSec = sec;
      els.time.textContent = ui.fmtTime(sec);
      if (sec <= 5) { els.time.classList.add('ak-time--low'); els.bar.classList.add('ak-bar__fill--low'); }
    }
    els.bar.style.transform = `scaleX(${remain / (turnSec * 1000)})`;
    if (remain > 0 && now >= nextTick) {
      sound.play('tick', { volume: 0.55 });
      nextTick = now + tickInterval(remain, turnSec * 1000);
    }
    if (remain <= 0) { finishTurn(false, true); return; }
    raf = requestAnimationFrame(loop);
  }

  function finishTurn(sang, timedOut = false) {
    if (phase !== 'play') return;
    phase = 'between';
    cancelAnimationFrame(raf);
    unlockWake();
    const { team, singer } = turnInfo(teams, turn);
    if (sang) {
      scores[team] += 1;
      songs[singer.id] = (songs[singer.id] || 0) + 1;
      sound.play('correct', { volume: 0.9 }); haptic('success');
      letter = null; note = '';
    } else {
      if (timedOut) sound.play('buzzer', { volume: 0.9 }); else sound.play('wrong', { volume: 0.8 });
      haptic('heavy');
      note = `${TEAM[team].name} missed. Same letter ${letter} again, or pick another.`;
    }
    turn++;
    timer = setTimeout(() => {
      if (!alive) return;
      if (isOver(turn, perTeam)) resultsView(); else pickView();
    }, sang ? 500 : 900);
  }

  // ---------- results ----------
  function resultsView() {
    clearTimeout(timer);
    cancelAnimationFrame(raf);
    unlockWake();
    phase = 'results';
    const w = winner(scores);
    const best = topSinger(songs);
    const bestPlayer = best ? players.find((p) => p.id === best.id) : null;
    const el = h('div.scroll.ak-results',
      ui.tape(w < 0 ? 'Draw!' : `${TEAM[w].name} wins`, { size: 'clamp(1.5rem, 8vw, 2.2rem)', rotate: -2 }),
      scoreboard(w),
      bestPlayer ? h('div.stk.c-sun.ak-mvp', { style: { '--r': '0deg' } },
        ui.playerChip(bestPlayer, 48),
        h('div.ak-mvp__txt', h('div.label', 'Star singer'), h('div.marker.ak-mvp__name', bestPlayer.name),
          h('div.ak-mvp__sub', `${best.songs} ${best.songs === 1 ? 'song' : 'songs'} sung`))) : null,
      h('div.ak-teams', teamBox(0), teamBox(1)),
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
