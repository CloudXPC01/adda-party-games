// Mafia Narrator: one phone, passed round. The engine holds the truth; this file is the narrator and the screens.
import {
  ROLES, init, alive, byId, targetsFor, startNight, nightOrder, nightAct, investigate, resolveNight,
  startDay, startVote, castVote, allVoted, groupDecide, resolveVote, winnerText,
} from './engine.js';
import { mountOnline } from './online.js';
import './style.css';

const ABORT = Symbol('abort');
const ROLE_COLOR = { mafia: 'pink', doctor: 'sky', detective: 'lilac', jester: 'tang', villager: 'paper' };
const WIN_COLOR = { town: 'lime', mafia: 'pink', jester: 'tang' };

export function mount(root, ctx) {
  if (ctx.mode === 'online') return mountOnline(root, ctx);
  const { h, ui, sound, haptic } = ctx;
  const players = ctx.players;
  const chipOf = (p, size = 32) => ui.playerChip(p, size);

  let live = true;
  let state = null;
  const timeouts = new Set();
  const intervals = new Set();

  // ---------- narrator voice ----------
  const canSpeak = () => {
    try { return typeof window !== 'undefined' && 'speechSynthesis' in window && typeof window.SpeechSynthesisUtterance === 'function'; } catch { return false; }
  };
  let voiceOn = !!ctx.store.get('voice', false) && canSpeak();
  function say(text) {
    if (!voiceOn || !canSpeak()) return;
    try {
      window.speechSynthesis.cancel();
      const u = new window.SpeechSynthesisUtterance(text);
      u.rate = 0.9; u.pitch = 0.8; u.volume = 1;
      window.speechSynthesis.speak(u);
    } catch { /* speech not available: the text is on screen anyway */ }
  }
  function stopSpeech() { try { if (canSpeak()) window.speechSynthesis.cancel(); } catch { /* ignore */ } }

  const voiceBtn = ui.roundButton('sound', () => {
    if (!canSpeak()) { ui.toast('This phone has no spoken voice'); return; }
    voiceOn = !voiceOn;
    ctx.store.set('voice', voiceOn);
    paintVoice();
    if (voiceOn) say('The narrator is awake.'); else stopSpeech();
  }, { label: 'Narrator voice', color: 'white' });
  voiceBtn.classList.add('mf-voice');
  function paintVoice() {
    voiceBtn.classList.toggle('mf-off', !voiceOn);
    voiceBtn.setAttribute('aria-pressed', voiceOn ? 'true' : 'false');
    voiceBtn.setAttribute('aria-label', voiceOn ? 'Narrator voice on' : 'Narrator voice off');
  }
  paintVoice();

  // ---------- plumbing ----------
  root.classList.add('mf-root');
  const body = h('div.stage');
  root.append(ctx.topbar('Mafia', { sub: 'Roles', right: voiceBtn }), body);
  const setSub = (t) => { const s = root.querySelector('.topbar__title small'); if (s) s.textContent = t; };
  const setNight = (on) => root.classList.toggle('mf-night', on);

  const screen = (...kids) => body.replaceChildren(...kids.flat().filter(Boolean));
  const center = (...kids) => h('div.mf-center', ...kids);
  const sleep = (ms) => new Promise((resolve) => { const t = setTimeout(() => { timeouts.delete(t); resolve(); }, ms); timeouts.add(t); });
  // every await goes through A() so a closed game stops dead
  const A = async (p) => { const v = await p; if (!live) throw ABORT; return v; };
  /** Appends a big button under the current screen; resolves when tapped. */
  const waitButton = (label, { color = 'sun' } = {}) => new Promise((resolve) => {
    let done = false;
    body.append(ui.button(label, () => { if (done) return; done = true; resolve(); }, { color, size: 'xl', block: true }));
  });

  // ---------- views ----------
  function roleCard(p) {
    const r = ROLES[p.role];
    const mates = p.role === 'mafia' ? state.players.filter((x) => x.role === 'mafia' && x.id !== p.id) : [];
    return h('div.stk.mf-card.stk--slap', { class: `c-${ROLE_COLOR[p.role]}`, style: { '--r': '-1deg' } },
      h('div.label', 'You are'),
      h('div.print.mf-role', r.name),
      h('p.mf-blurb', r.blurb),
      p.role === 'mafia'
        ? (mates.length
          ? h('div', h('div.label', mates.length > 1 ? 'Your partners' : 'Your partner'), h('div.marker.mf-friends', mates.map((m) => m.name).join(', ')))
          : h('p.mf-note', 'You are the only Mafia. Good luck.'))
        : null,
    );
  }

  function nameGrid(list, onPick, { selected = null } = {}) {
    return h('div.mf-grid', list.map((p, i) =>
      h('button.stk.press.c-white.mf-pick', {
        type: 'button', 'aria-pressed': selected === p.id ? 'true' : 'false', 'data-id': p.id,
        style: { '--r': `${(i % 3) - 1}deg` }, onclick: () => onPick(p),
      }, chipOf(p, 36), h('span.marker', p.name))));
  }

  const chips = (list) => h('div.mf-chips', list.map((p) =>
    h('span.stk.c-white.mf-chip', { class: p.alive ? '' : 'mf-dead', style: { '--r': '0deg' } }, chipOf(p, 28), h('span.marker', p.name))));

  /** Pick one name, then lock it. Resolves the chosen id (or null if skipped). */
  function pickOne({ banner, list, cta = 'Lock it in', note = null, skip = null }) {
    return new Promise((resolve) => {
      let chosen = null;
      let done = false;
      const grid = nameGrid(list, (p) => {
        chosen = p.id;
        sound.play('tap', { volume: 0.5, vary: true }); haptic('select');
        grid.querySelectorAll('.mf-pick').forEach((b) => b.setAttribute('aria-pressed', b.dataset.id === chosen ? 'true' : 'false'));
        lock.disabled = false;
      });
      const lock = ui.button(cta, () => {
        if (done || !chosen) return; done = true;
        sound.play('sticker', { volume: 0.7 }); haptic('success');
        resolve(chosen);
      }, { color: 'sun', size: 'xl', block: true, disabled: true });
      screen(
        h('div.marker.on-kraft.mf-banner', banner),
        note ? h('p.mf-line', note) : null,
        h('div.mf-scroll', grid),
        skip ? ui.button(skip, () => { if (done) return; done = true; resolve(null); }, { color: 'white', block: true }) : null,
        lock,
      );
    });
  }

  // ---------- phases ----------
  async function roleReveal() {
    setNight(false);
    setSub('Roles');
    say('Welcome to Mafia. Take the phone one by one and learn your role.');
    screen(center(
      h('div.marker.on-kraft.mf-msg', 'Everyone sees their role, one by one.'),
      h('p.mf-line.on-kraft', 'Keep it secret. Even a smile gives you away.'),
    ));
    await A(sleep(1400));
    for (const p of state.players) {
      await A(ui.passPhone(p, { note: 'Secret role. Everyone else, look away.' }));
      sound.play('flip', { volume: 0.7 }); haptic('select');
      screen(
        h('div.marker.on-kraft.mf-banner', `${p.name}, this is for you`),
        center(roleCard(p)),
      );
      await A(waitButton('Done, hide it'));
      screen();
    }
  }

  async function night() {
    state = startNight(state);
    setSub(`Night ${state.night}`);
    setNight(true);
    sound.play('whoosh', { volume: 0.6 });
    const line = state.night === 1 ? 'Night falls. Everyone close your eyes.' : 'Night falls again. Everyone close your eyes.';
    say(`${line} I will hand the phone round. Take it when it is your turn.`);
    screen(center(
      h('div.mf-moon'),
      h('div.marker.on-kraft.mf-msg', line),
      h('p.mf-line', 'The phone goes round. Everybody taps a name, whatever their role, so nobody can tell who has a power.'),
    ));
    await A(sleep(1200));
    await A(waitButton('Start passing the phone'));

    for (const id of nightOrder(state)) {
      const p = byId(state, id);
      await A(ui.passPhone(p, { note: 'Night. Everyone else, eyes closed.' }));
      const list = targetsFor(state, id);
      const hint = {
        mafia: 'Pick who the Mafia eliminate tonight.',
        doctor: 'Pick who you protect tonight (yourself is allowed).',
        detective: 'Pick who you investigate tonight.',
      }[p.role] || 'No power tonight. Tap anyone to blend in.';
      const target = await A(pickOne({ banner: `${p.name}, tap a name`, note: `${ROLES[p.role].name}: ${hint}`, list }));
      state = nightAct(state, id, target);
      const t = byId(state, target);
      // every player gets the same shape of screen, so the time spent on it tells nothing
      const isMafia = investigate(state, target);
      screen(
        h('div.marker.on-kraft.mf-banner', 'Locked in'),
        center(
          p.role === 'detective'
            ? h('div.stk.mf-card.stk--slap', { class: isMafia ? 'c-pink' : 'c-lime', style: { '--r': '1deg' } },
              h('div.label', `${t.name} is`),
              h('div.print.mf-big', isMafia ? 'Mafia' : 'Not Mafia'))
            : h('div.paper.mf-card.stk--slap', h('div.label', 'You picked'), h('div.marker.mf-big', t.name), h('p.mf-note', 'Nothing more to do. Hide the screen.')),
        ),
      );
      await A(waitButton('Done, hide it'));
      screen();
    }
  }

  async function dawn() {
    state = resolveNight(state);
    setSub(`Dawn ${state.night}`);
    sound.play('whoosh', { volume: 0.6, rate: 1.2 });
    say('Morning comes. Everyone open your eyes.');
    screen(center(
      h('div.mf-sun'),
      h('div.marker.on-kraft.mf-msg', 'The sun comes up…'),
      h('p.mf-line.on-kraft', 'Open your eyes. Let us see who is still here.'),
    ));
    await A(sleep(500));
    setNight(false);
    await A(sleep(2200));
    const d = state.dawn;
    const lost = d.killedId ? byId(state, d.killedId) : null;
    let card;
    if (lost) {
      sound.play('boom', { volume: 0.8 }); haptic('boom');
      card = h('div.stk.c-pink.mf-card.stk--slap', { style: { '--r': '-1.5deg' } },
        h('div.label', 'In the night, we lost'), h('div.marker.mf-big', lost.name), h('p.mf-note', state.winner ? 'They are out, and that ends it.' : 'They are out of the game. Their role stays secret until the end.'));
      say(`In the night, we lost ${lost.name}.`);
    } else if (d.saved) {
      sound.play('correct', { volume: 0.8 }); haptic('success');
      card = h('div.stk.c-lime.mf-card.stk--slap', { style: { '--r': '1deg' } },
        h('div.label', 'A close call'), h('div.print.mf-big', 'Someone was saved'), h('p.mf-note', 'The Mafia struck, but the Doctor got there first. Nobody is lost.'));
      say('The Mafia struck, but the Doctor saved their target. Nobody was lost.');
    } else {
      sound.play('pop', { volume: 0.7 });
      card = h('div.paper.mf-card.stk--slap', h('div.label', 'A quiet night'), h('div.print.mf-big', 'Nobody was lost'));
      say('A quiet night. Nobody was lost.');
    }
    screen(center(card));
    await A(sleep(1300));
    if (state.winner) { await A(waitButton('Continue')); return; }
    await A(waitButton('Start the day'));
    state = startDay(state);
  }

  /** Discussion countdown (timestamp based). Resolves when it runs out or is skipped. */
  function discuss() {
    return new Promise((resolve) => {
      let remaining = (Number(ctx.options.discuss) || state.options.discuss || 3) * 60000;
      let endAt = performance.now() + remaining;
      let paused = false;
      let lastTick = null;
      let finished = false;
      let iv = null;
      const timer = h('div.stk.c-white.print.mf-timer', { role: 'timer', 'aria-live': 'off' }, ui.fmtTime(remaining / 1000));
      const pauseBtn = ui.button('Pause', () => {
        if (paused) { endAt = performance.now() + remaining; paused = false; pauseBtn.querySelector('span').textContent = 'Pause'; }
        else { remaining = Math.max(0, endAt - performance.now()); paused = true; pauseBtn.querySelector('span').textContent = 'Resume'; }
      }, { color: 'white', block: true });
      const finish = (why) => {
        if (finished) return; finished = true;
        clearInterval(iv); intervals.delete(iv);
        resolve(why);
      };
      const skipBtn = ui.button('Skip to the vote', () => finish('skip'), { color: 'sun', size: 'xl', block: true });
      iv = setInterval(() => {
        if (!live) { finish('abort'); return; }
        if (!paused) remaining = Math.max(0, endAt - performance.now());
        const secs = Math.ceil(remaining / 1000);
        timer.textContent = ui.fmtTime(secs);
        timer.classList.toggle('mf-hot', secs <= 15);
        if (!paused && secs <= 10 && secs > 0 && secs !== lastTick) { lastTick = secs; sound.play('tick', { volume: 0.7 }); haptic('tick'); }
        if (!paused && remaining <= 0) { sound.play('buzzer', { volume: 0.8 }); haptic('heavy'); finish('time'); }
      }, 200);
      intervals.add(iv);

      const out = state.players.filter((p) => !p.alive);
      screen(
        ui.tape('Talk it out', { size: 'var(--t-md)' }),
        timer,
        h('div.mf-scroll',
          h('span.label.on-kraft', 'Still in the game'),
          chips(alive(state)),
          h('p.mf-note.on-kraft', 'Who acted strange last night? Who is too quiet? Accuse, defend, bluff.'),
          out.length ? [h('span.label.on-kraft', 'Out'), chips(out)] : null),
        h('div.mf-actions', pauseBtn, skipBtn),
      );
    });
  }

  async function day() {
    setSub(`Day ${state.night}`);
    say('Everyone, discuss. Who is the Mafia? You have a little time.');
    const why = await A(discuss());
    if (why === 'time') say('Time is up. It is time to vote.');
    state = startVote(state);
  }

  async function vote() {
    setSub(`Vote ${state.night}`);
    const mode = await A(new Promise((resolve) => screen(
      ui.tape('Time to vote', { size: 'var(--t-md)' }),
      center(
        h('p.mf-line.on-kraft', 'Point fingers. Who goes?'),
        ui.button('Group decides', () => resolve('group'), { color: 'sun', size: 'xl', block: true, sub: 'argue, then tap the one you picked' }),
        ui.button('Secret ballots', () => resolve('secret'), { color: 'white', size: 'xl', block: true, sub: 'pass the phone round' }),
      ))));

    if (mode === 'group') {
      for (;;) {
        const choice = await A(new Promise((resolve) => {
          let done = false;
          const once = (v) => { if (!done) { done = true; resolve(v); } };
          screen(
            h('div.marker.on-kraft.mf-banner', 'Who does the town pick?'),
            h('div.mf-scroll', nameGrid(alive(state), (p) => once(p.id))),
            ui.button('Nobody this time', () => once('none'), { color: 'white', block: true }),
          );
        }));
        const label = choice === 'none' ? 'Vote out nobody?' : `Vote out ${byId(state, choice).name}?`;
        const ok = await A(ui.confirm(label, 'This is the final answer.', { yes: 'Yes, final', no: 'Wait' }));
        if (!ok) continue;
        state = groupDecide(state, choice === 'none' ? null : choice);
        break;
      }
    } else {
      for (const p of alive(state)) {
        await A(ui.passPhone(p, { note: 'Cast your secret vote.' }));
        const others = alive(state).filter((x) => x.id !== p.id);
        const target = await A(pickOne({ banner: `${p.name}, who goes?`, list: others, cta: 'Cast my vote', skip: 'Skip, vote for nobody' }));
        state = castVote(state, p.id, target);
        sound.play('sticker', { volume: 0.6 });
        screen();
      }
      if (!allVoted(state)) throw new Error('mafia: votes missing');
    }

    state = resolveVote(state);
    setSub(`Result ${state.night}`);
    const r = state.voteResult;
    const out = r.out ? byId(state, r.out) : null;
    const tallyRows = Object.entries(r.tally).sort((a, b) => b[1] - a[1]).map(([id, c]) =>
      h('div.mf-trow', chipOf(byId(state, id), 28), h('span.marker', byId(state, id).name), h('span.pill', `${c} vote${c > 1 ? 's' : ''}`)));
    let card;
    if (out && state.winner === 'jester') {
      sound.play('boom', { volume: 0.8 }); haptic('boom');
      card = h('div.stk.c-tang.mf-card.stk--slap', { style: { '--r': '-1.5deg' } },
        h('div.label', 'The town voted out'), h('div.marker.mf-big', out.name), h('div.print.mf-role', 'The Jester!'), h('p.mf-note', 'They wanted this all along.'));
      say(`${out.name} was the Jester. The Jester wins.`);
    } else if (out) {
      sound.play('boom', { volume: 0.8 }); haptic('boom');
      card = h('div.stk.c-pink.mf-card.stk--slap', { style: { '--r': '-1.5deg' } },
        h('div.label', 'The town voted out'), h('div.marker.mf-big', out.name), h('p.mf-note', state.winner ? 'And that ends it. Time to see who was who.' : 'Their role stays secret until the end.'));
      say(`The town has spoken. ${out.name} is out.`);
    } else {
      sound.play('wrong', { volume: 0.7 }); haptic('fail');
      card = h('div.paper.mf-card.stk--slap', h('div.label', r.tie ? 'A tie' : 'No decision'), h('div.print.mf-big', 'Nobody goes'));
      say(r.tie ? 'A tie. Nobody is voted out.' : 'Nobody is voted out.');
    }
    screen(h('div.mf-scroll', card, tallyRows.length ? [h('span.label.on-kraft', 'Votes'), h('div.mf-actions', tallyRows)] : null));
    await A(sleep(1200));
    await A(waitButton(state.winner ? 'See the roles' : 'Night falls'));
  }

  /** Results screen. Resolves true for "Play again". */
  function results() {
    return new Promise((resolve) => {
      setNight(false);
      setSub('Game over');
      const w = state.winner;
      const winners = state.players.filter((p) => (w === 'town' ? !['mafia', 'jester'].includes(p.role) : p.role === (w === 'mafia' ? 'mafia' : 'jester')));
      const rows = state.players.map((p, i) =>
        h('div.stk.mf-row.stk--slap', { class: `c-${ROLE_COLOR[p.role]}${p.alive ? '' : ' mf-dead'}`, style: { '--r': '0deg', animationDelay: `${500 + i * 130}ms` } },
          chipOf(p, 28), h('span.marker', p.name), h('span.pill', ROLES[p.role].short)));
      let done = false;
      const once = (v) => { if (done) return; done = true; resolve(v); };
      screen(
        h('div.mf-scroll',
          h('div.stk.mf-head.stk--slap', { class: `c-${WIN_COLOR[w] || 'sun'}`, style: { '--r': '-1.5deg' } },
            h('div.print.mf-headline', winnerText(w)),
            h('p', w === 'town' ? 'Every Mafia was found.' : w === 'mafia' ? 'The Mafia now match the town.' : 'The vote went exactly the way the Jester wanted.'),
            winners.length && w !== 'town' ? h('p', `Winner${winners.length > 1 ? 's' : ''}: ${winners.map((p) => p.name).join(', ')}`) : null),
          h('span.label.on-kraft', 'Who was who'),
          h('div.mf-rows', rows)),
        ui.button('Play again', () => once(true), { color: 'sun', size: 'xl', block: true }),
        ui.button('Done', () => ctx.exit(), { color: 'white', block: true }),
      );
      sound.play('flip', { volume: 0.6 });
      ctx.celebrate({ count: w === 'mafia' ? 50 : 100 });
      say(`${winnerText(w)}. Here is who was who.`);
    });
  }

  async function run() {
    try {
      while (live) {
        state = init(players, ctx.options);
        await roleReveal();
        for (;;) {
          await night();
          await dawn();
          if (!state.winner) { await day(); await vote(); }
          if (state.winner) break;
        }
        const again = await A(results());
        if (!again) break;
      }
    } catch (e) {
      if (e !== ABORT) { console.error(e); if (live) ui.toast('Something went wrong. Closing the game.'); }
    }
  }
  run();

  return () => {
    live = false;
    timeouts.forEach(clearTimeout); timeouts.clear();
    intervals.forEach(clearInterval); intervals.clear();
    stopSpeech();
    document.querySelectorAll('.curtain, .sheet-backdrop').forEach((c) => c.remove());
    root.classList.remove('mf-root', 'mf-night');
  };
}
