// Drawing Telephone: write -> draw -> guess -> draw ... then the whole chain is revealed.
// Own phones: everyone plays at once, the host runs the engine. One phone: one chain passed round the table.
import { engine, GRACE_MS } from './engine.js';
import { PROMPTS } from './data.js';
import { cleanText, asArray, MAX_TEXT } from './strokes.js';
import { createPad, sizeCanvas, render, replayer, COLOR_NAMES } from './draw.js';
import { icon, svg } from '../../core/dom.js';
import './style.css';

const UNDO_SVG = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M9 14L4 9l5-5"/><path d="M4 9h10.5a5.5 5.5 0 010 11H11"/></svg>';
const COLOR_LABEL = ['Black', 'Pink', 'Yellow', 'Blue', 'Green', 'Orange'];
const VERB = { write: 'wrote', draw: 'drew', guess: 'guessed' };

export function mount(root, ctx) {
  const { h, ui, sound, haptic } = ctx;
  const online = ctx.mode === 'online';
  const now = () => (online ? ctx.room.now() : Date.now());
  const custom = (ctx.customCards || []).filter((c) => c && c.kind === 'prompt').map((c) => cleanText(c.text)).filter(Boolean);
  const pool = [...new Set([...PROMPTS, ...custom])];
  const randomPrompt = (not) => { let p; let i = 0; do { p = pool[Math.floor(Math.random() * pool.length)]; } while (p === not && i++ < 8); return p; };

  let alive = true;
  let cur = null;           // current view { key, el, frame(t), patch(), enter(), destroy() }
  let pub = null;           // public view (online: from the room; local: from the engine)
  let mine = null;          // online: my private view
  let state = null;         // local: full engine state
  let players = ctx.players.slice();
  let gen = 0;              // local flow generation (bumps on restart / cleanup)
  let localGames = 0;
  let sent = '';            // online: "gid:round" I already submitted for
  let celebrated = '';
  let stopHost = null;
  const offs = [];
  const anims = new Set();  // replay steppers (t) -> keep running?
  const timeouts = new Set();
  const later = (fn, ms) => { const t = setTimeout(() => { timeouts.delete(t); if (alive) fn(); }, ms); timeouts.add(t); };

  const body = h('div.stage.dt-stage');
  root.append(ctx.topbar('Drawing Telephone', { sub: online ? 'Own phones' : 'One phone' }), body);
  const setSub = (text) => { const t = root.querySelector('.topbar__title small'); if (t && t.textContent !== text) t.textContent = text; };

  const plList = () => (pub?.pl?.length ? pub.pl : players);
  const byId = (id) => plList().find((p) => p.id === id) || players.find((p) => p.id === id) || { id, name: '?', color: '#ffffff' };
  const nameOf = (id) => byId(id).name;

  // ---------- frame loop ----------
  let raf = 0;
  const frame = (t) => {
    if (!alive) return;
    raf = requestAnimationFrame(frame);
    if (online && keyNow() !== cur?.key) update();
    cur?.frame?.(t);
    for (const a of anims) if (!a(t)) anims.delete(a);
  };
  raf = requestAnimationFrame(frame);

  function show(view) {
    cur?.destroy?.();
    anims.clear();
    cur = view;
    body.replaceChildren(view ? view.el : null);
    view?.enter?.();
  }

  // ---------- shared bits ----------
  function timerWidget(getDeadline, totalMs) {
    const fill = h('div.dt-bar__fill');
    const bar = h('div.dt-bar', { role: 'progressbar', 'aria-label': 'Time left' }, fill);
    const secs = h('span.pill.dt-secs', { 'aria-live': 'off' }, String(Math.round(totalMs / 1000)));
    let ticked = -1;
    return {
      bar, secs,
      /** returns ms left (Infinity before the timer starts) */
      frame() {
        const dl = getDeadline();
        if (!dl) { fill.style.transform = 'scaleX(1)'; return Infinity; }
        const left = dl - now();
        fill.style.transform = `scaleX(${Math.max(0, Math.min(1, left / totalMs))})`;
        const s = Math.max(0, Math.ceil(left / 1000));
        if (secs.textContent !== String(s)) secs.textContent = String(s);
        const hot = left <= 5000;
        bar.classList.toggle('is-hot', hot);
        secs.classList.toggle('is-hot', hot);
        if (hot && s >= 1 && s <= 5 && s !== ticked) { ticked = s; sound.play('tick', { volume: 0.5 }); haptic('tick'); }
        return left;
      },
    };
  }

  /** Bottom-sheet confirm we can close ourselves (when the timer runs out underneath it). */
  function askSheet(title, text, yes, onYes) {
    let close = null;
    close = ui.sheet(title, (c) => h('div.dt-sheet-body',
      h('p', text),
      h('div.btn-row',
        ui.button('Keep it', () => c(), { color: 'paper' }),
        ui.button(yes, () => { c(); onYes(); }, { color: 'pink' }))));
    return () => close?.();
  }

  /** Square-fitting: keeps a canvas the largest square inside `wrap`. */
  function fitSquare(wrap, canvas, after, inset = 14) {
    const fit = () => {
      const w = wrap.clientWidth - inset; const hh = wrap.clientHeight - inset;
      if (w <= 0 || hh <= 0) return;
      sizeCanvas(canvas, Math.min(w, hh));
      after();
    };
    const ro = new ResizeObserver(fit);
    ro.observe(wrap);
    return () => ro.disconnect();
  }

  // ---------- task screens (write / draw / guess) ----------
  /** opts: { deadline: () => ms timestamp or 0, totalMs, onSubmit(payload|null), who: player|null } */
  function buildTask(task, opts) {
    if (task.kind === 'draw') return buildDraw(task, opts);
    if (task.kind === 'guess') return buildGuess(task, opts);
    return buildWrite(task, opts);
  }

  function header(labelText, tapeText, timer, who) {
    return h('div.dt-head',
      h('div.dt-head__l',
        h('span.label.on-kraft', who ? `${who.name}, ${labelText.toLowerCase()}` : labelText),
        tapeText ? ui.tape(tapeText, { size: 'var(--t-md)', rotate: -1.5, cls: 'dt-tape' }) : null),
      timer.secs);
  }

  function buildWrite(task, opts) {
    const timer = timerWidget(opts.deadline, opts.totalMs);
    let phrase = task.dealt || randomPrompt();
    let ownMode = pub?.start === 'own';
    let done = false;
    const input = h('input.input.dt-input', {
      type: 'text', maxlength: MAX_TEXT, enterkeyhint: 'done', autocomplete: 'off', autocapitalize: 'sentences',
      placeholder: 'Something funny to draw', 'aria-label': 'Your phrase',
      oninput: () => paint(),
      onkeydown: (e) => { if (e.key === 'Enter') { e.preventDefault(); submit(); } },
    });
    const count = h('span.dt-count', '');
    const card = h('div.paper.dt-prompt');
    const go = ui.button('Use this', () => submit(), { color: 'sun', size: 'xl', block: true, sfx: 'sticker' });
    function paint() {
      const t = input.value;
      count.textContent = `${t.length} / ${MAX_TEXT}`;
      go.disabled = ownMode && !cleanText(t);
      go.querySelector('span').textContent = ownMode ? 'Send it' : 'Use this';
    }
    function drawCard() {
      if (ownMode) {
        card.replaceChildren(
          h('div.label', 'Write a phrase to draw'),
          input, count,
          ui.button('Give me an idea', () => { input.value = randomPrompt(input.value); sound.play('shuffle', { volume: 0.5 }); paint(); }, { color: 'white', size: 'sm', iconName: 'shuffle' }));
      } else {
        card.replaceChildren(
          h('div.label', 'Your phrase'),
          h('p.dt-prompt__text', phrase),
          h('div.dt-btns',
            ui.button('Shuffle', () => { phrase = randomPrompt(phrase); sound.play('shuffle', { volume: 0.5 }); drawCard(); }, { color: 'white', size: 'sm', iconName: 'shuffle' }),
            ui.button('Write my own', () => { ownMode = true; drawCard(); input.focus(); }, { color: 'white', size: 'sm' })));
      }
      paint();
    }
    drawCard();
    function submit(auto = false) {
      if (done) return;
      const own = cleanText(input.value);
      if (ownMode && !own && !auto) return;
      done = true;
      input.blur();
      opts.onSubmit({ text: (ownMode && own) || phrase });
    }
    return {
      el: h('div.dt-screen', header('Start the chain', null, timer, opts.who), timer.bar, h('div.dt-center', card), go),
      frame() { if (!done && timer.frame() <= 0) submit(true); },
    };
  }

  function buildDraw(task, opts) {
    const timer = timerWidget(opts.deadline, opts.totalMs);
    const phrase = task.prev?.t || 'Anything you like';
    let done = false;
    let lastMarker = 0;
    let lastFull = 0;
    let closeAsk = null;
    const canvas = h('canvas.dt-canvas', { 'aria-label': 'Drawing area' });
    const sheet = h('div.dt-sheet', canvas);
    const wrap = h('div.dt-canvas-wrap', sheet);
    const pad = createPad(canvas, {
      onStart() { const t = performance.now(); if (t - lastMarker > 900) { lastMarker = t; sound.play('marker', { volume: 0.22, vary: true }); } },
      onChange() { paint(); },
      onFull() { const t = performance.now(); if (t - lastFull > 3000) { lastFull = t; ui.toast('Page is full. Hit Done!', { color: 'sun' }); } },
    });
    const unfit = fitSquare(wrap, canvas, () => pad.redraw());

    let color = 0; let width = 0;
    const swatches = COLOR_NAMES.map((n, i) => h('button.stk.press.dt-swatch', {
      type: 'button', style: { '--c': `var(--${n})` }, 'aria-label': COLOR_LABEL[i],
      onclick: () => { color = i; pad.setColor(i); sound.play('tap', { volume: 0.4 }); haptic('select'); paint(); },
    }));
    const sizes = [0, 1].map((i) => h('button.stk.press.dt-tool', {
      type: 'button', 'aria-label': i ? 'Thick pen' : 'Thin pen',
      onclick: () => { width = i; pad.setWidth(i); sound.play('tap', { volume: 0.4 }); haptic('select'); paint(); },
    }, h('span.dt-dot', { class: i ? 'dt-dot--big' : '' })));
    const undoBtn = h('button.stk.press.dt-tool', { type: 'button', 'aria-label': 'Undo', onclick: () => { pad.undo(); sound.play('peel', { volume: 0.4 }); } }, svg(UNDO_SVG));
    const clearBtn = h('button.stk.press.dt-tool', {
      type: 'button', 'aria-label': 'Clear the page',
      onclick: () => { closeAsk = askSheet('Clear the page?', 'Your whole drawing goes. This cannot be undone.', 'Clear', () => { if (!done) { pad.clear(); sound.play('peel', { volume: 0.5 }); } }); },
    }, icon('trash'));
    const doneBtn = ui.button('Done', () => submit(), { color: 'sun', size: 'sm', sfx: 'sticker' });
    doneBtn.classList.add('dt-done');

    function paint() {
      swatches.forEach((b, i) => b.setAttribute('aria-pressed', i === color ? 'true' : 'false'));
      sizes.forEach((b, i) => b.setAttribute('aria-pressed', i === width ? 'true' : 'false'));
      const empty = pad.count === 0;
      undoBtn.disabled = empty; clearBtn.disabled = empty; doneBtn.disabled = empty || done;
      sizes.forEach((b) => b.querySelector('.dt-dot').style.background = `var(--${COLOR_NAMES[color]})`);
    }
    paint();

    function submit() {
      if (done) return;
      done = true;
      pad.enabled = false;
      closeAsk?.();
      opts.onSubmit({ d: pad.strokes });
    }
    return {
      el: h('div.dt-screen',
        header('Draw this', phrase, timer, opts.who),
        timer.bar,
        wrap,
        h('div.dt-tools', h('div.dt-swatches', swatches), h('div.dt-row', sizes, undoBtn, clearBtn, doneBtn))),
      frame() { if (!done && timer.frame() <= 0) submit(); },
      destroy() { closeAsk?.(); pad.destroy(); unfit(); },
    };
  }

  function buildGuess(task, opts) {
    const timer = timerWidget(opts.deadline, opts.totalMs);
    const strokes = task.prev && !task.prev.none ? (asArray(task.prev.d) || []) : [];
    let done = false;
    const canvas = h('canvas.dt-canvas.dt-canvas--still', { role: 'img', 'aria-label': 'The drawing to guess' });
    const sheet = h('div.dt-sheet', canvas);
    const wrap = h('div.dt-canvas-wrap', strokes.length ? sheet
      : h('div.paper.dt-nodraw', h('p.marker', 'No drawing came through.'), h('p', 'Make up something funny!')));
    const unfit = strokes.length ? fitSquare(wrap, canvas, () => render(canvas, strokes)) : () => {};
    const input = h('input.input.dt-input', {
      type: 'text', maxlength: MAX_TEXT, enterkeyhint: 'done', autocomplete: 'off', autocapitalize: 'sentences',
      placeholder: 'I think it is…', 'aria-label': 'Your guess',
      oninput: () => { go.disabled = !cleanText(input.value); },
      onkeydown: (e) => { if (e.key === 'Enter') { e.preventDefault(); submit(); } },
    });
    const go = ui.button('Send guess', () => submit(), { color: 'sun', block: true, disabled: true, sfx: 'sticker' });
    function submit(auto = false) {
      if (done) return;
      const t = cleanText(input.value);
      if (!t && !auto) return;
      done = true;
      input.blur();
      opts.onSubmit(t ? { text: t } : null);
    }
    return {
      el: h('div.dt-screen', header('What is this?', null, timer, opts.who), timer.bar, wrap, h('div.dt-guess', input, go)),
      frame() { if (!done && timer.frame() <= 0) submit(true); },
      destroy() { unfit(); },
    };
  }

  // ---------- reveal ----------
  function stepEl(step, i) {
    const name = nameOf(step.by);
    const tilt = `${i % 2 ? 1.2 : -1.2}deg`;
    if (step.k === 'draw') {
      const strokes = asArray(step.d) || [];
      const frameBox = h('div.dt-pol__img');
      let canvas = null;
      let play = null;
      if (strokes.length) {
        canvas = h('canvas.dt-canvas--still', { role: 'img', 'aria-label': `${name}'s drawing` });
        frameBox.append(canvas);
      } else {
        frameBox.append(h('div.dt-pol__empty', h('span.marker', step.skip ? 'ran out of time' : 'blank page')));
      }
      const el = h('figure.stk.c-white.dt-pol.stk--slap', { style: { '--r': tilt } },
        frameBox,
        h('figcaption.dt-who', ui.playerChip(byId(step.by), 26), h('span.marker', `${name} drew…`)));
      return {
        el, kind: 'draw',
        mount(animate) {
          if (!canvas) return;
          const size = () => { const w = frameBox.clientWidth; if (w > 0) sizeCanvas(canvas, w); };
          size();
          const ro = new ResizeObserver(() => { size(); if (!play) render(canvas, strokes); });
          ro.observe(frameBox);
          el._ro = ro;
          if (animate) {
            const run = replayer(canvas, strokes, 2000);
            play = run;
            anims.add((t) => { const more = run(t); if (!more) play = null; return more; });
            sound.play('marker', { volume: 0.25, vary: true });
          } else render(canvas, strokes);
        },
      };
    }
    const verb = step.auto ? 'got the random prompt' : step.skip ? 'ran out of time' : `${VERB[step.k]}…`;
    const el = h('div.stk.c-paper.dt-say.stk--slap', { class: step.skip ? 'dt-say--skip' : '', style: { '--r': tilt } },
      h('div.dt-who', ui.playerChip(byId(step.by), 26), h('span.marker', `${name} ${verb}`)),
      step.skip ? null : h('p.dt-said', step.t));
    return { el, kind: 'text', mount() {} };
  }

  function buildReveal(act) {
    const album = h('div.dt-album', { 'aria-live': 'polite' });
    const head = h('div.dt-rhead');
    const foot = h('div.dt-foot');
    let shown = { c: -1, count: 0 };
    let waiting = false;
    const els = [];

    function clearAlbum() { els.forEach((x) => x.el._ro?.disconnect()); els.length = 0; album.replaceChildren(); anims.clear(); }

    function addStep(step, i, animate) {
      const x = stepEl(step, i);
      els.push(x);
      album.append(x.el);
      x.mount(animate);
      if (animate) {
        sound.play(x.kind === 'draw' ? 'sticker' : 'flip', { volume: 0.6 });
        haptic('tap');
        requestAnimationFrame(() => album.scrollTo({ top: album.scrollHeight, behavior: 'smooth' }));
      }
    }

    function patch() {
      if (!pub || pub.phase !== 'reveal') return;
      const list = asArray(pub.chain?.steps) || [];
      const fresh = pub.c !== shown.c || list.length < shown.count;
      if (fresh) {
        clearAlbum();
        const owner = pub.chain?.owner;
        head.replaceChildren(
          ui.tape(pub.n > 1 ? `Chain ${pub.c + 1} of ${pub.n}` : 'The chain', { size: 'var(--t-md)', rotate: -2 }),
          h('span.dt-rhead__who.on-kraft', 'started by ', h('span.marker', nameOf(owner))));
        if (shown.c !== -1) sound.play('whoosh', { volume: 0.4 });
        list.forEach((st, i) => addStep(st, i, i === list.length - 1));
        shown = { c: pub.c, count: list.length };
      } else if (list.length > shown.count) {
        for (let i = shown.count; i < list.length; i++) addStep(list[i], i, true);
        shown.count = list.length;
      }
      waiting = false;
      setSub(pub.n > 1 ? `Reveal · chain ${pub.c + 1} of ${pub.n}` : 'The reveal');
      paintFoot();
    }

    function paintFoot() {
      const canDrive = !online || ctx.isHost;
      if (!canDrive) { foot.replaceChildren(h('p.dt-note.on-kraft', 'Host is revealing…')); return; }
      const endOfChain = pub.s >= pub.len - 1;
      const lastChain = pub.c >= pub.n - 1;
      const label = !endOfChain ? 'Next' : lastChain ? 'Finish' : 'Next chain';
      const send = (type) => { if (waiting) return; waiting = true; act(type, { c: pub.c, s: pub.s }); later(() => { waiting = false; }, 1200); };
      foot.replaceChildren(
        !endOfChain && !lastChain ? ui.button('Skip chain', () => send('skipChain'), { color: 'white', size: 'sm' }) : null,
        ui.button(label, () => send('next'), { color: 'sun', size: 'xl', block: true, sfx: 'sticker' }));
    }

    return {
      key: `reveal:${pub?.gid}`,
      el: h('div.dt-screen', head, album, foot),
      enter: patch,
      patch,
      destroy: clearAlbum,
    };
  }

  // ---------- end ----------
  function buildDone(onAgain) {
    const sum = pub.sum || [];
    const again = online
      ? (ctx.isHost
        ? ui.button('Play again', () => onAgain(), { color: 'sun', size: 'xl', block: true, sfx: 'sticker' })
        : ui.button('Waiting for host', null, { color: 'sun', size: 'xl', block: true, disabled: true, sfx: null }))
      : ui.button('Play again', () => onAgain(), { color: 'sun', size: 'xl', block: true, sfx: 'sticker' });
    const cards = sum.map((x, i) => h('div.stk.c-paper.dt-sum', { style: { '--r': `${i % 2 ? 1 : -1}deg` } },
      h('div.dt-who', ui.playerChip(byId(x.owner), 26), h('span.marker', `${nameOf(x.owner)}’s chain`)),
      h('p.dt-sum__line', h('span.label', 'Started'), h('span.dt-sum__t', x.first || '?')),
      h('p.dt-sum__line', h('span.label', 'Ended'), h('span.dt-sum__t', x.last || 'a drawing nobody could name'))));
    const gid = pub.gid;
    return {
      key: `done:${gid}`,
      el: h('div.dt-screen',
        h('div.dt-scroll',
          h('div.stk.c-tang.dt-wrap.stk--slap', { style: { '--r': '-2deg' } }, h('div.print.dt-wrap__t', 'That’s a wrap!'), h('p', 'How did it end up there?')),
          cards),
        h('div.dt-endbtns', again, ui.button('Done', () => ctx.exit(), { color: 'white', block: true }))),
      enter() {
        setSub('All chains');
        if (celebrated !== gid) { celebrated = gid; ctx.celebrate({ count: 100 }); }
      },
    };
  }

  // =====================================================================
  // ONLINE
  // =====================================================================
  function keyNow() {
    if (!pub) return 'wait';
    if (pub.phase === 'ready') return 'wait';
    if (pub.phase === 'play') {
      if (!(pub.pl || []).some((p) => p.id === ctx.me)) return `watch:${pub.gid}`;
      if (sent === `${pub.gid}:${pub.round}` || (mine && mine.gid === pub.gid && mine.r === pub.round && mine.submitted)) return `sent:${pub.gid}:${pub.round}`;
      if (!mine || mine.gid !== pub.gid || mine.r !== pub.round) return `load:${pub.gid}:${pub.round}`;
      return `task:${pub.gid}:${pub.round}`;
    }
    if (pub.phase === 'reveal') return `reveal:${pub.gid}`;
    return `done:${pub.gid}`;
  }

  function msgView(key, text, sub2) {
    return { key, el: h('div.dt-screen', h('div.dt-wait', h('div.marker.on-kraft.dt-wait__big', text), sub2 ? h('p.dt-note.on-kraft', sub2) : null)) };
  }

  function onlineTotal(kind) {
    const o = ctx.options || {};
    if (kind === 'draw') return (Number(o.draw) || 60) * 1000;
    const g = (Number(o.guess) || 30) * 1000;
    return kind === 'guess' ? g : g + 15000;
  }

  function buildSent() {
    const timer = timerWidget(() => pub?.deadline || 0, onlineTotal(pub.kind));
    const big = h('div.marker.on-kraft.dt-wait__big', '');
    const ppl = h('div.dt-ppl');
    const tapeBox = h('div.dt-head__l');
    let tapeFor = null;
    function patch() {
      if (!pub || pub.phase !== 'play') return;
      const done = pub.done || [];
      const meIn = done.includes(ctx.me);
      if (tapeFor !== meIn) { tapeFor = meIn; tapeBox.replaceChildren(ui.tape(meIn ? 'Sent!' : 'Time’s up!', { size: 'var(--t-md)', rotate: -2 })); }
      const left = (pub.pl || []).filter((p) => p.id !== ctx.me && !done.includes(p.id)).length;
      big.textContent = left ? `Waiting for ${left} more…` : 'Everyone is in!';
      ppl.replaceChildren((pub.pl || []).map((p) => h('div.dt-pp', { class: done.includes(p.id) ? 'is-in' : '' },
        h('span.dt-pp__chip', ui.playerChip(p, 40), done.includes(p.id) ? h('span.dt-pp__tick', '✓') : null),
        h('span.dt-pp__name.marker', p.name))));
    }
    const next = pub.round + 1 < pub.rounds ? (pub.round % 2 === 0 ? 'Next up: you draw something.' : 'Next up: you guess a drawing.') : 'Next up: the reveal!';
    return {
      key: keyNow(),
      el: h('div.dt-screen',
        h('div.dt-head', tapeBox, timer.secs),
        timer.bar,
        h('div.dt-wait', big, h('p.dt-note.on-kraft', next), ppl)),
      enter: patch, patch,
      frame() { timer.frame(); },
    };
  }

  function submitOnline(r, kind, payload) {
    sent = `${pub.gid}:${r}`;
    if (payload) { ctx.room.send('submit', { r, kind, ...payload }); sound.play('pop', { volume: 0.7 }); haptic('success'); }
    else { sound.play('buzzer', { volume: 0.4 }); haptic('fail'); }
    update();
  }

  function restartOnline() {
    if (!ctx.isHost) return;
    stopHost?.();
    startHost();
  }
  function startHost() { stopHost = ctx.runHost(engine, { options: { ...ctx.options, host: ctx.me, custom } }); }

  function update() {
    if (!alive || !online) return;
    const key = keyNow();
    if (cur && cur.key === key) { cur.patch?.(); return; }
    if (key === 'wait') { setSub('Own phones'); return show(msgView(key, 'Shuffling prompts…')); }
    const [kind] = key.split(':');
    if (kind === 'watch') { setSub(`Round ${pub.round + 1} of ${pub.rounds}`); return show(msgView(key, 'Game in progress', 'You joined after it started. Stay for the reveal!')); }
    if (kind === 'load') return show(msgView(key, 'Passing the papers…'));
    if (kind === 'sent') { setSub(`Round ${pub.round + 1} of ${pub.rounds}`); return show(buildSent()); }
    if (kind === 'task') {
      const task = mine;
      const r = pub.round;
      setSub(`Round ${r + 1} of ${pub.rounds}`);
      sound.play('whoosh', { volume: 0.35 });
      const v = buildTask(task, { deadline: () => pub?.deadline || task.deadline || 0, totalMs: onlineTotal(task.kind), onSubmit: (p) => submitOnline(r, task.kind, p), who: null });
      v.key = key;
      return show(v);
    }
    if (kind === 'reveal') {
      const v = buildReveal((type, payload) => ctx.room.send(type, payload));
      v.key = key;
      return show(v);
    }
    const v = buildDone(() => restartOnline());
    v.key = key;
    return show(v);
  }

  // =====================================================================
  // ONE PHONE
  // =====================================================================
  function localAct(type, payload, from) {
    const next = engine.reduce(state, { from, type, payload, at: Date.now() });
    if (next !== state) { state = next; pub = engine.publicView(state); }
  }

  function startLocal() {
    gen++;
    const g = gen;
    const k = localGames++ % Math.max(1, ctx.players.length);
    players = [...ctx.players.slice(k), ...ctx.players.slice(0, k)]; // a different person starts each game
    state = engine.init(players, { ...ctx.options, local: true, custom });
    pub = engine.publicView(state);
    runLocal(g);
  }

  const passNote = (kind) => (kind === 'write' ? 'You start the chain. Everyone else, look away.'
    : kind === 'draw' ? 'You draw what the last person wrote. Everyone else, look away.'
      : 'You guess what the last person drew. Everyone else, look away.');

  async function runLocal(g) {
    const live = () => alive && g === gen;
    while (live() && state.phase === 'play') {
      const r = state.round;
      const p = players[r];
      const kind = pub.kind;
      setSub(`Step ${r + 1} of ${state.rounds}`);
      show(null);
      await ui.passPhone(p, { note: passNote(kind) });
      if (!live()) return;
      localAct('begin', { r }, p.id);
      const task = engine.privateView(state, p.id);
      const total = kind === 'draw' ? state.drawMs : kind === 'guess' ? state.guessMs : state.writeMs;
      const payload = await new Promise((resolve) => {
        const v = buildTask(task, { deadline: () => state.deadline || 0, totalMs: total, onSubmit: resolve, who: p });
        v.key = `local:${r}`;
        show(v);
      });
      if (!live()) return;
      show(null); // hide it right away
      if (payload) { localAct('submit', { r, kind, ...payload }, p.id); sound.play('pop', { volume: 0.7 }); haptic('success'); }
      if (state.phase === 'play' && state.round === r) { state = engine.tick(state, (state.deadline || Date.now()) + GRACE_MS + 1); pub = engine.publicView(state); }
    }
    if (!live()) return;
    if (state.phase === 'reveal') {
      setSub('The reveal');
      await new Promise((resolve) => show({
        key: 'gather',
        el: h('div.dt-screen', h('div.dt-wait',
          h('div.stk.c-tang.dt-wrap.stk--slap', { style: { '--r': '-2deg' } }, h('div.print.dt-wrap__t', 'Chain complete!'), h('p', 'Put the phone in the middle where everyone can see.')),
          h('p.dt-note.on-kraft', `${state.rounds} steps from “${state.chains[0].steps[0].t}” to… let’s find out.`)),
        ui.button('Reveal the chain', resolve, { color: 'sun', size: 'xl', block: true, sfx: 'whoosh' })),
      }));
      if (!live()) return;
      const v = buildReveal((type, payload) => {
        localAct(type, payload, players[0].id);
        if (state.phase === 'done') showLocalDone(); else cur?.patch?.();
      });
      show(v);
    }
  }

  function showLocalDone() { show(buildDone(() => startLocal())); }

  // ---------- go ----------
  if (online) {
    if (ctx.isHost) startHost();
    offs.push(ctx.room.onState((p) => { pub = p; update(); }));
    offs.push(ctx.room.onPriv((m) => { mine = m; update(); }));
    update();
  } else {
    startLocal();
  }

  return () => {
    alive = false; gen++;
    cancelAnimationFrame(raf);
    anims.clear();
    timeouts.forEach(clearTimeout); timeouts.clear();
    try { cur?.destroy?.(); } catch { /* ignore */ }
    cur = null;
    try { stopHost?.(); } catch { /* ignore */ }
    offs.forEach((o) => { try { o?.(); } catch { /* ignore */ } });
    document.querySelectorAll('.curtain').forEach((c) => c.remove());
  };
}
