// Imposter: one phone (pass it round) or own phones (host runs the engine).
import engine, { init, reduce, tick, publicView, privateView } from './engine.js';
import './style.css';

export function mount(root, ctx) {
  const { h, ui, sound, haptic } = ctx;
  const online = ctx.mode === 'online';
  const players = ctx.players;
  const byId = (id) => players.find((p) => p.id === id);
  const nameOf = (id) => byId(id)?.name || '?';
  const chip = (id, size = 34) => ui.playerChip(byId(id) || { name: '?' }, size);
  const now = () => (online ? ctx.room.now() : Date.now());

  let alive = true;
  let gen = 0;
  let state = null; // local full state
  let pub = null;
  let mine = null;
  let lastSig = '';
  let lastPhase = null;
  let timerEl = null;
  let timerEnd = 0;
  let peek = false;
  const timeouts = new Set();
  const later = (fn, ms) => { const t = setTimeout(() => { timeouts.delete(t); fn(); }, ms); timeouts.add(t); };

  const body = h('div.stage');
  root.append(ctx.topbar('Imposter', { sub: 'Round 1' }), body);
  const setSub = (r) => { const t = root.querySelector('.topbar__title small'); if (r && t) t.textContent = `Round ${r}`; };

  // ---------- plumbing ----------
  function act(type, payload, from) {
    if (online) { ctx.room.send(type, payload); return; }
    state = reduce(state, { from, type, payload, at: Date.now() });
    sync();
  }

  function sync() {
    pub = publicView(state);
    setSub(pub.round);
    if (pub.phase !== lastPhase) { lastPhase = pub.phase; render(); }
  }

  function startLocal(round = 0) {
    const used = ctx.store.get('used', []);
    state = init(players, { ...ctx.options, used, round });
    ctx.store.set('used', state.used.slice(-150));
    lastPhase = null;
    sync();
  }

  const loop = setInterval(() => {
    if (timerEl && timerEnd) {
      const left = (timerEnd - now()) / 1000;
      timerEl.textContent = ui.fmtTime(left);
      timerEl.classList.toggle('im-hot', left <= 15);
    }
    if (!online && state) {
      const next = tick(state, Date.now());
      if (next !== state) { state = next; sync(); }
    }
  }, 250);

  let stopHost = null;
  const offs = [];
  if (online) {
    if (ctx.isHost) stopHost = ctx.runHost(engine);
    offs.push(ctx.room.onState((p) => { pub = p; onNet(); }));
    offs.push(ctx.room.onPriv((m) => { mine = m; onNet(); }));
  }
  function onNet() {
    const sig = JSON.stringify([pub, mine]);
    if (sig === lastSig) return;
    lastSig = sig;
    if (pub) setSub(pub.round);
    if (pub?.phase !== lastPhase) peek = false;
    lastPhase = pub?.phase ?? null;
    render();
  }

  // ---------- small views ----------
  const screen = (...kids) => { timerEl = null; timerEnd = 0; body.replaceChildren(...kids.flat().filter(Boolean)); };
  const center = (...kids) => h('div.im-center', ...kids);
  const dealing = () => screen(center(h('div.marker.on-kraft.im-msg', 'Dealing the words…')));

  function secretCard(v) {
    if (!v) return h('div.paper.im-card', 'Dealing…');
    if (v.role === 'imposter') {
      return h('div.stk.c-pink.im-card.stk--slap', { style: { '--r': '-1.5deg' } },
        h('div.label', 'Your secret'),
        h('div.print.im-word', "You're the imposter"),
        v.category ? h('div.im-cat', ui.tape(`Hint: ${v.category}`, { size: 'var(--t-md)' })) : h('p.im-note', 'No hint this time. Blend in.'),
        v.partners?.length ? h('p.im-note', 'Your partner: ', h('span.marker', v.partners.map(nameOf).join(', '))) : null,
      );
    }
    return h('div.paper.im-card.stk--slap', { style: { '--r': '1deg' } },
      h('div.label', 'The secret word is'),
      h('div.print.im-word', v.word),
      h('div.im-cat', ui.tape(v.category, { size: 'var(--t-md)' })),
    );
  }

  const orderList = (order, startNote = true) => h('div.im-order', order.map((id, i) =>
    h('span.stk.im-turn', { class: i === 0 ? 'c-sun' : 'c-white', style: { '--r': `${(i % 3) - 1}deg` } },
      h('span.pill', String(i + 1)), h('span.marker', nameOf(id)), i === 0 && startNote ? h('small', 'starts') : null)));

  // ---------- phases ----------
  function render() {
    if (!alive) return;
    gen++;
    const g = gen;
    if (!pub) return dealing();
    switch (pub.phase) {
      case 'reveal': return online ? renderRevealOnline() : localReveal(g);
      case 'talk': return renderTalk();
      case 'vote': return online ? renderVoteOnline() : localVote(g);
      case 'guess': return online ? renderGuessOnline() : localGuess(g);
      case 'result': return renderResult();
      default: return dealing();
    }
  }

  // ----- reveal -----
  function renderRevealOnline() {
    if (!mine) return dealing();
    const done = pub.readyIds.includes(ctx.me);
    const card = secretCard(mine);
    const cover = h('button.stk.press.c-lilac.im-cover', { type: 'button', onclick: () => { peek = !peek; sound.play('flip', { volume: 0.6 }); haptic('tap'); draw(); } },
      h('div.print', 'Tap to peek'), h('small', 'Make sure nobody is looking'));
    const stack = h('div.im-stack');
    const draw = () => {
      stack.replaceChildren(peek ? card : cover);
      cover.hidden = false;
    };
    draw();
    screen(
      ui.tape(`${pub.readyIds.length} of ${players.length} ready`, { size: 'var(--t-md)' }),
      center(stack, h('p.im-note.on-kraft', pub.imposterCount > 1 ? `${pub.imposterCount} imposters in this game.` : '1 imposter in this game.')),
      done ? h('p.im-note.on-kraft.im-wait', 'Waiting for the others…')
        : ui.button('Got it, hide', () => { peek = false; sound.play('pop', { volume: 0.5 }); act('ready'); }, { color: 'sun', size: 'xl', block: true }),
    );
  }

  async function localReveal(g) {
    screen(center(h('div.marker.on-kraft.im-msg', 'Everyone sees their secret, one by one.')));
    for (const p of players) {
      if (g !== gen || !alive) return;
      if (state.ready[p.id]) continue;
      await ui.passPhone(p);
      if (g !== gen || !alive) return;
      await new Promise((resolve) => {
        sound.play('flip', { volume: 0.6 });
        screen(
          h('div.marker.on-kraft.im-banner', `${p.name}, this is for you`),
          center(secretCard(privateView(state, p.id))),
          ui.button('Got it, hide', resolve, { color: 'sun', size: 'xl', block: true }),
        );
      });
      if (g !== gen || !alive) return;
      screen();
      act('ready', null, p.id);
    }
  }

  // ----- talk -----
  function renderTalk() {
    const called = pub.callVoteIds.length;
    const timer = h('div.stk.c-white.print.im-timer', { 'aria-live': 'off' }, ui.fmtTime((pub.talkEndsAt - now()) / 1000));
    const meVoted = online && pub.callVoteIds.includes(ctx.me);
    const btn = online
      ? ui.button(meVoted ? `Waiting (${called}/${players.length})` : 'Ready to vote', () => act('callVote'), { color: 'sun', size: 'xl', block: true, disabled: meVoted, sub: meVoted ? null : `${called} of ${players.length} want to vote` })
      : ui.button('Start voting', () => act('forceVote', null, players[0].id), { color: 'sun', size: 'xl', block: true });
    const peekBtn = online && mine ? ui.button('Peek at my word', () => ui.sheet('Your secret', h('div', { style: { display: 'flex', flexDirection: 'column', gap: '12px' } }, secretCard(mine))), { color: 'white', size: 'sm' }) : null;
    screen(
      ui.tape('Say one word each', { size: 'var(--t-md)' }),
      timer,
      h('div.im-scroll', h('span.label.on-kraft', 'Speaking order'), orderList(pub.order),
        pub.category ? h('p.im-note.on-kraft', 'Category: ', h('b', pub.category)) : h('p.im-note.on-kraft', 'No category hint this round.'),
        h('p.im-note.on-kraft', 'Hint the word without saying it. The imposter is bluffing.')),
      peekBtn,
      btn,
    );
    timerEl = timer; timerEnd = pub.talkEndsAt;
  }

  // ----- vote -----
  function voteGrid(list, onPick, { skipSelf = null } = {}) {
    return h('div.im-grid', list.filter((p) => p.id !== skipSelf).map((p, i) =>
      h('button.stk.press.c-white.im-pick', { type: 'button', style: { '--r': `${(i % 3) - 1}deg` }, onclick: () => onPick(p) },
        ui.playerChip(p, 36), h('span.marker', p.name))));
  }

  function renderVoteOnline() {
    const voted = pub.votedIds.includes(ctx.me);
    const timer = h('div.stk.c-white.print.im-timer.im-timer--sm', ui.fmtTime((pub.voteEndsAt - now()) / 1000));
    screen(
      ui.tape('Who is the imposter?', { size: 'var(--t-md)' }),
      timer,
      voted
        ? center(h('div.paper.im-card', h('div.label', 'Vote locked'), h('p.im-note', `${pub.votedIds.length} of ${players.length} have voted. Results show when everyone is in.`)))
        : h('div.im-scroll', voteGrid(players, (p) => { sound.play('sticker', { volume: 0.6 }); haptic('select'); act('vote', { target: p.id }); }, { skipSelf: ctx.me })),
    );
    timerEl = timer; timerEnd = pub.voteEndsAt;
  }

  async function localVote(g) {
    const mode = await new Promise((resolve) => screen(
      ui.tape('Time to vote', { size: 'var(--t-md)' }),
      center(
        h('p.im-note.on-kraft', 'Ready to point fingers?'),
        ui.button('Secret votes', () => resolve('secret'), { color: 'sun', size: 'xl', block: true, sub: 'pass the phone round' }),
        ui.button('Group decides', () => resolve('group'), { color: 'white', size: 'xl', block: true, sub: 'argue, then tap one person' }),
      )));
    if (g !== gen || !alive) return;
    if (mode === 'group') {
      screen(
        ui.tape('Who do you all pick?', { size: 'var(--t-md)' }),
        h('div.im-scroll', voteGrid(players, async (p) => {
          const ok = await ui.confirm(`Vote out ${p.name}?`, 'This is your final answer.', { yes: 'Yes, them', no: 'Wait' });
          if (ok && g === gen && alive) act('decide', { target: p.id }, players[0].id);
        })));
      return;
    }
    for (const p of players) {
      if (g !== gen || !alive) return;
      if (state.votes[p.id]) continue;
      await ui.passPhone(p, { note: 'Cast your secret vote.' });
      if (g !== gen || !alive) return;
      const target = await new Promise((resolve) => screen(
        h('div.marker.on-kraft.im-banner', `${p.name}, who is it?`),
        h('div.im-scroll', voteGrid(players, (t) => resolve(t.id), { skipSelf: p.id }))));
      if (g !== gen || !alive) return;
      sound.play('sticker', { volume: 0.6 });
      screen();
      act('vote', { target }, p.id);
    }
  }

  // ----- guess -----
  function guessUi(onGuess) {
    let text = '';
    const input = h('input.input', { placeholder: 'Type your guess', maxlength: 60, autocomplete: 'off', 'aria-label': 'Your guess', oninput: () => { text = input.value; paint(); } });
    const go = ui.button('Lock it in', () => { if (text.trim()) onGuess(text.trim()); }, { color: 'sun', size: 'xl', block: true, disabled: true });
    const opts = h('div.im-opts');
    const paint = () => {
      go.disabled = !text.trim();
      opts.querySelectorAll('button').forEach((b) => b.setAttribute('aria-pressed', b.dataset.w === text ? 'true' : 'false'));
    };
    for (const w of (pub.guessChoices || [])) {
      opts.append(h('button.stk.press.choice.im-opt', { type: 'button', 'data-w': w, onclick: () => { text = w; input.value = w; paint(); sound.play('tap', { volume: 0.5 }); } }, w));
    }
    return h('div.im-guess',
      h('div.im-scroll', h('span.label.on-kraft', 'Pick one or type it'), opts, input),
      go);
  }

  function renderGuessOnline() {
    if (pub.caught === ctx.me) {
      screen(ui.tape('Caught! One shot.', { size: 'var(--t-md)' }), h('p.im-note.on-kraft', 'Guess the secret word and you steal the win.'), guessUi((t) => act('guess', { text: t })));
    } else {
      screen(center(h('div.stk.c-pink.im-card', h('div.label', 'Caught'), h('div.print.im-word', nameOf(pub.caught)), h('p.im-note', 'is the imposter. They get one guess at the word…'))));
    }
  }

  async function localGuess(g) {
    const p = byId(pub.caught);
    screen(center(h('div.stk.c-pink.im-card', h('div.label', 'Caught'), h('div.print.im-word', p.name), h('p.im-note', 'was the imposter. One guess for the win…'))));
    await ui.passPhone(p, { note: 'You were caught. Everyone else, look away.' });
    if (g !== gen || !alive) return;
    screen(h('div.marker.on-kraft.im-banner', `${p.name}, guess the word`), guessUi((t) => { screen(); act('guess', { text: t }, p.id); }));
  }

  // ----- result -----
  function renderResult() {
    const r = pub.result;
    const imps = pub.imposters;
    const multi = imps.length > 1;
    const win = r.imposterWin;
    const reasonText = {
      tie: 'The vote was tied, so nobody was caught.',
      wrong: `You voted out ${nameOf(pub.caught)}, who was crew.`,
      caught: `${nameOf(pub.caught)} was caught and guessed "${r.guess}". Wrong.`,
      stolen: `${nameOf(pub.caught)} was caught but guessed "${r.guess}" and stole the win.`,
    }[r.reason];

    const flips = players.map((p, i) => {
      const imp = imps.includes(p.id);
      return h('div.im-flip', { style: { '--i': i } },
        h('div.stk.im-under', { class: imp ? 'c-pink' : 'c-lime', style: { '--r': '0deg' } }, chip(p.id, 30), h('span.im-fname', p.name), h('span.pill', imp ? 'IMPOSTER' : 'CREW')),
        h('div.stk.c-lilac.im-over', { style: { '--r': `${(i % 3) - 1}deg`, animationDelay: `${700 + i * 380}ms` } }, chip(p.id, 30), h('span.im-fname', p.name), h('span.pill', '?')));
    });

    const tallyRows = Object.entries(Object.values(pub.votes || {}).reduce((a, t) => ({ ...a, [t]: (a[t] || 0) + 1 }), {}))
      .sort((a, b) => b[1] - a[1]).map(([id, c]) => h('div.im-trow', chip(id, 28), h('span.im-fname', nameOf(id)),
        h('span.im-dots', Array.from({ length: c }, (_, k) => h('i.stk--slap', { style: { animationDelay: `${300 + k * 120}ms` } })))));

    const canAgain = online ? ctx.me === players[0].id : true;
    screen(
      h('div.im-scroll',
        h('div.stk.im-head.stk--slap', { class: win ? 'c-pink' : 'c-lime', style: { '--r': '-1.5deg' } },
          h('div.print.im-headline', win ? (multi ? 'Imposters win' : 'Imposter wins') : 'Crew wins'),
          h('p', reasonText)),
        h('div.paper.im-wordcard', h('div.label', 'The word was'), h('div.print.im-word', pub.word), ui.tape(pub.categoryName, { size: 'var(--t-sm)' })),
        h('span.label.on-kraft', 'Roles'),
        h('div.im-flips', flips),
        tallyRows.length ? [h('span.label.on-kraft', 'Votes'), h('div.im-tally', tallyRows)] : null),
      canAgain ? ui.button('Play again', () => { if (online) act('again'); else startLocal(pub.round); }, { color: 'sun', size: 'xl', block: true })
        : h('p.im-note.on-kraft.im-wait', 'Waiting for the host to start the next round…'),
      ui.button('Done', () => ctx.exit(), { color: 'white', block: true }),
    );
    // sounds: peels in sequence, then the verdict
    players.forEach((_, i) => later(() => sound.play('peel', { volume: 0.4, vary: true }), 700 + i * 380));
    later(() => {
      if (win) { sound.play('boom', { volume: 0.7 }); haptic('boom'); } else { ctx.celebrate({ count: 90 }); }
    }, 700 + players.length * 380 + 200);
  }

  // ---------- go ----------
  if (online) { if (!pub) dealing(); } else startLocal();

  return () => {
    alive = false; gen++;
    clearInterval(loop);
    timeouts.forEach(clearTimeout); timeouts.clear();
    offs.forEach((o) => { try { o?.(); } catch { /* ignore */ } });
    try { stopHost?.(); } catch { /* ignore */ }
    document.querySelectorAll('.curtain').forEach((c) => c.remove());
  };
}
