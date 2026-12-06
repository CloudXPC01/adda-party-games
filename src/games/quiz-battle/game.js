// Quiz Battle: own phones (host runs the engine) or solo practice (same engine, run locally).
import { engine } from './engine.js';
import './style.css';

const LETTERS = ['A', 'B', 'C', 'D'];
const OPT_COLORS = ['tang', 'sky', 'sun', 'lilac']; // pink/lime are reserved for wrong/right
const ME_LOCAL = { id: 'me', name: 'You', color: '#ffd23f' };

export function mount(root, ctx) {
  const { h, ui, sound, haptic } = ctx;
  const online = ctx.mode === 'online';
  const meId = online ? ctx.me : ME_LOCAL.id;
  const now = () => (online ? ctx.room.now() : Date.now());

  let alive = true;
  let state = null;          // local full state (solo only)
  let pub = null;            // public view
  let mine = null;           // private view (online) / derived (solo)
  let localPick = null;      // optimistic pick for the current question
  let pickFor = -1;          // question index localPick belongs to
  let cur = null;            // { key, el, frame(t), patch() }
  let lastStreak = 0;
  let revealedFor = -1;      // question index we already played the reveal sound for
  let doneHandled = false;
  let ticked = -1;           // last whole second we played tick for
  let stopHost = null;
  const offs = [];
  const timeouts = new Set();
  const tweens = [];
  const later = (fn, ms) => { const t = setTimeout(() => { timeouts.delete(t); if (alive) fn(); }, ms); timeouts.add(t); return t; };

  const body = h('div.stage.qb-stage');
  root.append(ctx.topbar('Quiz Battle', { sub: online ? 'Online' : 'Solo practice' }), body);
  const setSub = (text) => { const t = root.querySelector('.topbar__title small'); if (t && t.textContent !== text) t.textContent = text; };

  // ---------- plumbing ----------
  function refreshLocal() {
    pub = engine.publicView(state);
    mine = engine.privateView(state, meId);
    update();
  }

  function startLocal() {
    state = engine.init([ME_LOCAL], { ...ctx.options, manual: true });
    localPick = null; pickFor = -1; lastStreak = 0; revealedFor = -1; doneHandled = false; ticked = -1;
    cur = null;
    refreshLocal();
  }

  function act(type, payload) {
    if (online) { ctx.room.send(type, payload); return; }
    const next = engine.reduce(state, { from: meId, type, payload, at: Date.now() });
    if (next !== state) { state = next; refreshLocal(); }
  }

  function startHost() { stopHost = ctx.runHost(engine); }

  if (online) {
    if (ctx.isHost) startHost();
    offs.push(ctx.room.onState((p) => { pub = p; update(); }));
    offs.push(ctx.room.onPriv((m) => { mine = m; update(); }));
  } else {
    startLocal();
  }

  const loop = setInterval(() => {
    if (!online && state) {
      const next = engine.tick(state, Date.now());
      if (next !== state) { state = next; refreshLocal(); }
    }
  }, 250);

  let raf = 0;
  const frame = (t) => {
    if (!alive) return;
    raf = requestAnimationFrame(frame);
    // phase can flip purely by the clock (countdown finished), so re-check the key every frame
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

  // ---------- which screen ----------
  function keyNow() {
    if (!pub) return 'wait';
    if (pub.phase === 'ready') return 'ready';
    if (pub.phase === 'question') {
      if (pub.i === 0 && now() < pub.startedAt) return 'ready';
      return `q${pub.i}`;
    }
    if (pub.phase === 'reveal') return `r${pub.i}`;
    return 'done';
  }

  function update() {
    if (!alive) return;
    if (pub && pickFor !== pub.i) { localPick = null; pickFor = pub.i; }
    const key = keyNow();
    if (!cur || cur.key !== key) {
      cur?.destroy?.();
      if (key === 'ready' || key === 'wait') { doneHandled = false; revealedFor = -1; lastStreak = 0; }
      tweens.length = 0;
      ticked = -1;
      cur = build(key);
      body.replaceChildren(cur.el);
      const sub = key.startsWith('q') || key.startsWith('r') ? `Question ${pub.i + 1} of ${pub.total}` : key === 'done' ? 'Final scores' : online ? 'Online' : 'Solo practice';
      setSub(sub);
      cur.enter?.();
    }
    cur.patch?.();
  }

  function build(key) {
    if (key === 'wait') return buildReady(null);
    if (key === 'ready') return buildReady(pub);
    if (key[0] === 'q') return buildQuestion();
    if (key[0] === 'r') return buildReveal();
    return buildDone();
  }

  const youRow = (board) => board.find((b) => b.id === meId);
  const inGame = () => !online || !pub || pub.players.some((p) => p.id === meId);

  // ---------- get ready ----------
  function buildReady(p) {
    const num = h('div.qb-count.print', '');
    const sub = h('p.qb-ready-sub', p ? `${p.total} questions. Faster right answers score more.` : 'Waiting for the host…');
    const el = h('div.qb-center',
      h('div.stk.c-cobalt.qb-ready.stk--slap', { style: { '--r': '-2deg' } },
        h('div.label', 'Quiz Battle'),
        h('div.print.qb-ready-title', 'Get ready…'),
        num),
      sub);
    let last = '';
    return {
      key: p ? 'ready' : 'wait',
      el,
      frame() {
        if (!pub || pub.phase !== 'question') return;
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

  // ---------- question ----------
  function buildQuestion() {
    const q = pub;
    const solo = !online;
    const fill = h('div.qb-bar__fill');
    const secs = h('div.qb-secs.print', '');
    const bar = h('div.qb-bar', { role: 'progressbar', 'aria-label': 'Time left' }, fill);
    const status = h('div.qb-status', { 'aria-live': 'polite' });
    const who = h('div.qb-who');
    const streak = solo ? h('span.pill.qb-streak', '') : null;
    const optEls = q.o.map((text, i) => h(`button.stk.press.qb-opt.c-${OPT_COLORS[i]}`, {
      type: 'button',
      onclick: () => choose(i),
    }, h('span.qb-opt__l.print', LETTERS[i]), h('span.qb-opt__t', text)));
    const el = h('div.qb-q',
      h('div.qb-meta',
        h('span.pill', `${q.i + 1} / ${q.total}`),
        streak,
        h('span.qb-meta__gap'),
        secs),
      bar,
      h('div.paper.qb-qcard', h('p.qb-qtext', q.q)),
      h('div.qb-opts', optEls),
      status,
      online ? who : null);

    function locked() { return localPick != null || (mine && mine.i != null); }
    function pickedIndex() { return mine && mine.i != null ? mine.i : localPick; }

    function choose(i) {
      if (locked() || !pub || pub.phase !== 'question' || now() < pub.startedAt || now() > pub.endsAt || !inGame()) return;
      localPick = i; pickFor = pub.i;
      sound.play('pop', { volume: 0.7 }); haptic('select');
      act('answer', { i });
      cur?.patch?.();
    }

    function patch() {
      const lk = locked();
      const pi = pickedIndex();
      const started = now() >= pub.startedAt;
      optEls.forEach((b, i) => {
        b.disabled = lk || !started || !inGame();
        b.classList.toggle('qb-opt--picked', lk && pi === i);
        b.classList.toggle('qb-opt--dim', lk && pi !== i);
        b.setAttribute('aria-pressed', lk && pi === i ? 'true' : 'false');
      });
      const answered = pub.answered || [];
      const total = pub.players.length;
      if (!inGame()) status.textContent = 'You joined late. Watching this round.';
      else if (lk) status.textContent = online ? `Locked in. Waiting for others (${answered.length}/${total})` : 'Locked in';
      else status.textContent = started ? 'Tap your answer' : 'Get ready…';
      status.classList.toggle('qb-status--locked', lk);
      if (online) {
        who.replaceChildren(pub.players.map((p) => h('span.qb-who__p', { class: answered.includes(p.id) ? 'is-in' : '', title: p.name },
          ui.playerChip(p, 32), answered.includes(p.id) ? h('span.qb-who__tick', '✓') : null)));
      }
      if (streak) { streak.textContent = `Streak ${lastStreak}`; streak.hidden = lastStreak < 1; }
    }

    return {
      key: `q${q.i}`,
      el,
      patch,
      enter() { sound.play('whoosh', { volume: 0.35 }); },
      frame() {
        if (!pub || pub.phase !== 'question') return;
        const t = now();
        const left = pub.endsAt - t;
        const f = t < pub.startedAt ? 1 : Math.max(0, Math.min(1, left / pub.timerMs));
        fill.style.transform = `scaleX(${f})`;
        const s = Math.max(0, Math.ceil(left / 1000));
        const shown = t < pub.startedAt ? Math.ceil(pub.timerMs / 1000) : s;
        if (secs.textContent !== String(shown)) secs.textContent = String(shown);
        const hot = t >= pub.startedAt && left <= 3000;
        bar.classList.toggle('qb-bar--hot', hot);
        secs.classList.toggle('qb-secs--hot', hot);
        if (t >= pub.startedAt && optEls[0].disabled && !locked() && inGame() && left > 0) patch();
        if (hot && s >= 1 && s <= 3 && s !== ticked && !locked()) {
          ticked = s;
          sound.play('tick', { volume: 0.55 }); haptic('tick');
        }
      },
    };
  }

  // ---------- reveal ----------
  function buildReveal() {
    const r = pub;
    const row = youRow(r.board);
    const pick = row ? row.pick : -1;
    const ok = pick === r.c;
    const solo = !online;
    if (row) lastStreak = row.streak;

    const banner = !row
      ? h('div.stk.c-white.qb-banner', 'Watching this one')
      : pick < 0
        ? h('div.stk.c-ink.qb-banner.stk--slap', h('span.print', 'Time’s up'), h('small', 'No answer, no points'))
        : ok
          ? h('div.stk.c-lime.qb-banner.stk--slap', { style: { '--r': '-2deg' } }, h('span.print', `+${row.pts}`), h('small', row.streak > 1 ? `Right! Streak ${row.streak}` : 'Right!'))
          : h('div.stk.c-pink.qb-banner.stk--slap', { style: { '--r': '2deg' } }, h('span.print', 'Wrong'), h('small', 'Better luck next one'));

    const opts = r.o.map((text, i) => {
      const right = i === r.c;
      const mineWrong = i === pick && !right;
      return h(`div.stk.qb-opt.qb-opt--rev.${right ? 'c-lime' : mineWrong ? 'c-pink' : 'c-white'}`, { class: right || mineWrong ? '' : 'qb-opt--dim' },
        h('span.qb-opt__l.print', right ? '✓' : mineWrong ? '✕' : LETTERS[i]),
        h('span.qb-opt__t', text),
        r.counts && online ? h('span.pill.qb-opt__n', String(r.counts[i])) : null);
    });

    // leaderboard: rows sit at their previous position, then slide to the new one
    const n = r.board.length;
    const board = h('div.qb-board', { style: { '--n': n } });
    const rows = r.board.map((b) => {
      const before = b.score - b.pts;
      const scoreEl = h('span.qb-row__s.print', String(before));
      const mv = b.move > 0 ? h('span.qb-row__mv.qb-up', `▲${b.move}`) : b.move < 0 ? h('span.qb-row__mv.qb-down', `▼${-b.move}`) : null;
      const el = h('div.stk.qb-row', { class: [b.id === meId ? 'qb-row--me c-sun' : 'c-white', b.pts > 0 ? 'qb-row--got' : ''].join(' '), style: { '--pos': b.rank + b.move } },
        h('span.qb-row__rank.print', String(b.rank + 1)),
        ui.playerChip(b, 34),
        h('span.qb-row__name', b.id === meId && !solo ? `${b.name} (you)` : b.name),
        mv,
        b.pts > 0 ? h('span.qb-row__pts', `+${b.pts}`) : null,
        scoreEl);
      board.append(el);
      return { el, b, scoreEl, before };
    });

    const footer = h('div.qb-foot');
    const nextEl = h('span.qb-next.label', '');
    if (solo) {
      const last = r.i + 1 >= r.total;
      footer.append(ui.button(last ? 'See results' : 'Next question', () => act('next'), { color: 'sun', size: 'xl', block: true, sfx: 'sticker' }));
    } else {
      footer.append(nextEl);
    }

    const el = h('div.qb-scroll',
      banner,
      h('div.paper.qb-qcard.qb-qcard--sm', h('p.qb-qtext', r.q)),
      h('div.qb-opts', opts),
      h('div.qb-bh', h('span.label', 'Leaderboard'), solo ? h('span.pill', `Score ${row ? row.score : 0}`) : null),
      board,
      footer);

    return {
      key: `r${r.i}`,
      el,
      enter() {
        if (revealedFor !== r.i) {
          revealedFor = r.i;
          if (row && ok) { sound.play('correct', { volume: 0.9 }); haptic('success'); }
          else if (row && pick < 0) { sound.play('buzzer', { volume: 0.6 }); haptic('fail'); }
          else if (row) { sound.play('wrong', { volume: 0.8 }); haptic('fail'); }
        }
        later(() => {
          rows.forEach(({ el: re, b, scoreEl, before }) => {
            re.style.setProperty('--pos', String(b.rank));
            if (b.pts > 0) tweens.push({ el: scoreEl, from: before, to: b.score, t0: performance.now(), dur: 700 });
          });
          if (rows.some((x) => x.b.move !== 0)) sound.play('whoosh', { volume: 0.3 });
        }, 750);
      },
      frame() {
        if (online && pub?.phase === 'reveal' && pub.nextAt) {
          const s = Math.max(0, Math.ceil((pub.nextAt - now()) / 1000));
          const txt = pub.i + 1 >= pub.total ? `Final results in ${s}s` : `Next question in ${s}s`;
          if (nextEl.textContent !== txt) nextEl.textContent = txt;
        }
      },
    };
  }

  // ---------- final ----------
  function buildDone() {
    const d = pub;
    const row = youRow(d.board);
    const solo = !online;
    let newBest = false;
    let best = 0;
    if (solo && row && !doneHandled) {
      best = ctx.store.get('best', 0) || 0;
      if (row.score > best) { newBest = true; best = row.score; ctx.store.set('best', best); }
      ctx.store.set('bestStreak', Math.max(ctx.store.get('bestStreak', 0) || 0, row.best));
    } else if (solo) {
      best = ctx.store.get('best', 0) || 0;
    }

    const podiumRows = d.board.slice(0, 3);
    const order = podiumRows.length === 3 ? [1, 0, 2] : podiumRows.length === 2 ? [1, 0] : [0];
    const heights = ['112px', '78px', '58px'];
    const podium = solo ? null : h('div.qb-podium', order.map((idx) => {
      const b = podiumRows[idx];
      return h('div.qb-pod', { class: `qb-pod--${idx + 1}` },
        ui.playerChip(b, idx === 0 ? 56 : 44),
        h('div.qb-pod__name', b.name),
        h(`div.stk.qb-pod__block.c-${idx === 0 ? 'sun' : idx === 1 ? 'sky' : 'tang'}`, { style: { height: heights[idx] } },
          h('span.print', String(idx + 1)), h('small', `${b.score}`)));
    }));

    const rest = solo ? [] : d.board.slice(3);
    const soloCard = !solo || !row ? null : h('div.stk.c-sun.qb-solo.stk--slap', { style: { '--r': '-1.5deg' } },
      h('div.label', 'Your score'),
      h('div.print.qb-solo__n', String(row.score)),
      h('div.qb-solo__row',
        h('span.pill', `${row.correct} / ${d.total} right`),
        h('span.pill', `Best streak ${row.best}`)),
      newBest ? h('div.stk.c-pink.qb-newbest', { style: { '--r': '3deg' } }, h('span.print', 'New best!')) : h('div.qb-solo__best', `Best score: ${best}`));

    const youLine = solo || !row ? null : h('div.stk.c-white.qb-you', h('span.label', 'You finished'), h('span.print', `#${row.rank + 1}`), h('span.qb-you__s', `${row.score} pts · ${row.correct} / ${d.total} right`));

    const again = online
      ? (ctx.isHost
        ? ui.button('Play again', () => restartOnline(), { color: 'sun', size: 'xl', block: true, sfx: 'sticker' })
        : ui.button('Waiting for host', null, { color: 'sun', size: 'xl', block: true, disabled: true, sfx: null }))
      : ui.button('Play again', () => startLocal(), { color: 'sun', size: 'xl', block: true, sfx: 'sticker' });

    const el = h('div.qb-scroll',
      h('div.qb-title.print', solo ? 'All done' : 'Final podium'),
      soloCard,
      podium,
      youLine,
      rest.length ? h('div.qb-rest', rest.map((b) => h('div.stk.c-white.qb-row.qb-row--static', { class: b.id === meId ? 'qb-row--me' : '' },
        h('span.qb-row__rank.print', String(b.rank + 1)), ui.playerChip(b, 34), h('span.qb-row__name', b.name), h('span.qb-row__s.print', String(b.score))))) : null,
      h('div.qb-foot', again, ui.button('Done', () => ctx.exit(), { color: 'white', block: true })));

    return {
      key: 'done',
      el,
      enter() {
        if (doneHandled) return;
        doneHandled = true;
        const win = solo ? (row && (newBest || row.correct >= d.total / 2)) : (row && row.rank < 3);
        if (win) ctx.celebrate({ count: 110 });
        else { sound.play('pop', { volume: 0.7 }); haptic('heavy'); }
      },
    };
  }

  function restartOnline() {
    if (!online || !ctx.isHost) return;
    stopHost?.();
    doneHandled = false; revealedFor = -1; localPick = null; pickFor = -1; lastStreak = 0;
    startHost(); // re-inits the engine and publishes a fresh "ready" state to everyone
  }

  return () => {
    alive = false;
    cancelAnimationFrame(raf);
    clearInterval(loop);
    timeouts.forEach(clearTimeout); timeouts.clear();
    tweens.length = 0;
    stopHost?.();
    offs.forEach((o) => { try { o?.(); } catch { /* ignore */ } });
    cur?.destroy?.();
  };
}
