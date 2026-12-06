// Mind Reader, own phones. The host's phone runs engine.js; everyone renders the public view.
// The clue-giver gets the hidden target in their private view only. In teams the guessing needle is shared and live.
import { makeDial } from './dial.js';
import { onlineEngine } from './engine.js';
import { zoneName } from './logic.js';
import './style.css';

const TEAM = [
  { name: 'Team A', color: 'pink', css: 'var(--pink)', key: 't0' },
  { name: 'Team B', color: 'sky', css: 'var(--sky)', key: 't1' },
];
const NEEDLE_MS = 120;

export function mountOnline(root, ctx) {
  const { h, ui, sound, haptic } = ctx;
  const meId = ctx.me;
  const now = () => ctx.room.now();
  const goal = Number(ctx.options.goal) || 10;

  let alive = true;
  let pub = null;
  let mine = null;
  let cur = null;
  let doneHandled = false;
  let stopHost = null;
  const offs = [];
  const timeouts = new Set();
  const later = (fn, ms) => { const t = setTimeout(() => { timeouts.delete(t); if (alive) fn(); }, ms); timeouts.add(t); return t; };

  const body = h('div.stage');
  const finishBtn = ui.roundButton('check', finishEarly, { label: 'Finish game', color: 'white' });
  const bar = ctx.topbar('Mind Reader', { sub: 'Online', right: ctx.isHost ? finishBtn : null });
  root.append(bar, body);
  const setSub = (text) => { const t = bar.querySelector('small'); if (t && t.textContent !== text) t.textContent = text; };

  // ---------- plumbing ----------
  const startHost = () => { stopHost = ctx.runHost(onlineEngine, { options: { ...ctx.options, goal, hostId: ctx.me } }); };
  const act = (type, payload) => ctx.room.send(type, payload || null);
  if (ctx.isHost) startHost();
  offs.push(ctx.room.onState((p) => { pub = p || null; update(); }));
  offs.push(ctx.room.onPriv((m) => { mine = m || null; cur?.patch?.(); }));

  const loop = setInterval(() => {
    if (!alive) return;
    if (pub && keyNow() !== cur?.key) update();
    cur?.tick?.();
  }, 200);

  const players = () => (pub && pub.players) || [];
  const inGame = () => !pub || players().some((p) => p.id === meId);
  const byId = (id) => players().find((p) => p.id === id);
  const teams = () => (pub && pub.teams) || null;
  const nameOf = (id) => byId(id)?.name || 'Someone';

  async function finishEarly() {
    if (!pub || pub.phase === 'done') return;
    if (await ui.confirm('Finish the game?', 'Whoever has the most points wins.', { yes: 'Finish' })) act('finish');
  }

  function keyNow() {
    if (!pub) return 'wait';
    if (pub.phase === 'intro') return 'i';
    if (pub.phase === 'clue') return `c${pub.round}`;
    if (pub.phase === 'guess') return `g${pub.round}`;
    if (pub.phase === 'reveal') return `r${pub.round}`;
    return 'done';
  }
  function update() {
    if (!alive) return;
    const key = keyNow();
    if (!cur || cur.key !== key) {
      cur?.destroy?.();
      if (key !== 'done') doneHandled = false;
      cur = build(key);
      body.replaceChildren(cur.el);
      if (!pub) setSub('Online');
      else if (pub.phase === 'intro') setSub(`First to ${pub.goal}`);
      else if (pub.phase === 'done') setSub('Results');
      else setSub(`Turn ${pub.round + 1} · first to ${pub.goal}`);
      cur.enter?.();
    }
    cur.patch?.();
  }
  function build(key) {
    if (key === 'wait') return { key, el: h('div.mr-center', h('div.stk.c-lilac.mr-wait.stk--slap', { style: { '--r': '-2deg' } }, h('span.print', 'Drawing the dial…'))) };
    if (key === 'i') return buildIntro();
    if (key[0] === 'c') return buildClue();
    if (key[0] === 'g') return buildGuess();
    if (key[0] === 'r') return buildReveal();
    return buildDone();
  }

  // ---------- bits ----------
  const scroll = (...kids) => h('div.mr-scroll', ...kids);
  const ends = (pair) => h('div.mr-ends',
    h('div.stk.c-paper.mr-end', { style: { '--r': '-1deg' } }, h('span.label', '0'), h('span.print', pair[0])),
    h('div.stk.c-paper.mr-end', { style: { '--r': '1deg' } }, h('span.label', '100'), h('span.print', pair[1])));
  const dialBlock = (dial, pair) => h('div.mr-dialwrap', dial.el, ends(pair || ['', '']));
  const teamOf = (id) => { const t = teams(); return t ? t.findIndex((ids) => ids.includes(id)) : -1; };
  const whoLabel = () => (pub.team != null ? `${TEAM[pub.team].name} · ` : '');
  const seatName = (seat) => (seat === 't' ? TEAM[pub.team].name : nameOf(seat));
  const seatColor = (seat) => (seat === 't' ? TEAM[pub.team].css : (byId(seat)?.color || 'var(--white)'));
  const myTeamColor = () => (pub.team != null ? TEAM[pub.team].css : (byId(meId)?.color || 'var(--white)'));
  const watching = () => h('p.mr-note.on-kraft.mr-watch', 'You joined late. Watching this one.');

  function scoreStrip() {
    const sc = pub.scores || {};
    const items = teams()
      ? TEAM.map((t, i) => h('span.stk.mr-chip', { class: `c-${t.color}`, style: { '--r': `${i ? 1 : -1}deg` } }, h('span.label', t.name), h('span.print', String(sc[t.key] || 0))))
      : players().map((p) => h('span.stk.mr-chip.c-white', { style: { '--r': '0deg' } }, ui.playerChip(p, 22), h('span.print', String(sc[p.id] || 0))));
    return h('div.mr-strip', items);
  }
  const hostSkip = () => (ctx.isHost
    ? h('div.mr-row', ui.button('Skip this turn', () => { sound.play('flip', { volume: 0.5 }); act('skip'); }, { color: 'paper', size: 'sm', sfx: null }))
    : null);

  // ---------- intro ----------
  function buildIntro() {
    const t = teams();
    const startBtn = ctx.isHost
      ? ui.button('Start', () => act('start'), { color: 'sun', size: 'xl', block: true, sfx: 'sticker' })
      : ui.button('Waiting for host', null, { color: 'sun', size: 'xl', block: true, disabled: true, sfx: null });
    return {
      key: 'i',
      el: h('div.mr-play',
        ui.tape(t ? 'Two teams' : 'Everyone guesses', { size: 'var(--t-md)' }),
        scroll(t
          ? t.map((ids, i) => h('div.stk.mr-team', { class: `c-${TEAM[i].color}`, style: { '--r': `${i ? 1 : -1}deg` } },
            h('div.print', TEAM[i].name),
            h('div.marker.mr-members', ids.map((id) => (id === meId ? `${nameOf(id)} (you)` : nameOf(id))).join(', '))))
          : h('div.paper', h('p', 'Only 2 or 3 of you, so there are no teams. One person gives the clue, everyone else guesses on their own phone. Only guessers score.')),
        h('p.mr-note.on-kraft', `First to ${pub.goal} points wins. Bullseye 4, close 3, edge 2.`),
        inGame() ? null : watching()),
        startBtn),
    };
  }

  // ---------- clue ----------
  function buildClue() {
    const iAmGiver = pub.giverId === meId;
    const dial = makeDial();
    let shownTarget = null;
    let sent = false;
    const input = h('input.input.mr-input', { type: 'text', maxLength: 60, placeholder: 'One clue, a few words', autocomplete: 'off', 'aria-label': 'Your clue' });
    const send = () => {
      const text = input.value.trim();
      if (sent || !text) return;
      sent = true; sendBtn.disabled = true; input.disabled = true;
      sound.play('sticker', { volume: 0.6 });
      act('clue', { text });
    };
    const sendBtn = ui.button('Send clue', send, { color: 'sun', size: 'xl', block: true, disabled: true, sfx: null });
    input.addEventListener('input', () => { sendBtn.disabled = sent || !input.value.trim(); });
    input.addEventListener('keydown', (e) => { if (e.key === 'Enter') { e.preventDefault(); send(); } });
    const status = h('p.mr-note.on-kraft', { 'aria-live': 'polite' });

    function patch() {
      if (iAmGiver && mine && typeof mine.target === 'number' && shownTarget !== mine.target) {
        shownTarget = mine.target; dial.showZone(mine.target, true);
      }
      if (!iAmGiver) {
        status.textContent = !inGame() ? 'You joined late. Watching this one.'
          : `${nameOf(pub.giverId)} is thinking of a clue. Don't peek.`;
      } else status.textContent = shownTarget == null ? 'Finding the spot…' : '';
    }

    const tip = h('div.paper.mr-tip', h('p', 'Type ONE clue that points to the coloured zone. Don\'t use words from the two ends.'));
    return {
      key: keyNow(), patch,
      el: h('div.mr-play',
        iAmGiver
          ? h('div.marker.on-kraft.mr-banner', `${nameOf(meId)}, here is the spot`)
          : ui.tape(`${whoLabel()}${nameOf(pub.giverId)} gives the clue`, { size: 'var(--t-md)' }),
        scroll(dialBlock(dial, pub.pair), iAmGiver ? tip : null, status, hostSkip()),
        iAmGiver ? h('div.mr-clue-form', input, sendBtn) : null),
      enter() { if (iAmGiver) { sound.play('flip', { volume: 0.6 }); later(() => input.focus?.(), 400); } },
    };
  }

  // ---------- guess ----------
  function buildGuess() {
    const isTeams = pub.team != null;
    const iAmGiver = pub.giverId === meId;
    const iGuess = !iAmGiver && inGame() && (pub.guesserIds || []).includes(meId);
    const dial = makeDial();
    let shownTarget = null;
    let touched = false;
    let lockedLocal = false;
    let lastSent = -1e9;
    let lastMove = -1e9;
    let pending = null;
    const pnow = () => performance.now();

    dial.useNeedle(isTeams ? TEAM[pub.team].css : (byId(meId)?.color || 'var(--white)'), isTeams ? (pub.needle ?? 50) : 50);

    const sendNeedle = () => { lastSent = pnow(); act('needle', { v: Math.round(dial.value * 10) / 10 }); };
    function lock() {
      if (lockedLocal || !iGuess) return;
      lockedLocal = true;
      if (pending) { clearTimeout(pending); pending = null; }
      sound.play('sticker', { volume: 0.6 }); haptic('select');
      act('lock', { v: Math.round(dial.value * 10) / 10 });
      patch();
    }
    const lockBtn = ui.button('Lock it in', lock, { color: 'sun', size: 'xl', block: true, disabled: true, sfx: null });
    // Host can lock for a team that stalls (engine accepts the host's lock in teams mode).
    const hostLock = ctx.isHost && isTeams && !iAmGiver && !iGuess
      ? ui.button('Lock their guess', () => { act('lock', { v: Math.round(dial.value * 10) / 10 }); }, { color: 'paper', size: 'sm', sfx: null })
      : null;

    const onDrag = () => {
      if (lockedLocal) return;
      lastMove = pnow();
      if (!touched) { touched = true; patch(); }
      if (!isTeams) return; // free for all: your guess stays private until you lock it
      const dt = lastMove - lastSent;
      if (dt >= NEEDLE_MS) sendNeedle();
      else if (!pending) pending = setTimeout(() => { pending = null; if (alive) sendNeedle(); }, NEEDLE_MS - dt);
    };
    if (iGuess) dial.enable(true, onDrag);

    const status = h('p.mr-note.on-kraft', { 'aria-live': 'polite' });
    function patch() {
      if (iAmGiver && mine && typeof mine.target === 'number' && shownTarget !== mine.target) {
        shownTarget = mine.target; dial.showZone(mine.target);
      }
      const locked = pub.locked || [];
      if (isTeams && pub.needle != null && !dial.dragging && pnow() - lastMove > 600 && Math.abs(dial.value - pub.needle) > 0.05) dial.set(pub.needle);
      const myLocked = lockedLocal || locked.includes(meId);
      const total = (pub.guesserIds || []).length;
      if (!inGame()) status.textContent = 'You joined late. Watching this one.';
      else if (iAmGiver) status.textContent = isTeams ? 'Your team is guessing. Say nothing!' : `Everyone is guessing (${locked.length}/${total} locked).`;
      else if (!iGuess) status.textContent = isTeams ? `${TEAM[pub.team].name} is guessing. Watch the needle.` : `Guessing: ${locked.length}/${total} locked.`;
      else if (isTeams) status.textContent = `${nameOf(pub.giverId)} gave the clue. Talk it over, then drag.`;
      else status.textContent = myLocked ? `Locked in (${locked.length}/${total}). Waiting for the others.` : `${nameOf(pub.giverId)} gave the clue. Drag to where you think the zone is.`;
      if (iGuess) {
        lockBtn.disabled = myLocked || !(touched || (isTeams && pub.needle != null && pub.needle !== 50));
        lockBtn.textContent = myLocked ? 'Locked in' : 'Lock it in';
        dial.enable(!myLocked, onDrag);
      }
    }
    const clueCard = h('div.paper.mr-clue',
      h('span.label', `${nameOf(pub.giverId)}'s clue`),
      h('p.mr-clue__text', pub.clue || ''));
    return {
      key: keyNow(), patch,
      el: h('div.mr-play',
        ui.tape(isTeams ? `${TEAM[pub.team].name}: drag the needle` : 'Guess the spot', { size: 'var(--t-md)' }),
        scroll(clueCard, dialBlock(dial, pub.pair), status, hostLock, hostSkip()),
        iGuess ? lockBtn : null),
      enter() { sound.play('whoosh', { volume: 0.4 }); },
      destroy() { if (pending) clearTimeout(pending); },
    };
  }

  // ---------- reveal ----------
  function buildReveal() {
    const results = pub.results || [];
    const best = Math.max(0, ...results.map((r) => r.pts));
    const dial = makeDial();
    dial.showZone(pub.target, true);
    dial.setNeedles(results.map((r) => ({ val: r.val, color: seatColor(r.seat) })));
    const rows = results.map((r) => h('div.mr-res', { class: r.pts ? '' : 'mr-res--miss' },
      h('span.marker', seatName(r.seat)),
      h('span.stk.print.mr-pts', { class: r.pts === 4 ? 'c-sun' : r.pts ? 'c-lime' : 'c-pink', style: { '--r': '-2deg' } }, r.pts ? `+${r.pts}` : '0'),
      h('span.label', zoneName(r.pts))));
    const nextLabel = h('span.label.mr-next', '');
    return {
      key: keyNow(),
      el: h('div.mr-play',
        ui.tape(`${whoLabel()}${nameOf(pub.giverId)}'s clue`, { size: 'var(--t-md)' }),
        scroll(
          h('div.paper.mr-clue', h('span.label', 'The clue was'), h('p.mr-clue__text', pub.clue || '')),
          dialBlock(dial, pub.pair), h('div.mr-results', rows), scoreStrip()),
        h('div.mr-actions',
          ctx.isHost ? ui.button(pub.last ? 'See results' : 'Next turn', () => act('next'), { color: 'sun', size: 'xl', block: true, sfx: 'sticker' }) : null,
          nextLabel)),
      enter() {
        later(() => {
          if (best === 4) { sound.play('correct', { volume: 0.8 }); haptic('success'); } else if (best) { sound.play('pop', { volume: 0.7 }); haptic('tap'); } else { sound.play('wrong', { volume: 0.7 }); haptic('fail'); }
        }, 350);
      },
      tick() {
        if (pub?.phase === 'reveal' && pub.nextAt) {
          const s = Math.max(0, Math.ceil((pub.nextAt - now()) / 1000));
          const txt = pub.last ? `Results in ${s}s` : `Next turn in ${s}s`;
          if (nextLabel.textContent !== txt) nextLabel.textContent = txt;
        }
      },
    };
  }

  // ---------- results ----------
  function buildDone() {
    const winners = pub.winners || [];
    const sc = pub.scores || {};
    const t = teams();
    const label = (k) => (t ? TEAM[k === 't1' ? 1 : 0].name : nameOf(k));
    const names = winners.map(label);
    const title = !names.length ? 'Game over' : names.length > 1 ? `${names.join(' & ')} tie` : `${names[0]} wins`;
    const iWon = winners.some((k) => (t ? teamOf(meId) === (k === 't1' ? 1 : 0) : k === meId));
    const rows = t
      ? TEAM.map((tm, i) => h('div.mr-final', { class: winners.includes(tm.key) ? 'mr-final--win' : '' },
        h('span.print', tm.name), h('span.mr-members', t[i].map((id) => nameOf(id)).join(', ')), h('span.print', String(sc[tm.key] || 0))))
      : [...players()].sort((a, b) => (sc[b.id] || 0) - (sc[a.id] || 0)).map((p) => h('div.mr-final', { class: winners.includes(p.id) ? 'mr-final--win' : '' },
        ui.playerChip(p, 30), h('span.marker.mr-name', p.id === meId ? `${p.name} (you)` : p.name), h('span.print', String(sc[p.id] || 0))));
    const again = ctx.isHost
      ? ui.button('Play again', restartOnline, { color: 'sun', size: 'xl', block: true, sfx: 'sticker' })
      : ui.button('Waiting for host', null, { color: 'sun', size: 'xl', block: true, disabled: true, sfx: null });
    return {
      key: 'done',
      el: h('div.mr-play',
        scroll(
          h('div.stk.c-lilac.mr-head.stk--slap', { style: { '--r': '-1.5deg' } }, h('div.label', 'Mind reader'), h('div.print.mr-winner', title)),
          h('div.mr-finals', rows)),
        h('div.mr-actions', again, ui.button('Done', () => ctx.exit(), { color: 'white', block: true }))),
      enter() {
        if (doneHandled) return;
        doneHandled = true;
        if (iWon) later(() => ctx.celebrate({ count: 110 }), 250);
        else sound.play('pop', { volume: 0.5 });
      },
    };
  }

  function restartOnline() {
    if (!ctx.isHost) return;
    stopHost?.();
    doneHandled = false; mine = null;
    startHost();
  }

  return () => {
    alive = false;
    clearInterval(loop);
    timeouts.forEach(clearTimeout); timeouts.clear();
    stopHost?.();
    offs.forEach((o) => { try { o?.(); } catch { /* ignore */ } });
    cur?.destroy?.();
    document.querySelectorAll('.curtain').forEach((c) => c.remove());
  };
}
