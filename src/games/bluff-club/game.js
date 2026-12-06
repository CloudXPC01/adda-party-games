// Bluff Club: own phones only. The host's phone runs engine.js; everyone renders the public view
// plus their own private view (their fake, their vote, which answer is theirs).
import { engine, MAX_LEN, PTS_FOOL, PTS_TRUTH, norm, cleanText } from './engine.js';
import './style.css';

const BLANK = '___';

export function mount(root, ctx) {
  const { h, ui, sound, haptic } = ctx;

  if (ctx.mode !== 'online' || !ctx.room) {
    root.append(ctx.topbar('Bluff Club'), h('div.stage.bc-stage',
      h('div.bc-center',
        h('div.stk.c-cobalt.bc-ready', h('div.print.bc-ready__title', 'Own phones only'), h('p.bc-ready__sub', 'Open a room and play Bluff Club with everyone on their own phone.'))),
      ui.button('Done', () => ctx.exit(), { color: 'white', block: true })));
    return () => {};
  }

  const meId = ctx.me;
  const now = () => ctx.room.now();

  let alive = true;
  let pub = null;            // public view
  let mine = null;           // private view
  let cur = null;            // { key, el, frame(), patch(), enter() }
  let stopHost = null;
  let doneHandled = false;
  let ticked = -1;

  // writing (per round)
  let draft = '';
  let draftFor = -1;
  let pending = false;       // a fake is on its way to the host
  let pendingRej = 0;        // host's "that's the real answer" count when we sent it
  let autoSentFor = -1;
  // voting (per round)
  let localVote = null;
  let voteFor = -1;

  const offs = [];
  const timeouts = new Set();
  const tweens = [];
  const later = (fn, ms) => { const t = setTimeout(() => { timeouts.delete(t); if (alive) fn(); }, ms); timeouts.add(t); return t; };

  const body = h('div.stage.bc-stage');
  root.append(ctx.topbar('Bluff Club', { sub: 'Own phones' }), body);
  const setSub = (text) => { const t = root.querySelector('.topbar__title small'); if (t && t.textContent !== text) t.textContent = text; };

  // ---------- plumbing ----------
  const startHost = () => { stopHost = ctx.runHost(engine); };
  if (ctx.isHost) startHost();
  offs.push(ctx.room.onState((p) => { pub = p || null; update(); }));
  offs.push(ctx.room.onPriv((m) => { mine = m || null; update(); }));

  let raf = 0;
  const frame = (t) => {
    if (!alive) return;
    raf = requestAnimationFrame(frame);
    // phases also change purely by the clock (countdown done, reveal over), so check the key every frame
    if (keyNow() !== cur?.key) update();
    cur?.frame?.(t);
    for (let i = tweens.length - 1; i >= 0; i--) {
      const tw = tweens[i];
      const f = Math.min(1, (t - tw.t0) / tw.dur);
      tw.el.textContent = String(Math.round(tw.from + (tw.to - tw.from) * (1 - (1 - f) * (1 - f))));
      if (f >= 1) tweens.splice(i, 1);
    }
  };
  raf = requestAnimationFrame(frame);

  // ---------- helpers ----------
  const arr = (x) => (Array.isArray(x) ? x : x && typeof x === 'object' ? Object.values(x) : []); // Firebase drops empty arrays
  const players = () => arr(pub?.players);
  const byId = (id) => players().find((p) => p.id === id) || { id, name: 'Someone', color: '#ffffff' };
  const inGame = () => !pub || players().some((p) => p.id === meId);
  /** My private view, only if it belongs to the round on screen. */
  const myPriv = () => (mine && pub && mine.i === pub.i ? mine : null);
  const chip = (p, size = 28) => ui.playerChip(p, size);

  function questionText(q, fill = null) {
    const parts = String(q || '').split(BLANK);
    const blank = h('span.bc-blank', { class: fill ? 'bc-blank--fill' : '' }, fill || '   ');
    if (parts.length < 2) return h('p.bc-qtext', q, ' ', blank);
    return h('p.bc-qtext', parts[0], blank, parts.slice(1).join(BLANK));
  }

  function timerParts() {
    const fill = h('div.bc-bar__fill');
    const bar = h('div.bc-bar', { role: 'progressbar', 'aria-label': 'Time left' }, fill);
    const secs = h('div.bc-secs.print', '');
    return { fill, bar, secs };
  }

  function runTimer(tp, startedAt, endsAt, quiet) {
    const t = now();
    const total = Math.max(1, endsAt - startedAt);
    const left = endsAt - t;
    const f = t < startedAt ? 1 : Math.max(0, Math.min(1, left / total));
    tp.fill.style.transform = `scaleX(${f})`;
    const s = Math.max(0, Math.ceil((t < startedAt ? total : left) / 1000));
    if (tp.secs.textContent !== String(s)) tp.secs.textContent = String(s);
    const hot = t >= startedAt && left <= 5000;
    tp.bar.classList.toggle('bc-bar--hot', hot);
    tp.secs.classList.toggle('bc-secs--hot', hot);
    if (hot && !quiet && s >= 1 && s <= 3 && s !== ticked) {
      ticked = s;
      sound.play('tick', { volume: 0.5 }); haptic('tick');
    }
  }

  function whoRow(ids) {
    const done = arr(ids);
    return players().map((p) => h('span.bc-who__p', { class: done.includes(p.id) ? 'is-in' : '', title: p.name },
      chip(p, 32), done.includes(p.id) ? h('span.bc-who__tick', '✓') : null));
  }

  function nameList(ids) {
    const names = arr(ids).map((id) => (id === meId ? 'you' : byId(id).name));
    if (names.length <= 1) return names[0] || '';
    return `${names.slice(0, -1).join(', ')} and ${names[names.length - 1]}`;
  }

  // ---------- which screen ----------
  function keyNow() {
    if (!pub) return 'wait';
    if (pub.phase === 'ready') return 'ready';
    if (pub.phase === 'write') return pub.i === 0 && now() < pub.startedAt ? 'ready' : `w${pub.i}`;
    if (pub.phase === 'vote') return `v${pub.i}`;
    if (pub.phase === 'reveal') return now() < pub.boardAt ? `r${pub.i}` : `b${pub.i}`;
    return 'done';
  }

  function update() {
    if (!alive) return;
    const key = keyNow();
    if (!cur || cur.key !== key) {
      cur?.destroy?.();
      if (key === 'ready' || key === 'wait') {
        doneHandled = false; draftFor = -1; voteFor = -1; autoSentFor = -1; pending = false; localVote = null;
      }
      tweens.length = 0;
      ticked = -1;
      cur = build(key);
      body.replaceChildren(cur.el);
      setSub(key === 'done' ? 'Final scores' : key[0] === 'w' || key[0] === 'v' || key[0] === 'r' || key[0] === 'b' ? `Round ${pub.i + 1} of ${pub.total}` : 'Own phones');
      cur.enter?.();
    }
    cur.patch?.();
  }

  function build(key) {
    if (key === 'wait') return buildReady(false);
    if (key === 'ready') return buildReady(true);
    if (key[0] === 'w') return buildWrite();
    if (key[0] === 'v') return buildVote();
    if (key[0] === 'r') return buildReveal();
    if (key[0] === 'b') return buildBoard();
    return buildDone();
  }

  // ---------- get ready ----------
  function buildReady(hasState) {
    const num = h('div.bc-count.print', '');
    const el = h('div.bc-center',
      h('div.stk.c-cobalt.bc-ready.stk--slap', { style: { '--r': '-2deg' } },
        h('div.label', 'Bluff Club'),
        h('div.print.bc-ready__title', hasState ? 'Get ready…' : 'Shuffling questions…'),
        hasState ? num : null),
      h('p.bc-ready__note', hasState
        ? `${pub.total} rounds. Write a fake answer, then spot the real one.`
        : 'Waiting for the host’s phone…'));
    let last = '';
    return {
      key: hasState ? 'ready' : 'wait',
      el,
      frame() {
        if (!pub || pub.phase !== 'write') return;
        const s = Math.max(0, Math.ceil((pub.startedAt - now()) / 1000));
        const txt = s > 0 ? String(s) : 'Go!';
        if (txt !== last) {
          last = txt; num.textContent = txt;
          if (s > 0 && s <= 3) { sound.play('tick', { volume: 0.6 }); haptic('tick'); }
          num.animate([{ transform: 'scale(1.5)', opacity: 0 }, { transform: 'scale(1)', opacity: 1 }], { duration: 260, easing: 'cubic-bezier(.3,1.6,.5,1)' });
        }
      },
    };
  }

  // ---------- write a fake ----------
  function buildWrite() {
    const r = pub;
    if (draftFor !== r.i) { draft = ''; draftFor = r.i; pending = false; }
    const tp = timerParts();
    const err = h('div.bc-err', { role: 'alert' });
    const count = h('span.bc-count-chars', '');
    const input = h('input.input.bc-input', {
      type: 'text', maxlength: String(MAX_LEN), enterkeyhint: 'done', autocomplete: 'off', autocapitalize: 'sentences',
      spellcheck: 'false', placeholder: 'A believable fake answer', 'aria-label': 'Your fake answer',
      oninput: () => { draft = input.value.slice(0, MAX_LEN); err.textContent = ''; err.hidden = true; patch(); },
      onkeydown: (e) => { if (e.key === 'Enter') { e.preventDefault(); submit(); } },
    });
    input.value = draft;
    err.hidden = true;
    const lockBtn = ui.button('Lock it in', () => submit(), { color: 'sun', size: 'xl', block: true, sfx: null });
    const form = h('div.bc-form',
      h('label.label.on-kraft.bc-form__label', { for: 'bc-fake' }, 'Your fake answer'),
      input,
      h('div.bc-form__row', err, count),
      lockBtn);
    input.id = 'bc-fake';
    const mineT = h('div.bc-mine__t', '');
    const locked = h('div.stk.c-white.bc-mine', { style: { '--r': '-1deg' } },
      h('div.label', 'Your fake'), mineT, h('small', 'Locked in. Nobody sees who wrote what until the reveal.'));
    const status = h('div.bc-status', { 'aria-live': 'polite' });
    const who = h('div.bc-who');
    const el = h('div.bc-scroll',
      h('div.bc-meta', h('span.pill', `Round ${r.i + 1} / ${r.total}`), h('span.bc-meta__gap'), tp.secs),
      tp.bar,
      h('div.paper.bc-qcard', questionText(r.q)),
      form, locked, status, who);

    const valid = () => cleanText(draft).length > 0 && norm(draft).length > 0;
    const isLocked = () => { const pm = myPriv(); return !!(pm && pm.fake); };

    function showErr(text) {
      err.textContent = text; err.hidden = false;
      err.animate([{ transform: 'translateX(-6px)' }, { transform: 'translateX(6px)' }, { transform: 'translateX(0)' }], { duration: 220 });
    }

    function submit() {
      if (!pub || pub.phase !== 'write' || !inGame() || pending || isLocked()) return;
      const t = now();
      if (t < pub.startedAt) return;
      if (!valid()) { showErr('Write something first.'); haptic('fail'); return; }
      pending = true;
      pendingRej = myPriv()?.rej || 0;
      ctx.room.send('fake', { text: cleanText(draft).slice(0, MAX_LEN) });
      sound.play('pop', { volume: 0.7 }); haptic('select');
      input.blur();
      const round = r.i;
      later(() => { if (pending && draftFor === round) { pending = false; cur?.patch?.(); } }, 5000); // network hiccup: let them retry
      patch();
    }

    let startedSeen = null;
    let closedSeen = null;
    function patch() {
      if (!pub || pub.phase !== 'write') return;
      const pm = myPriv();
      const lk = !!(pm && pm.fake);
      if (pending && pm && (pm.rej || 0) > pendingRej) {
        pending = false;
        showErr('That’s the real answer! Write a fake one.');
        sound.play('wrong', { volume: 0.7 }); haptic('fail');
        if (r.i === pub.i) { input.disabled = false; input.focus({ preventScroll: true }); }
      }
      if (lk) pending = false;
      const t = now();
      const started = t >= pub.startedAt;
      const closed = t > pub.endsAt;
      startedSeen = started; closedSeen = closed;
      const playing = inGame();
      form.hidden = lk || !playing;
      locked.hidden = !lk;
      if (lk) mineT.textContent = pm.fake;
      input.disabled = !started || pending || closed;
      lockBtn.disabled = !started || pending || closed || !valid();
      const lbl = lockBtn.querySelector('span');
      const txt = pending ? 'Sending…' : 'Lock it in';
      if (lbl && lbl.textContent !== txt) lbl.textContent = txt;
      count.textContent = `${draft.length}/${MAX_LEN}`;
      const n = arr(pub.in).length;
      const total = players().length;
      status.textContent = !playing ? 'You joined late. Watching this round.'
        : lk ? `Waiting for the others (${n}/${total})`
          : !started ? 'Get ready…'
            : closed ? 'Time’s up!'
              : `${n}/${total} locked in`;
      who.replaceChildren(whoRow(pub.in));
    }

    return {
      key: `w${r.i}`,
      el,
      patch,
      enter() { sound.play('whoosh', { volume: 0.35 }); },
      frame() {
        if (!pub || pub.phase !== 'write') return;
        runTimer(tp, pub.startedAt, pub.endsAt, isLocked() || !inGame());
        const t = now();
        if ((t >= pub.startedAt) !== startedSeen || (t > pub.endsAt) !== closedSeen) patch();
        // typed something but never pressed the button: send it at the buzzer
        if (autoSentFor !== r.i && t >= pub.endsAt - 400 && inGame() && !isLocked() && !pending && valid()) {
          autoSentFor = r.i;
          submit();
        }
      },
    };
  }

  // ---------- vote for the truth ----------
  function buildVote() {
    const r = pub;
    if (voteFor !== r.i) { localVote = null; voteFor = r.i; }
    const tp = timerParts();
    const texts = arr(r.opts);
    const status = h('div.bc-status', { 'aria-live': 'polite' });
    const who = h('div.bc-who');
    const ownTags = [];
    const btns = texts.map((text, k) => {
      const tag = h('span.pill.bc-yours', 'yours');
      tag.hidden = true;
      ownTags.push(tag);
      return h('button.stk.press.bc-ans', { type: 'button', onclick: () => choose(k), style: { '--r': `${((k % 3) - 1) * 0.8}deg` } },
        h('span.bc-ans__t', text), tag);
    });
    const el = h('div.bc-scroll',
      h('div.bc-meta', h('span.pill', `Round ${r.i + 1} / ${r.total}`), h('span.bc-meta__gap'), tp.secs),
      tp.bar,
      h('div.paper.bc-qcard.bc-qcard--sm', questionText(r.q)),
      h('div.label.on-kraft.bc-pickhint', 'Which one is real?'),
      h('div.bc-answers', btns),
      status,
      who);

    function ownIndex() {
      const pm = myPriv();
      if (!pm) return -1;
      if (typeof pm.own === 'number' && pm.phase === 'vote') return pm.own;
      if (pm.fake) { const n = norm(pm.fake); return texts.findIndex((t) => norm(t) === n); }
      return -1;
    }
    function serverVote() {
      const pm = myPriv();
      return pm && pm.phase === 'vote' && typeof pm.vote === 'number' && pm.vote >= 0 ? pm.vote : null;
    }
    const picked = () => serverVote() ?? localVote;

    function choose(k) {
      if (!pub || pub.phase !== 'vote' || !inGame() || picked() != null || k === ownIndex() || now() > pub.endsAt) return;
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
      const own = ownIndex();
      const pk = picked();
      const lk = pk != null;
      const closed = now() > pub.endsAt;
      closedSeen = closed;
      const playing = inGame();
      btns.forEach((b, k) => {
        b.disabled = lk || k === own || !playing || closed;
        b.classList.toggle('bc-ans--own', k === own);
        b.classList.toggle('bc-ans--picked', lk && pk === k);
        b.classList.toggle('bc-ans--dim', lk && pk !== k && k !== own);
        b.setAttribute('aria-pressed', lk && pk === k ? 'true' : 'false');
        ownTags[k].hidden = k !== own;
      });
      const n = arr(pub.in).length;
      const total = players().length;
      status.textContent = !playing ? 'You joined late. Watching this round.'
        : lk ? `Locked in. Waiting for the others (${n}/${total})`
          : closed ? 'Time’s up!'
            : 'Tap the answer you think is true';
      status.classList.toggle('bc-status--locked', lk);
      who.replaceChildren(whoRow(pub.in));
    }

    return {
      key: `v${r.i}`,
      el,
      patch,
      enter() { sound.play('deal', { volume: 0.45 }); },
      frame() {
        if (!pub || pub.phase !== 'vote') return;
        runTimer(tp, pub.startedAt, pub.endsAt, picked() != null || !inGame());
        if ((now() > pub.endsAt) !== closedSeen) patch();
      },
    };
  }

  // ---------- reveal, one card at a time ----------
  function authorLine(o) {
    const by = arr(o.by);
    if (o.house || !by.length) return h('div.bc-by', h('span.who.bc-house', { 'aria-hidden': 'true' }, '?'), h('span.bc-by__n', 'The house'));
    return h('div.bc-by', by.map((id) => h('span.bc-by__p', chip(byId(id), 28), h('span.bc-by__n', id === meId ? `${byId(id).name} (you)` : byId(id).name))));
  }

  function voterChips(ids, cls, plus) {
    return h('div.bc-chips', arr(ids).map((id, n) => h(`span.bc-chip.${cls}`, { class: id === meId ? 'bc-chip--me' : '', style: { animationDelay: `${900 + n * 160}ms` } },
      chip(byId(id), 24), h('span.bc-chip__n', byId(id).name), plus ? h('span.bc-chip__pts', plus) : null)));
  }

  function stepCard(step, opts) {
    if (step.k === 'none') {
      const list = arr(step.o).map((k) => opts[k]).filter(Boolean);
      return h('div.stk.c-white.bc-card.stk--slap', { style: { '--r': '1deg' } },
        h('div.label', 'Fooled nobody'),
        h('div.bc-nlist', list.map((o) => h('div.bc-nrow',
          h('div.bc-nrow__t', o.t),
          authorLine(o)))));
    }
    const o = opts[step.o];
    if (!o) return h('div');
    const votes = arr(o.votes);
    if (step.k === 'fake') {
      const by = arr(o.by);
      return h('div.stk.c-white.bc-card.stk--slap', { style: { '--r': '-1.5deg' } },
        h('div.bc-card__top', h('div.label', `Fooled ${votes.length} ${votes.length === 1 ? 'player' : 'players'}`), h('span.bc-stamp.bc-stamp--fake.print', 'FAKE')),
        h('div.bc-card__t', o.t),
        h('div.bc-card__sub.label', 'Written by'),
        authorLine(o),
        h('div.bc-card__sub.label', 'Fell for it'),
        voterChips(votes, 'bc-chip--fooled'),
        !o.house && by.length ? h('div.bc-gain', `+${PTS_FOOL * votes.length} to ${nameList(by)}`) : null);
    }
    return h('div.stk.c-lime.bc-card.bc-card--real.stk--slap', { style: { '--r': '1.5deg' } },
      h('div.bc-card__top', h('div.label', 'The truth'), h('span.bc-stamp.bc-stamp--real.print', 'REAL')),
      h('div.bc-card__t', o.t),
      votes.length
        ? [h('div.bc-card__sub.label', 'Found it'), voterChips(votes, 'bc-chip--found', `+${PTS_TRUTH}`)]
        : h('div.bc-nobody.print', 'Nobody found it!'));
  }

  function buildReveal() {
    const r = pub;
    const opts = arr(r.opts);
    const steps = arr(r.steps);
    const ms = arr(r.stepMs);
    const realOpt = opts.find((o) => o.real);
    const qbox = h('div.paper.bc-qcard.bc-qcard--sm', questionText(r.q));
    const slot = h('div.bc-slot');
    const dots = h('div.bc-dots', steps.map((s) => h('span.bc-dot', { class: s.k === 'real' ? 'bc-dot--real' : '' })));
    const el = h('div.bc-scroll', qbox, slot, dots);
    let shown = -1;

    function show(idx) {
      shown = idx;
      const step = steps[idx];
      if (!step) return;
      slot.replaceChildren(stepCard(step, opts));
      [...dots.children].forEach((d, n) => { d.classList.toggle('is-on', n <= idx); });
      if (step.k === 'real') {
        qbox.replaceChildren(questionText(r.q, realOpt ? realOpt.t : r.a));
        const found = arr(realOpt?.votes).includes(meId);
        sound.play('flip', { volume: 0.6 });
        later(() => {
          if (found) { sound.play('correct', { volume: 0.85 }); haptic('success'); } else { sound.play('pop', { volume: 0.6 }); haptic('heavy'); }
        }, 650);
      } else if (step.k === 'fake') {
        const o = opts[step.o];
        sound.play('flip', { volume: 0.6 });
        later(() => {
          sound.play('sticker', { volume: 0.6 });
          if (arr(o?.votes).includes(meId)) { sound.play('wrong', { volume: 0.75 }); haptic('fail'); } else if (arr(o?.by).includes(meId)) { sound.play('correct', { volume: 0.7 }); haptic('success'); }
        }, 700);
      } else {
        sound.play('peel', { volume: 0.5 });
      }
    }

    function current() {
      let t = now() - r.revealAt;
      for (let n = 0; n < steps.length; n++) {
        t -= ms[n] || 0;
        if (t < 0) return n;
      }
      return steps.length - 1;
    }

    return {
      key: `r${r.i}`,
      el,
      enter() { show(Math.max(0, current())); },
      frame() {
        if (!pub || pub.phase !== 'reveal') return;
        const n = current();
        if (n !== shown) show(n);
      },
    };
  }

  // ---------- leaderboard ----------
  function buildBoard() {
    const r = pub;
    const rowsData = arr(r.board);
    const me = rowsData.find((b) => b.id === meId);
    const n = rowsData.length;
    const board = h('div.bc-board', { style: { '--n': n } });
    const rows = rowsData.map((b) => {
      const before = b.score - (b.pts || 0);
      const scoreEl = h('span.bc-row__s.print', String(before));
      const mv = b.move > 0 ? h('span.bc-row__mv.bc-up', `▲${b.move}`) : b.move < 0 ? h('span.bc-row__mv.bc-down', `▼${-b.move}`) : null;
      const el = h('div.stk.bc-row', { class: b.id === meId ? 'bc-row--me c-sun' : 'c-white', style: { '--pos': b.rank + (b.move || 0) } },
        h('span.bc-row__rank.print', String(b.rank + 1)),
        chip(b, 34),
        h('span.bc-row__name', b.id === meId ? `${b.name} (you)` : b.name),
        mv,
        b.pts > 0 ? h('span.bc-row__pts', `+${b.pts}`) : null,
        scoreEl);
      board.append(el);
      return { el, b, scoreEl, before };
    });
    const banner = !me
      ? h('div.stk.c-white.bc-banner', h('span.print', 'Scores'))
      : me.pts > 0
        ? h('div.stk.c-sun.bc-banner.stk--slap', { style: { '--r': '-2deg' } }, h('span.print', `+${me.pts}`), h('small', 'this round'))
        : h('div.stk.c-white.bc-banner.stk--slap', { style: { '--r': '1.5deg' } }, h('span.print', '+0'), h('small', 'Better bluffs next round'));
    const nextEl = h('div.bc-next.label', '');
    const el = h('div.bc-scroll', banner, h('div.label.on-kraft', 'Leaderboard'), board, h('div.bc-foot', nextEl));
    return {
      key: `b${r.i}`,
      el,
      enter() {
        later(() => {
          rows.forEach(({ el: re, b, scoreEl, before }) => {
            re.style.setProperty('--pos', String(b.rank));
            if (b.pts > 0) tweens.push({ el: scoreEl, from: before, to: b.score, t0: performance.now(), dur: 700 });
          });
          if (rows.some((x) => x.b.move)) sound.play('whoosh', { volume: 0.3 });
        }, 500);
      },
      frame() {
        if (!pub || pub.phase !== 'reveal') return;
        const s = Math.max(0, Math.ceil((pub.nextAt - now()) / 1000));
        const txt = pub.i + 1 >= pub.total ? `Final results in ${s}s` : `Next round in ${s}s`;
        if (nextEl.textContent !== txt) nextEl.textContent = txt;
      },
    };
  }

  // ---------- final ----------
  function awardCard(title, color, aw, line, none) {
    const ids = arr(aw?.ids);
    return h(`div.stk.bc-award.${color}`, { style: { '--r': color === 'c-pink' ? '-1.5deg' : '1.5deg' } },
      h('div.label', title),
      ids.length
        ? [h('div.bc-award__who', ids.map((id) => h('span.bc-award__p', chip(byId(id), 30), h('span.bc-award__n', byId(id).name)))), h('small', line(aw.n))]
        : h('small', none));
  }

  function buildDone() {
    const d = pub;
    const b = arr(d.board);
    const me = b.find((x) => x.id === meId);
    const top = b.slice(0, 3);
    const order = top.length === 3 ? [1, 0, 2] : top.length === 2 ? [1, 0] : [0];
    const heights = ['112px', '78px', '58px'];
    const podium = h('div.bc-podium', order.filter((idx) => top[idx]).map((idx) => {
      const x = top[idx];
      return h('div.bc-pod', { class: `bc-pod--${idx + 1}` },
        chip(x, idx === 0 ? 56 : 44),
        h('div.bc-pod__name', x.name),
        h(`div.stk.bc-pod__block.c-${idx === 0 ? 'sun' : idx === 1 ? 'sky' : 'tang'}`, { style: { height: heights[idx] } },
          h('span.print', String(idx + 1)), h('small', String(x.score))));
    }));
    const plural = (n, one, many) => `${n} ${n === 1 ? one : many}`;
    const awards = h('div.bc-awards',
      awardCard('Biggest liar', 'c-pink', d.liar, (n) => `fooled ${plural(n, 'player', 'players')}`, 'Nobody fooled anyone. Too honest!'),
      awardCard('Truth seeker', 'c-lime', d.seeker, (n) => `found the truth ${plural(n, 'time', 'times')}`, 'Nobody found the truth. Wow.'));
    const rest = b.slice(3);
    const youLine = me ? h('div.stk.c-white.bc-you', h('span.label', 'You finished'), h('span.print', `#${me.rank + 1}`), h('span.bc-you__s', `${me.score} pts · fooled ${me.fooled || 0} · found ${me.truths || 0}`)) : null;
    const again = ctx.isHost
      ? ui.button('Play again', () => restart(), { color: 'sun', size: 'xl', block: true, sfx: 'sticker' })
      : ui.button('Waiting for host', null, { color: 'sun', size: 'xl', block: true, disabled: true, sfx: null });
    const el = h('div.bc-scroll',
      h('div.bc-title.print', 'Final podium'),
      podium,
      youLine,
      awards,
      rest.length ? h('div.bc-rest', rest.map((x) => h('div.stk.c-white.bc-row.bc-row--static', { class: x.id === meId ? 'bc-row--me' : '' },
        h('span.bc-row__rank.print', String(x.rank + 1)), chip(x, 34), h('span.bc-row__name', x.name), h('span.bc-row__s.print', String(x.score))))) : null,
      h('div.bc-foot', again, ui.button('Done', () => ctx.exit(), { color: 'white', block: true })));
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
    doneHandled = false; draftFor = -1; voteFor = -1; autoSentFor = -1; pending = false; localVote = null;
    startHost(); // re-inits the engine and publishes a fresh "ready" state to everyone
  }

  return () => {
    alive = false;
    cancelAnimationFrame(raf);
    timeouts.forEach(clearTimeout); timeouts.clear();
    tweens.length = 0;
    stopHost?.();
    offs.forEach((o) => { try { o?.(); } catch { /* ignore */ } });
    cur?.destroy?.();
  };
}
