// Two Truths & a Lie: own phones only. The host's phone runs engine.js; everyone renders the public view
// plus their own private view (their statements while writing, their vote while guessing).
import { engine, MAX_LEN, cleanText } from './engine.js';
import { THEMES, TIPS } from './data.js';
import './style.css';

export function mount(root, ctx) {
  const { h, ui, sound, haptic } = ctx;

  if (ctx.mode !== 'online' || !ctx.room) {
    root.append(ctx.topbar('Two Truths & a Lie'), h('div.stage.tt-stage',
      h('div.tt-center',
        h('div.stk.c-lilac.tt-ready', h('div.print.tt-ready__title', 'Own phones only'),
          h('p.tt-ready__sub', 'Open a room and play Two Truths & a Lie with everyone on their own phone.'))),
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
  let ticked = -1;

  // writing draft survives screen rebuilds
  let draft = ['', '', ''];
  let lie = -1;
  let pending = false;
  let autoSent = false;
  let tipN = Math.floor(Math.random() * TIPS.length);
  // voting
  let localVote = null;
  let voteFor = -1;

  const offs = [];
  const timeouts = new Set();
  const later = (fn, ms) => { const t = setTimeout(() => { timeouts.delete(t); if (alive) fn(); }, ms); timeouts.add(t); return t; };

  const body = h('div.stage.tt-stage');
  root.append(ctx.topbar('Two Truths & a Lie', { sub: 'Own phones' }), body);
  const setSub = (text) => { const t = root.querySelector('.topbar__title small'); if (t && t.textContent !== text) t.textContent = text; };

  // ---------- plumbing ----------
  const startHost = () => { stopHost = ctx.runHost(engine, { options: { ...ctx.options, hostId: ctx.me } }); };
  if (ctx.isHost) startHost();
  offs.push(ctx.room.onState((p) => { pub = p || null; update(); }));
  offs.push(ctx.room.onPriv((m) => { mine = m || null; update(); }));

  let raf = 0;
  const frame = (t) => {
    if (!alive) return;
    raf = requestAnimationFrame(frame);
    if (keyNow() !== cur?.key) update();
    cur?.frame?.(t);
  };
  raf = requestAnimationFrame(frame);

  // ---------- helpers ----------
  const arr = (x) => (Array.isArray(x) ? x : x && typeof x === 'object' ? Object.values(x) : []); // Firebase drops empty arrays
  const players = () => arr(pub?.players);
  const byId = (id) => players().find((p) => p.id === id) || { id, name: 'Someone', color: '#ffffff' };
  const inGame = () => !pub || players().some((p) => p.id === meId);
  const chip = (p, size = 28) => ui.playerChip(p, size);
  const myPriv = () => (mine && pub && mine.i === pub.i ? mine : null);
  const nameOf = (id) => (id === meId ? 'You' : byId(id).name);

  function timerParts() {
    const fill = h('div.tt-bar__fill');
    const bar = h('div.tt-bar', { role: 'progressbar', 'aria-label': 'Time left' }, fill);
    const secs = h('div.tt-secs.print', '');
    return { fill, bar, secs };
  }

  function runTimer(tp, endsAt, total, quiet) {
    const t = now();
    if (endsAt == null) { tp.fill.style.transform = 'scaleX(1)'; tp.secs.textContent = String(Math.round(total / 1000)); return; }
    const left = endsAt - t;
    const f = Math.max(0, Math.min(1, left / total));
    tp.fill.style.transform = `scaleX(${f})`;
    const s = Math.max(0, Math.ceil(left / 1000));
    if (tp.secs.textContent !== String(s)) tp.secs.textContent = String(s);
    const hot = left <= 5000;
    tp.bar.classList.toggle('tt-bar--hot', hot);
    tp.secs.classList.toggle('tt-secs--hot', hot);
    if (hot && !quiet && s >= 1 && s <= 3 && s !== ticked) {
      ticked = s;
      sound.play('tick', { volume: 0.5 }); haptic('tick');
    }
  }

  function whoRow(ids) {
    const done = arr(ids);
    return players().map((p) => h('span.tt-who__p', { class: done.includes(p.id) ? 'is-in' : '', title: p.name },
      chip(p, 32), done.includes(p.id) ? h('span.tt-who__tick', '✓') : null));
  }

  // ---------- which screen ----------
  function keyNow() {
    if (!pub) return 'wait';
    if (pub.phase === 'write') return 'w';
    if (pub.phase === 'vote') return `v${pub.i}`;
    if (pub.phase === 'reveal') return `r${pub.i}`;
    return 'done';
  }

  function update() {
    if (!alive) return;
    const key = keyNow();
    if (!cur || cur.key !== key) {
      cur?.destroy?.();
      if (key === 'wait') { doneHandled = false; draft = ['', '', '']; lie = -1; pending = false; autoSent = false; localVote = null; voteFor = -1; }
      ticked = -1;
      cur = build(key);
      body.replaceChildren(cur.el);
      setSub(key === 'w' ? 'Write 3 statements'
        : key[0] === 'v' || key[0] === 'r' ? `Spotlight ${pub.i + 1} of ${pub.total}`
          : key === 'done' ? 'Final scores' : 'Own phones');
      cur.enter?.();
    }
    cur.patch?.();
  }

  function build(key) {
    if (key === 'wait') return buildWait();
    if (key === 'w') return buildWrite();
    if (key[0] === 'v') return buildVote();
    if (key[0] === 'r') return buildReveal();
    return buildDone();
  }

  function buildWait() {
    return {
      key: 'wait',
      el: h('div.tt-center',
        h('div.stk.c-lilac.tt-ready.stk--slap', { style: { '--r': '-2deg' } },
          h('div.label', 'Two Truths & a Lie'),
          h('div.print.tt-ready__title', 'Getting ready…')),
        h('p.tt-ready__note', 'Waiting for the host’s phone…')),
    };
  }

  // ---------- write ----------
  function buildWrite() {
    const tp = timerParts();
    const err = h('div.tt-err', { role: 'alert' });
    err.hidden = true;
    let lastFocus = 0;
    const inputs = [];
    const counts = [];
    const lieBtns = [];
    const rows = [0, 1, 2].map((k) => {
      const input = h('input.input.tt-input', {
        type: 'text', maxlength: String(MAX_LEN), enterkeyhint: k === 2 ? 'done' : 'next', autocomplete: 'off',
        autocapitalize: 'sentences', spellcheck: 'false', id: `tt-s${k}`, placeholder: k === 0 ? 'Something about you…' : 'Another one…',
        'aria-label': `Statement ${k + 1}`,
        oninput: () => { draft[k] = input.value.slice(0, MAX_LEN); err.hidden = true; patch(); },
        onfocus: () => { lastFocus = k; },
        onkeydown: (e) => { if (e.key === 'Enter') { e.preventDefault(); if (k < 2) inputs[k + 1].focus(); else input.blur(); } },
      });
      input.value = draft[k];
      inputs.push(input);
      const count = h('span.tt-chars', '');
      counts.push(count);
      const lieBtn = h('button.tt-lie', { type: 'button', 'aria-pressed': 'false', onclick: () => { lie = lie === k ? -1 : k; err.hidden = true; sound.play('tap', { volume: 0.5 }); haptic('select'); patch(); } },
        h('span.tt-lie__box', ''), h('span.tt-lie__t', 'This is the lie'));
      lieBtns.push(lieBtn);
      return h('div.tt-st', h('label.label.on-kraft', { for: `tt-s${k}` }, `Statement ${k + 1}`), input, h('div.tt-st__row', lieBtn, count));
    });

    // idea starters
    let themeId = THEMES[0].id;
    const themeRow = h('div.tt-themes');
    const itemList = h('div.tt-items');
    const ideas = h('div.stk.c-white.tt-ideas');
    ideas.hidden = true;
    function drawIdeas() {
      themeRow.replaceChildren(...THEMES.map((t) => h('button.pill.tt-theme', { type: 'button', class: t.id === themeId ? 'is-on' : '', onclick: () => { themeId = t.id; drawIdeas(); } }, t.label)));
      const th = THEMES.find((t) => t.id === themeId);
      itemList.replaceChildren(...th.items.map((text) => h('button.tt-item', { type: 'button', onclick: () => useIdea(text) }, text)));
    }
    ideas.append(themeRow, itemList, h('small.tt-ideas__note', 'Tap one, then change it so it is true for you (or a good lie).'));
    drawIdeas();
    const ideasBtn = ui.button('Need ideas?', () => { ideas.hidden = !ideas.hidden; ideasBtn.setAttribute('aria-expanded', String(!ideas.hidden)); }, { color: 'white', block: true, sfx: 'tap' });
    ideasBtn.setAttribute('aria-expanded', 'false');
    function useIdea(text) {
      let k = draft.findIndex((d) => !d.trim());
      if (k < 0) k = lastFocus;
      draft[k] = text.slice(0, MAX_LEN);
      inputs[k].value = draft[k];
      err.hidden = true;
      sound.play('pop', { volume: 0.4 });
      patch();
      inputs[k].focus();
    }

    const lockBtn = ui.button('Lock it in', () => submit(), { color: 'sun', size: 'xl', block: true, sfx: null });
    const tip = h('p.tt-tip', `Tip: ${TIPS[tipN % TIPS.length]}`);
    const locked = h('div.stk.c-white.tt-locked', { style: { '--r': '-1deg' } },
      h('div.label', 'Your three'), h('div.tt-locked__list'), h('small', 'Locked in. Waiting for the others.'));
    const form = h('div.tt-form', rows, h('div.tt-formrow', err), lockBtn, ideasBtn, ideas, tip);
    const status = h('div.tt-status', { 'aria-live': 'polite' });
    const who = h('div.tt-who');
    const startBtn = ui.button('Start without the rest', () => { ctx.room.send('start', {}); sound.play('whoosh', { volume: 0.4 }); }, { color: 'white', block: true, sfx: null });
    const startRow = h('div.tt-startrow', startBtn);
    startRow.hidden = true;
    const el = h('div.tt-scroll',
      h('div.tt-meta', h('span.pill', 'Write'), h('span.tt-meta__gap'), tp.secs),
      tp.bar,
      h('p.tt-lead', 'Write 3 things about yourself. Two true, one lie. Mark the lie.'),
      form, locked, status, who, startRow);

    const texts = () => draft.map((d) => cleanText(d));
    const valid = () => texts().every((t) => t.length > 0) && lie >= 0;
    const isLocked = () => !!(mine && mine.sub);
    const isClosed = () => pub && pub.endsAt != null && now() > pub.endsAt + 1000;

    function showErr(text) {
      err.textContent = text; err.hidden = false;
      err.animate([{ transform: 'translateX(-6px)' }, { transform: 'translateX(6px)' }, { transform: 'translateX(0)' }], { duration: 220 });
    }

    function submit() {
      if (!pub || pub.phase !== 'write' || !inGame() || pending || isLocked()) return;
      if (!texts().every((t) => t.length > 0)) { showErr('Fill in all three statements.'); haptic('fail'); return; }
      if (lie < 0) { showErr('Mark which one is the lie.'); haptic('fail'); return; }
      pending = true;
      ctx.room.send('submit', { s: texts().map((t) => t.slice(0, MAX_LEN)), lie });
      sound.play('sticker', { volume: 0.7 }); haptic('select');
      document.activeElement?.blur?.();
      later(() => { if (pending) { pending = false; cur?.patch?.(); } }, 5000);
      patch();
    }

    let closedSeen = null;
    function patch() {
      if (!pub || pub.phase !== 'write') return;
      const lk = isLocked();
      if (lk) pending = false;
      const playing = inGame();
      const closed = !!isClosed();
      closedSeen = closed;
      form.hidden = lk || !playing;
      locked.hidden = !lk;
      if (lk) {
        const lst = locked.querySelector('.tt-locked__list');
        const sub = mine.sub;
        lst.replaceChildren(...arr(sub.s).map((t, k) => h('div.tt-locked__i', { class: sub.lie === k ? 'is-lie' : '' }, h('span', t), sub.lie === k ? h('span.pill.tt-locked__tag', 'lie') : null)));
      }
      inputs.forEach((inp, k) => {
        inp.disabled = pending || closed;
        counts[k].textContent = `${draft[k].length}/${MAX_LEN}`;
        lieBtns[k].classList.toggle('is-on', lie === k);
        lieBtns[k].setAttribute('aria-pressed', lie === k ? 'true' : 'false');
        lieBtns[k].disabled = pending || closed;
      });
      lockBtn.disabled = pending || closed;
      const lbl = lockBtn.querySelector('span');
      const txt = pending ? 'Sending…' : 'Lock it in';
      if (lbl && lbl.textContent !== txt) lbl.textContent = txt;
      const n = arr(pub.submitted).length;
      const total = players().length;
      status.textContent = !playing ? 'You joined late. Watching this game.'
        : lk ? `Waiting for the others (${n}/${total})`
          : closed ? 'Time’s up!' : `${n}/${total} locked in`;
      who.replaceChildren(...whoRow(pub.submitted));
      // the host can start early once someone has written
      startRow.hidden = !(ctx.isHost && n > 0 && n < total);
    }

    return {
      key: 'w',
      el,
      patch,
      enter() { sound.play('whoosh', { volume: 0.35 }); },
      frame() {
        if (!pub || pub.phase !== 'write') return;
        runTimer(tp, pub.endsAt, pub.writeMs || 120000, isLocked() || !inGame());
        if (!!isClosed() !== closedSeen) patch();
        // filled in everything but never pressed the button: send it at the buzzer
        if (!autoSent && pub.endsAt != null && now() >= pub.endsAt - 400 && inGame() && !isLocked() && !pending && valid()) {
          autoSent = true;
          submit();
        }
      },
    };
  }

  // ---------- vote ----------
  function buildVote() {
    const r = pub;
    if (voteFor !== r.i) { localVote = null; voteFor = r.i; }
    const spotP = byId(r.spot);
    const iAmSpot = r.spot === meId;
    const tp = timerParts();
    const texts = arr(r.opts);
    const status = h('div.tt-status', { 'aria-live': 'polite' });
    const who = h('div.tt-who');
    const btns = texts.map((text, k) => h('button.stk.press.tt-ans', { type: 'button', onclick: () => choose(k), style: { '--r': `${((k % 3) - 1) * 0.8}deg` } },
      h('span.tt-ans__n.print', String(k + 1)), h('span.tt-ans__t', text), h('span.pill.tt-ans__tag', 'lie')));
    const head = iAmSpot
      ? h('div.stk.c-lilac.tt-spot', h('div.label', 'You’re in the spotlight'), h('small', 'Poker face. Everyone is guessing your lie.'))
      : h('div.stk.c-lilac.tt-spot', h('div.tt-spot__who', chip(spotP, 34), h('span.print.tt-spot__name', spotP.name)), h('small', 'Which one is the lie?'));
    const el = h('div.tt-scroll',
      h('div.tt-meta', h('span.pill', `${r.i + 1} / ${r.total}`), h('span.tt-meta__gap'), tp.secs),
      tp.bar, head,
      h('div.tt-answers', btns), status, who);

    const serverVote = () => { const pm = myPriv(); return pm && typeof pm.vote === 'number' ? pm.vote : null; };
    const picked = () => serverVote() ?? localVote;

    function choose(k) {
      if (!pub || pub.phase !== 'vote' || !inGame() || iAmSpot || picked() != null || now() > pub.endsAt + 500) return;
      localVote = k; voteFor = pub.i;
      sound.play('sticker', { volume: 0.6 }); haptic('select');
      ctx.room.send('vote', { i: k });
      const round = pub.i;
      later(() => { if (voteFor === round && serverVote() == null && pub?.phase === 'vote') { localVote = null; cur?.patch?.(); } }, 5000);
      patch();
    }

    let closedSeen = null;
    function patch() {
      if (!pub || pub.phase !== 'vote') return;
      const pk = picked();
      const lk = pk != null;
      const closed = now() > pub.endsAt;
      closedSeen = closed;
      const playing = inGame();
      const lieAt = iAmSpot && mine && mine.i === pub.i ? mine.lieAt : -1;
      btns.forEach((b, k) => {
        b.disabled = iAmSpot || lk || !playing || closed;
        b.classList.toggle('tt-ans--picked', lk && pk === k);
        b.classList.toggle('tt-ans--dim', lk && pk !== k);
        b.classList.toggle('tt-ans--lie', iAmSpot && lieAt === k);
        b.setAttribute('aria-pressed', lk && pk === k ? 'true' : 'false');
      });
      const n = arr(pub.voted).length;
      const total = Math.max(0, players().length - 1);
      status.textContent = !playing ? 'You joined late. Watching this round.'
        : iAmSpot ? `${n}/${total} guesses in`
          : lk ? `Locked in. Waiting for the others (${n}/${total})`
            : closed ? 'Time’s up!' : 'Tap the statement you think is the lie';
      status.classList.toggle('tt-status--locked', lk);
      who.replaceChildren(...whoRow(pub.voted));
    }

    return {
      key: `v${r.i}`,
      el,
      patch,
      enter() { sound.play('deal', { volume: 0.45 }); },
      frame() {
        if (!pub || pub.phase !== 'vote') return;
        runTimer(tp, pub.endsAt, pub.voteMs || 30000, picked() != null || iAmSpot || !inGame());
        if ((now() > pub.endsAt) !== closedSeen) patch();
      },
    };
  }

  // ---------- reveal ----------
  function buildReveal() {
    const r = pub;
    const res = r.result || {};
    const texts = arr(r.opts);
    const votes = res.votes && typeof res.votes === 'object' ? res.votes : {};
    const right = arr(res.right);
    const fooled = arr(res.fooled);
    const gain = res.gain || {};
    const spotP = byId(res.spot ?? r.spot);
    const iAmSpot = spotP.id === meId;
    const myVote = votes[meId];
    const iRight = right.includes(meId);

    const cards = texts.map((t, k) => {
      const isLie = k === res.lieAt;
      const pickers = Object.keys(votes).filter((id) => votes[id] === k);
      return h('div.stk.tt-card.stk--slap', { class: isLie ? 'c-pink tt-card--lie' : 'c-white', style: { '--r': `${isLie ? -1.2 : (k % 2 ? 0.8 : -0.6)}deg`, '--d': `${k * 120}ms` } },
        h('div.tt-card__top',
          h('span.tt-card__n.print', String(k + 1)),
          h('span.tt-card__t', t),
          h('span.tt-stamp.print', { class: isLie ? 'tt-stamp--lie' : 'tt-stamp--true' }, isLie ? 'LIE' : 'TRUE')),
        pickers.length
          ? h('div.tt-chips', pickers.map((id, n) => h('span.tt-chip', { class: (isLie ? 'tt-chip--right' : 'tt-chip--wrong') + (id === meId ? ' tt-chip--me' : ''), style: { animationDelay: `${900 + n * 120}ms` } },
            chip(byId(id), 22), h('span.tt-chip__n', nameOf(id)))))
          : h('div.tt-chips.tt-chips--none', h('small', 'No guesses')));
    });

    const gSpot = gain[spotP.id] || 0;
    const headline = iAmSpot
      ? (fooled.length ? `You fooled ${fooled.length} ${fooled.length === 1 ? 'person' : 'people'}!` : 'Nobody was fooled.')
      : myVote == null ? 'You did not guess in time.' : iRight ? 'You spotted the lie!' : 'You fell for it!';
    const gains = [];
    if (gSpot) gains.push(`${iAmSpot ? 'You' : spotP.name} +${gSpot}`);
    if (!iAmSpot && iRight) gains.push('You +1');
    const banner = h('div.stk.tt-banner.stk--slap', { class: iAmSpot ? (fooled.length ? 'c-sun' : 'c-white') : iRight ? 'c-lime' : 'c-white', style: { '--r': '-1.5deg' } },
      h('div.label', `${spotP.name}’s statements`), h('div.print.tt-banner__t', headline),
      h('small', gains.length ? gains.join(' · ') : 'No points this time'));
    const sum = h('div.tt-sum',
      h('span.pill', `Spotted it: ${right.length ? right.map(nameOf).join(', ') : 'nobody'}`),
      h('span.pill', `Fooled: ${fooled.length ? fooled.map(nameOf).join(', ') : 'nobody'}`));
    const nextEl = h('div.tt-next.label', '');
    const hostBtn = ctx.isHost ? ui.button(r.i + 1 >= r.total ? 'Final results' : 'Next player', () => { ctx.room.send('next', {}); }, { color: 'sun', block: true, sfx: 'tap' }) : null;
    const el = h('div.tt-scroll', banner, h('div.tt-answers', cards), sum, h('div.tt-foot', nextEl, hostBtn));

    return {
      key: `r${r.i}`,
      el,
      enter() {
        sound.play('flip', { volume: 0.6 });
        later(() => {
          sound.play('sticker', { volume: 0.6 });
          if (iRight || (iAmSpot && fooled.length)) { sound.play('correct', { volume: 0.8 }); haptic('success'); } else if (myVote != null || iAmSpot) { sound.play('wrong', { volume: 0.7 }); haptic('fail'); }
        }, 650);
      },
      frame() {
        if (!pub || pub.phase !== 'reveal' || pub.nextAt == null) return;
        const s = Math.max(0, Math.ceil((pub.nextAt - now()) / 1000));
        const txt = pub.i + 1 >= pub.total ? `Final results in ${s}s` : `Next spotlight in ${s}s`;
        if (nextEl.textContent !== txt) nextEl.textContent = txt;
      },
    };
  }

  // ---------- final ----------
  function awardCard(title, color, ids, counts, line, none) {
    const list = arr(ids);
    return h(`div.stk.tt-award.${color}`, { style: { '--r': color === 'c-pink' ? '-1.5deg' : '1.5deg' } },
      h('div.label', title),
      list.length
        ? [h('div.tt-award__who', list.map((id) => h('span.tt-award__p', chip(byId(id), 30), h('span.tt-award__n', byId(id).name)))),
          h('small', line(counts?.[list[0]] || 0))]
        : h('small', none));
  }

  function buildDone() {
    const d = pub;
    const sc = d.scores || {};
    const board = players().map((p) => ({ ...p, score: sc[p.id] || 0 })).sort((a, b) => b.score - a.score)
      .map((p, i, a) => ({ ...p, rank: i > 0 && a[i - 1].score === p.score ? a[i - 1].rank : i }));
    const me = board.find((x) => x.id === meId);
    const top = board.slice(0, 3);
    const order = top.length === 3 ? [1, 0, 2] : top.length === 2 ? [1, 0] : [0];
    const heights = ['112px', '78px', '58px'];
    const podium = h('div.tt-podium', order.filter((idx) => top[idx]).map((idx) => {
      const x = top[idx];
      return h('div.tt-pod', { class: `tt-pod--${idx + 1}` },
        chip(x, idx === 0 ? 56 : 44),
        h('div.tt-pod__name', x.name),
        h(`div.stk.tt-pod__block.c-${idx === 0 ? 'sun' : idx === 1 ? 'sky' : 'tang'}`, { style: { height: heights[idx] } },
          h('span.print', String(x.rank + 1)), h('small', String(x.score))));
    }));
    const plural = (n, one, many) => `${n} ${n === 1 ? one : many}`;
    const aw = d.awards || {};
    const awards = h('div.tt-awards',
      awardCard('Best liar', 'c-pink', aw.liar, d.fooled, (n) => `fooled ${plural(n, 'guess', 'guesses')}`, 'Nobody fooled anyone. Too honest!'),
      awardCard('Lie detector', 'c-lime', aw.detector, d.caught, (n) => `caught ${plural(n, 'lie', 'lies')}`, 'Nobody caught a single lie.'));
    const skipped = arr(d.skipped);
    const rest = board.slice(3);
    const youLine = me ? h('div.stk.c-white.tt-you', h('span.label', 'You finished'), h('span.print', `#${me.rank + 1}`), h('span.tt-you__s', `${me.score} pts`)) : null;
    const again = ctx.isHost
      ? ui.button('Play again', () => restart(), { color: 'sun', size: 'xl', block: true, sfx: 'sticker' })
      : ui.button('Waiting for host', null, { color: 'sun', size: 'xl', block: true, disabled: true, sfx: null });
    const el = h('div.tt-scroll',
      h('div.tt-title.print', 'Final podium'),
      podium, youLine, awards,
      rest.length ? h('div.tt-rest', rest.map((x) => h('div.stk.tt-row', { class: x.id === meId ? 'c-sun' : 'c-white' },
        h('span.tt-row__rank.print', String(x.rank + 1)), chip(x, 34), h('span.tt-row__name', x.name), h('span.tt-row__s.print', String(x.score))))) : null,
      skipped.length ? h('p.tt-skipped', `No statements from ${skipped.map((id) => byId(id).name).join(', ')}, so no spotlight for them.`) : null,
      h('div.tt-foot', again, ui.button('Done', () => ctx.exit(), { color: 'white', block: true })));
    return {
      key: 'done',
      el,
      enter() {
        if (doneHandled) return;
        doneHandled = true;
        if (me && me.rank < 3) ctx.celebrate({ count: 110 });
        else { sound.play('pop', { volume: 0.7 }); haptic('heavy'); }
      },
    };
  }

  function restart() {
    if (!ctx.isHost) return;
    stopHost?.();
    doneHandled = false; draft = ['', '', '']; lie = -1; pending = false; autoSent = false; localVote = null; voteFor = -1;
    tipN++;
    startHost();
  }

  return () => {
    alive = false;
    cancelAnimationFrame(raf);
    timeouts.forEach(clearTimeout); timeouts.clear();
    stopHost?.();
    offs.forEach((o) => { try { o?.(); } catch { /* ignore */ } });
    cur?.destroy?.();
  };
}
