// Hot Seat: own phones only. One player sits in the hot seat and secretly picks their true answer;
// everyone else guesses it. The host's phone runs engine.js; everyone renders the public view plus their private one.
import { engine } from './engine.js';
import './style.css';

const LETTERS = ['A', 'B', 'C', 'D'];

export function mount(root, ctx) {
  const { h, ui, sound, haptic } = ctx;

  if (ctx.mode !== 'online' || !ctx.room) {
    root.append(ctx.topbar('Hot Seat'), h('div.stage.hs-stage',
      h('div.hs-center',
        h('div.stk.c-cobalt.hs-note', h('div.print.hs-note__t', 'Own phones only'), h('p.hs-note__s', 'Open a room and play Hot Seat with everyone on their own phone.'))),
      ui.button('Done', () => ctx.exit(), { color: 'white', block: true })));
    return () => {};
  }

  const meId = ctx.me;
  const now = () => ctx.room.now();
  let alive = true;
  let pub = null;
  let mine = null;
  let cur = null;
  let stopHost = null;
  let doneHandled = false;
  let localChoice = null; // optimistic tap, reset every round
  let lastTickSec = -1;
  const offs = [];
  const timeouts = new Set();
  const later = (fn, ms) => { const t = setTimeout(() => { timeouts.delete(t); if (alive) fn(); }, ms); timeouts.add(t); return t; };

  const body = h('div.stage.hs-stage');
  const finishBtn = ui.roundButton('check', finishEarly, { label: 'Finish game', color: 'white' });
  const bar = ctx.topbar('Hot Seat', { sub: 'Online', right: ctx.isHost ? finishBtn : null });
  root.append(bar, body);
  const setSub = (t) => { const el = bar.querySelector('small'); if (el && el.textContent !== t) el.textContent = t; };

  const startHost = () => { stopHost = ctx.runHost(engine, { options: { ...ctx.options, hostId: meId } }); };
  const act = (type, payload) => ctx.room.send(type, payload || null);
  if (ctx.isHost) startHost();
  offs.push(ctx.room.onState((p) => { pub = p || null; update(); }));
  offs.push(ctx.room.onPriv((m) => { mine = m || null; update(); }));
  const loop = setInterval(() => {
    if (!alive) return;
    if (pub && keyNow() !== cur?.key) update();
    cur?.tick?.();
  }, 200);

  const players = () => (pub && pub.players) || [];
  const byId = (id) => players().find((p) => p.id === id);
  const nameOf = (id) => byId(id)?.name || '?';
  const inGame = () => !!byId(meId);

  async function finishEarly() {
    if (!pub || pub.phase === 'done') return;
    if (await ui.confirm('Finish the game?', 'Scores so far decide the podium.', { yes: 'Finish' })) act('finish');
  }

  function keyNow() {
    if (!pub) return 'wait';
    if (pub.phase === 'pick') return `p${pub.round}:${pub.q}`;
    if (pub.phase === 'reveal') return `r${pub.round}`;
    return 'done';
  }
  function update() {
    if (!alive) return;
    const key = keyNow();
    if (!cur || cur.key !== key) {
      cur?.destroy?.();
      if (key[0] === 'p') { localChoice = null; lastTickSec = -1; }
      if (key !== 'done') doneHandled = false;
      cur = build(key);
      body.replaceChildren(cur.el);
      if (!pub) setSub('Online');
      else if (pub.phase === 'done') setSub('Results');
      else setSub(`Round ${pub.round + 1} of ${pub.total}`);
      cur.enter?.();
    }
    cur.patch?.();
  }
  function build(key) {
    if (key === 'wait') return { key, el: h('div.hs-center', h('div.stk.c-cobalt.hs-note.stk--slap', { style: { '--r': '-2deg' } }, h('span.print.hs-note__t', 'Setting the seat…'))) };
    if (key[0] === 'p') return buildPick();
    if (key[0] === 'r') return buildReveal();
    return buildDone();
  }

  const questionCard = (lead) => h('div.paper.hs-card.hs-card--in',
    h('div.label.hs-card__lead', lead),
    h('p.hs-card__text', pub.q));

  // ---------- pick ----------
  function buildPick() {
    const q = pub;
    const seatId = q.seatId;
    const amSeat = meId === seatId;
    const fill = h('div.hs-timer__fill');
    const secs = h('span.print.hs-secs', '');
    const timer = h('div.hs-timer', { role: 'progressbar', 'aria-label': 'Time left' }, fill);
    const status = h('p.hs-status', { 'aria-live': 'polite' });
    const seatName = nameOf(seatId);
    const myChoice = () => (mine && (amSeat ? mine.pick : mine.guess) != null ? (amSeat ? mine.pick : mine.guess) : localChoice);
    const opts = q.o.map((text, i) => {
      const b = h('button.stk.c-white.hs-opt.press', { type: 'button', onclick: () => choose(i), style: { '--r': '0deg' } },
        h('span.print.hs-opt__l', LETTERS[i]),
        h('span.hs-opt__t', text));
      return b;
    });
    const chipsHost = h('div.hs-who');
    let shown = '';
    function choose(i) {
      if (myChoice() != null || !pub || pub.phase !== 'pick' || !inGame()) return;
      if (pub.endsAt && now() > pub.endsAt) return;
      localChoice = i;
      sound.play('pop', { volume: 0.5 }); haptic('select');
      act(amSeat ? 'pick' : 'guess', { i });
      patch();
    }
    function patch() {
      if (!pub || pub.phase !== 'pick') return;
      const c = myChoice();
      const blocked = c != null || !inGame();
      opts.forEach((b, i) => {
        b.disabled = blocked;
        b.classList.toggle('hs-opt--on', c === i);
        b.classList.toggle('hs-opt--dim', c != null && c !== i);
        b.setAttribute('aria-pressed', c === i ? 'true' : 'false');
      });
      const answered = pub.answered || [];
      const need = players().length;
      status.textContent = !inGame() ? 'You joined late. Watching this round.'
        : amSeat ? (c != null ? `Locked in. Waiting for guesses (${answered.length}/${need})` : 'Pick the one that is really you. Nobody sees it.')
          : (c != null ? `Guess locked (${answered.length}/${need} in)` : `Guess what ${seatName} picked.`);
      const k = answered.join(',');
      if (k !== shown) {
        shown = k;
        chipsHost.replaceChildren(...players().map((p) => h('span.pill.hs-pillchip', { class: answered.includes(p.id) ? 'hs-pillchip--in' : '' },
          `${p.id === meId ? 'You' : p.name}${answered.includes(p.id) ? ' ✓' : ''}`)));
      }
    }
    const hostRow = ctx.isHost ? h('div.hs-row',
      ui.button('Close early', () => act('close'), { color: 'paper', size: 'sm', sfx: 'tap' }),
      ui.button('Skip question', () => { sound.play('flip', { volume: 0.5 }); act('skip'); }, { color: 'white', size: 'sm', disabled: !q.canSkip, sfx: null })) : null;
    const banner = amSeat
      ? h('div.stk.c-sun.hs-seat.stk--slap', { style: { '--r': '-1.5deg' } }, h('span.print', 'You are in the Hot Seat'))
      : h('div.stk.c-lilac.hs-seat.stk--slap', { style: { '--r': '1.5deg' } }, h('span.marker.hs-seat__n', seatName), h('span.print.hs-seat__s', 'is in the Hot Seat'));
    return {
      key: keyNow(), patch,
      el: h('div.hs-play',
        h('div.hs-meta', h('span.pill', `#${q.round + 1} / ${q.total}`), h('span.hs-gap'), secs),
        timer,
        banner,
        questionCard(amSeat ? 'Pick your true answer' : `Guess ${seatName}'s answer`),
        h('div.hs-opts', opts),
        status,
        chipsHost,
        hostRow),
      enter() { sound.play('flip', { volume: 0.6 }); },
      tick() {
        if (!pub || pub.phase !== 'pick') return;
        if (!pub.endsAt) { secs.textContent = ''; fill.style.transform = 'scaleX(1)'; return; }
        const left = pub.endsAt - now();
        fill.style.transform = `scaleX(${Math.max(0, Math.min(1, left / pub.pickMs))})`;
        const s = Math.max(0, Math.ceil(left / 1000));
        secs.textContent = String(s);
        const hot = left <= 6000;
        timer.classList.toggle('hs-timer--hot', hot);
        secs.classList.toggle('hs-secs--hot', hot);
        if (hot && s >= 1 && s <= 5 && s !== lastTickSec && myChoice() == null && inGame()) { lastTickSec = s; sound.play('tick', { volume: 0.5 }); haptic('tick'); }
      },
    };
  }

  // ---------- reveal ----------
  function buildReveal() {
    const r = pub.reveal || {};
    const guesses = r.guesses || {};
    const right = r.right || [];
    const seatId = r.seatId;
    const guessers = players().filter((p) => p.id !== seatId);
    const nextLabel = h('span.label.hs-next', '');
    const seatName = nameOf(seatId);
    const optEls = pub.o.map((text, i) => {
      const voters = guessers.filter((p) => guesses[p.id] === i);
      const isPick = r.pick === i;
      return h('div.stk.hs-ropt', { class: isPick ? 'c-lime hs-ropt--pick' : 'c-white', style: { '--r': '0deg' } },
        h('div.hs-ropt__top',
          h('span.print.hs-opt__l', LETTERS[i]),
          h('span.hs-opt__t', text),
          isPick ? h('span.pill.hs-ropt__tag', `${seatName}'s pick`) : null),
        voters.length ? h('div.hs-voters', voters.map((p) => h('span.hs-voter', { class: isPick ? 'hs-voter--right' : '' }, `${p.id === meId ? 'You' : p.name}${isPick ? ' +1' : ''}`))) : null);
    });
    const silent = guessers.filter((p) => !(p.id in guesses));
    const summary = r.snoozed
      ? h('div.stk.c-pink.hs-banner.stk--slap', { style: { '--r': '-1deg' } }, h('span.print', 'No pick this round'), h('small', `${seatName} did not pick in time. No points.`))
      : right.length
        ? h('div.stk.c-sun.hs-banner.stk--slap', { style: { '--r': '1deg' } },
          h('span.print', right.length === guessers.length ? 'They know you!' : `${right.length} guessed right`),
          h('small', `${seatName} gets +${right.length} for being known.`))
        : h('div.stk.c-pink.hs-banner.stk--slap', { style: { '--r': '-1deg' } }, h('span.print', 'Nobody got it'), h('small', `${seatName} is a mystery.`));
    const board = [...players()].sort((a, b) => b.score - a.score).map((p) =>
      h('div.hs-brow', { class: p.id === seatId ? 'hs-brow--seat' : '' },
        ui.playerChip(p, 28),
        h('span.hs-brow__n', p.id === meId ? `${p.name} (you)` : p.name),
        h('span.print.hs-brow__s', String(p.score))));
    const el = h('div.hs-res',
      h('div.hs-res__scroll',
        h('div.paper.hs-card', h('p.hs-card__text', pub.q)),
        h('div.hs-ropts', optEls),
        silent.length ? h('p.hs-silent', `No guess: ${silent.map((p) => p.name).join(', ')}`) : null,
        summary,
        h('div.paper.hs-board', h('div.label', 'Scores'), board)),
      h('div.hs-actions',
        ctx.isHost ? ui.button(pub.last ? 'See results' : 'Next question', () => act('next'), { color: 'sun', size: 'xl', block: true, sfx: 'sticker' }) : null,
        nextLabel));
    return {
      key: keyNow(), el,
      enter() {
        sound.play('whoosh', { volume: 0.3 });
        const iRight = right.includes(meId);
        later(() => { sound.play(r.snoozed ? 'wrong' : right.length ? 'correct' : 'wrong', { volume: 0.55 }); haptic(iRight || (meId === seatId && right.length) ? 'success' : 'tap'); }, 350);
      },
      tick() {
        if (pub?.phase === 'reveal' && pub.nextAt) {
          const s = Math.max(0, Math.ceil((pub.nextAt - now()) / 1000));
          const txt = pub.last ? `Results in ${s}s` : `Next question in ${s}s`;
          if (nextLabel.textContent !== txt) nextLabel.textContent = txt;
        }
      },
    };
  }

  // ---------- results ----------
  function buildDone() {
    const d = pub;
    const rank = d.rank || [];
    const winners = d.winners || [];
    const names = winners.map(nameOf);
    const title = winners.length > 1 ? `${names.join(' & ')} share the win` : `${names[0] || 'Nobody'} wins!`;
    const aw = d.awards || {};
    const awardCard = (label, a, unit) => (a ? h('div.paper.hs-award', h('span.label', label),
      h('p.hs-award__t', a.ids.map(nameOf).join(' & ')),
      h('span.pill', `${a.n} ${unit}`)) : null);
    const again = ctx.isHost
      ? ui.button('Play again', restartOnline, { color: 'sun', size: 'xl', block: true, sfx: 'sticker' })
      : ui.button('Waiting for host', null, { color: 'sun', size: 'xl', block: true, disabled: true, sfx: null });
    const podium = rank.slice(0, 3).map((r, i) => {
      const p = byId(r.id);
      if (!p) return null;
      return h('div.stk.hs-pod', { class: `${i === 0 ? 'c-sun' : i === 1 ? 'c-sky' : 'c-lilac'} hs-pod--${i + 1}`, style: { '--r': '0deg' } },
        h('span.print.hs-pod__n', String(i + 1)),
        ui.playerChip(p, 38),
        h('span.hs-pod__name', p.id === meId ? `${p.name} (you)` : p.name),
        h('span.print.hs-pod__s', String(r.score)));
    });
    const rest = rank.slice(3).map((r, i) => {
      const p = byId(r.id);
      return p ? h('div.hs-brow', h('span.print.hs-brow__rank', String(i + 4)), ui.playerChip(p, 28),
        h('span.hs-brow__n', p.id === meId ? `${p.name} (you)` : p.name), h('span.print.hs-brow__s', String(r.score))) : null;
    });
    const el = h('div.hs-res',
      h('div.hs-res__scroll',
        ui.tape(title, { size: 'clamp(1.3rem, 6.4vw, 1.9rem)', rotate: -2 }),
        h('p.hs-why', d.ended === 'early' ? 'Finished early. Scores so far.' : `${d.rounds} ${d.rounds === 1 ? 'round' : 'rounds'} played.`),
        h('div.hs-podium', podium),
        rest.length ? h('div.paper.hs-board', rest) : null,
        awardCard('Open book (most guessed right about them)', aw.openBook, 'right guesses on them'),
        awardCard('Mind reader (most right guesses)', aw.mindReader, 'right guesses')),
      h('div.hs-actions', again, ui.button('Done', () => ctx.exit(), { color: 'white', block: true })));
    return {
      key: 'done', el,
      enter() {
        if (doneHandled) return;
        doneHandled = true;
        if (winners.includes(meId)) later(() => ctx.celebrate({ count: 90 }), 250);
        else sound.play('pop', { volume: 0.5 });
      },
    };
  }

  function restartOnline() {
    if (!ctx.isHost) return;
    stopHost?.();
    doneHandled = false; localChoice = null;
    startHost();
  }

  return () => {
    alive = false;
    clearInterval(loop);
    timeouts.forEach(clearTimeout); timeouts.clear();
    stopHost?.();
    offs.forEach((o) => { try { o?.(); } catch { /* ignore */ } });
    cur?.destroy?.();
  };
}
