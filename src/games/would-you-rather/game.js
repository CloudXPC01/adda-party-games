// Would You Rather: own phones (secret picks, host runs the engine) or one phone (show of hands, enter the count).
import { engine, buildDeck, parsePair, titles } from './engine.js';
import { PAIRS } from './data.js';
import './style.css';

const SIDE_COLOR = { a: 'tang', b: 'lilac' };

export function mount(root, ctx) {
  const { h, ui, sound, haptic, store } = ctx;
  const online = ctx.mode === 'online';
  const meId = online ? ctx.me : null;
  const now = () => (online ? ctx.room.now() : Date.now());
  const heat = Number(ctx.options.heat) || 2;
  const rounds = Number(ctx.options.rounds ?? 10);

  let alive = true;
  let state = null;
  let pub = null;
  let mine = null;
  let localPick = null;
  let cur = null;
  let doneHandled = false;
  let stopHost = null;
  let lastTickSec = -1;
  const offs = [];
  const timeouts = new Set();
  const later = (fn, ms) => { const t = setTimeout(() => { timeouts.delete(t); if (alive) fn(); }, ms); timeouts.add(t); return t; };

  const body = h('div.stage.wyr-stage');
  const finishBtn = ui.roundButton('check', finishEarly, { label: 'Finish game', color: 'white' });
  const bar = ctx.topbar('Would You Rather', { sub: online ? 'Online' : '', right: online && !ctx.isHost ? null : finishBtn });
  root.append(bar, body);
  const setSub = (text) => { const t = bar.querySelector('small'); if (t && t.textContent !== text) t.textContent = text; };

  // ---------- plumbing ----------
  function gameOptions() {
    const used = store.get('used', []);
    const custom = (ctx.customCards || []).filter((c) => c.kind === 'pair' && c.text).map((c) => parsePair(c.text)).filter(Boolean);
    const deck = buildDeck(PAIRS, { heat, count: rounds, used, custom });
    store.set('used', [...new Set([...used, ...deck.map((d) => d.id)])].slice(-300));
    return { ...ctx.options, heat, rounds, deck, hostId: meId, manual: !online };
  }
  function refreshLocal() { pub = engine.publicView(state); mine = null; update(); }
  function startLocal() {
    state = engine.init(ctx.players, gameOptions());
    doneHandled = false; localPick = null;
    cur?.destroy?.(); cur = null;
    refreshLocal();
  }
  function act(type, payload) {
    if (online) { ctx.room.send(type, payload); return; }
    const next = engine.reduce(state, { from: null, type, payload, at: Date.now() });
    if (next !== state) { state = next; refreshLocal(); }
  }
  function startHost() { stopHost = ctx.runHost(engine, { options: gameOptions() }); }


  const loop = setInterval(() => {
    if (!alive) return;
    if (online && pub && keyNow() !== cur?.key) update();
    cur?.tick?.();
  }, 200);

  // ---------- which screen ----------
  function keyNow() {
    if (!pub) return 'wait';
    if (pub.phase === 'pick') return `p${pub.round}:${pub.a}`;
    if (pub.phase === 'reveal') return `r${pub.round}`;
    return 'done';
  }
  function update() {
    if (!alive) return;
    const key = keyNow();
    if (!cur || cur.key !== key) {
      cur?.destroy?.();
      if (key[0] === 'p') { localPick = null; lastTickSec = -1; }
      if (key !== 'done') doneHandled = false;
      cur = build(key);
      body.replaceChildren(cur.el);
      if (!pub) setSub(online ? 'Online' : '');
      else if (pub.phase === 'done') setSub('Final screen');
      else setSub(pub.endless ? `Round ${pub.round + 1}` : `Round ${pub.round + 1} of ${pub.total}`);
      cur.enter?.();
    }
    cur.patch?.();
  }
  function build(key) {
    if (key === 'wait') return { key, el: h('div.wyr-center', h('div.stk.c-cobalt.wyr-wait.stk--slap', { style: { '--r': '-2deg' } }, h('span.print', 'Dealing the dilemmas…'))) };
    if (key[0] === 'p') return online ? buildPickOnline() : buildHands();
    if (key[0] === 'r') return buildReveal();
    return buildDone();
  }
  const inGame = () => !online || !pub || pub.players.some((p) => p.id === meId);

  async function finishEarly() {
    if (!pub || pub.phase === 'done') return;
    if (await ui.confirm('Finish the game?', 'Go to the final screen now.', { yes: 'Finish' })) act('finish', null);
  }

  const heatDots = (level) => h('div.wyr-heat', { role: 'img', 'aria-label': `Heat level ${level} of 4` },
    [1, 2, 3, 4].map((n) => h('span.wyr-dot', { class: n <= level ? 'wyr-dot--on' : '' })));

  function optionSticker(side, text, { tag = 'button', onclick = null, extra = null } = {}) {
    const el = h(`${tag}.stk.wyr-opt.c-${SIDE_COLOR[side]}`, { class: onclick ? 'press' : '', type: tag === 'button' ? 'button' : null, style: { '--r': side === 'a' ? '-1.2deg' : '1.2deg' }, onclick },
      h('span.wyr-opt__l.print', side.toUpperCase()),
      h('span.wyr-opt__t', text),
      extra);
    return el;
  }
  const orBadge = () => h('div.wyr-or', h('span.print', 'OR'));
  const header = (q) => h('div.wyr-head', h('span.label', 'Would you rather'), h('span.wyr-gap'), heatDots(q.level));

  // ---------- pick: own phones ----------
  function buildPickOnline() {
    const q = pub;
    const fill = h('div.wyr-timer__fill');
    const secs = h('span.wyr-secs.print', '');
    const timer = h('div.wyr-timer', { role: 'progressbar', 'aria-label': 'Time left' }, fill);
    const status = h('p.wyr-status', { 'aria-live': 'polite' });
    const dots = h('div.wyr-who');
    const a = optionSticker('a', q.a, { onclick: () => choose('a') });
    const b = optionSticker('b', q.b, { onclick: () => choose('b') });
    const myPick = () => (mine && mine.pick) || localPick;
    function choose(side) {
      if (myPick() || !pub || pub.phase !== 'pick' || !inGame()) return;
      if (pub.endsAt && now() > pub.endsAt) return;
      localPick = side;
      sound.play('sticker', { volume: 0.6 }); haptic('select');
      act('pick', { side });
      patch();
    }
    function patch() {
      const mp = myPick();
      [['a', a], ['b', b]].forEach(([s, el]) => {
        el.disabled = !!mp || !inGame();
        el.classList.toggle('wyr-opt--picked', mp === s);
        el.classList.toggle('wyr-opt--dim', !!mp && mp !== s);
        el.setAttribute('aria-pressed', mp === s ? 'true' : 'false');
      });
      const answered = pub.answered || [];
      status.textContent = !inGame() ? 'You joined late. Watching this round.'
        : mp ? `Locked in. Waiting for others (${answered.length}/${pub.players.length})` : 'Tap A or B. Nobody sees until everyone is in.';
      dots.replaceChildren(pub.players.map((p) => h('span.wyr-who__p', { class: answered.includes(p.id) ? 'is-in' : '', title: p.name }, ui.playerChip(p, 28), answered.includes(p.id) ? h('span.wyr-who__tick', '✓') : null)));
    }
    return {
      key: keyNow(), patch,
      el: h('div.wyr-pick',
        h('div.wyr-meta', h('span.pill', q.endless ? `#${q.round + 1}` : `${q.round + 1} / ${q.total}`), h('span.wyr-gap'), secs),
        timer, header(q),
        h('div.wyr-opts', a, orBadge(), b),
        status, dots),
      enter() { sound.play('flip', { volume: 0.6 }); },
      tick() {
        if (!pub || pub.phase !== 'pick') return;
        if (!pub.endsAt) { secs.textContent = ''; fill.style.transform = 'scaleX(1)'; return; }
        const left = pub.endsAt - now();
        fill.style.transform = `scaleX(${Math.max(0, Math.min(1, left / pub.pickMs))})`;
        const s = Math.max(0, Math.ceil(left / 1000));
        secs.textContent = String(s);
        const hot = left <= 8000;
        timer.classList.toggle('wyr-timer--hot', hot);
        secs.classList.toggle('wyr-secs--hot', hot);
        if (hot && s >= 1 && s <= 5 && s !== lastTickSec && !myPick()) { lastTickSec = s; sound.play('tick', { volume: 0.5 }); haptic('tick'); }
      },
    };
  }

  // ---------- pick: one phone, show of hands ----------
  function buildHands() {
    const q = pub;
    const n = q.players.length;
    let aCount = 0;
    const aNum = h('span.wyr-count__n.print', '0');
    const bNum = h('span.wyr-count__n.print', String(n));
    const minusBtn = h('button.stk.press.wyr-step.c-white', { type: 'button', 'aria-label': 'One fewer hand for A', onclick: () => set(aCount - 1) }, '−');
    const plusBtn = h('button.stk.press.wyr-step.c-white', { type: 'button', 'aria-label': 'One more hand for A', onclick: () => set(aCount + 1) }, '+');
    function set(v) {
      aCount = Math.max(0, Math.min(n, v));
      aNum.textContent = String(aCount); bNum.textContent = String(n - aCount);
      minusBtn.disabled = aCount <= 0; plusBtn.disabled = aCount >= n;
      sound.play('tap', { volume: 0.5 }); haptic('select');
    }
    minusBtn.disabled = true;
    return {
      key: keyNow(),
      el: h('div.wyr-pick',
        header(q),
        h('div.wyr-opts', optionSticker('a', q.a, { tag: 'div' }), orBadge(), optionSticker('b', q.b, { tag: 'div' })),
        h('div.wyr-hands',
          h('span.label', 'Count hands: who picked A?'),
          h('div.wyr-count',
            minusBtn,
            h('div.wyr-count__box', h('span.label', 'A'), aNum),
            plusBtn,
            h('div.wyr-count__box.wyr-count__box--b', h('span.label', 'B'), bNum))),
        ui.button('Reveal split', () => act('tally', { a: aCount }), { color: 'sun', size: 'xl', block: true, sfx: 'sticker' })),
      enter() { sound.play('flip', { volume: 0.6 }); },
    };
  }

  // ---------- reveal ----------
  function buildReveal() {
    const r = pub.result;
    const total = r.a + r.b;
    const pa = total ? Math.round((r.a / total) * 100) : 50;
    const byId = Object.fromEntries(pub.players.map((p) => [p.id, p]));
    const side = (s) => Object.keys(r.picks || {}).filter((id) => r.picks[id] === s).map((id) => byId[id]).filter(Boolean);
    const last = !pub.endless && pub.round + 1 >= pub.total;
    const fillA = h('div.wyr-split__a', { style: { width: '50%' } }, h('span.print', String(r.a)));
    const fillB = h('div.wyr-split__b', h('span.print', String(r.b)));
    const split = h('div.wyr-split', { role: 'img', 'aria-label': `${r.a} picked A, ${r.b} picked B` }, fillA, fillB);

    const col = (s) => h('div.wyr-col', h('div.label.wyr-col__t', `${s.toUpperCase()} · ${r[s]}`),
      online ? h('div.wyr-col__names', side(s).map((p) => h('span.wyr-who-pill', ui.playerChip(p, 24), h('span.wyr-who-pill__n', p.name)))) : null);

    let banner;
    const defTimer = h('div.wyr-def__bar', h('div.wyr-def__fill'));
    if (!total) banner = h('div.stk.c-white.wyr-banner.stk--slap', h('span.print', 'No picks'), h('small', 'Nobody answered in time.'));
    else if (!r.minority && (r.a === 0 || r.b === 0)) banner = h('div.stk.c-lime.wyr-banner.stk--slap', { style: { '--r': '-1.5deg' } }, h('span.print', 'Everyone agrees'), h('small', 'No defence needed.'));
    else if (!r.minority) banner = h('div.stk.c-sun.wyr-banner.stk--slap', { style: { '--r': '1.5deg' } }, h('span.print', 'Dead heat'), h('small', 'Nobody has to defend. Argue it out anyway.'));
    else {
      const who = online ? (r.defenders || []).map((id) => byId[id]?.name).filter(Boolean).join(', ') : `Everyone who put a hand up for ${r.minority.toUpperCase()}`;
      banner = h('div.stk.c-pink.wyr-banner.stk--slap', { style: { '--r': '-1.5deg' } },
        h('span.print', `Team ${r.minority.toUpperCase()}: defend it!`), h('small.wyr-banner__who', who), online ? defTimer : null);
    }

    const nextLabel = h('span.label.wyr-next', '');
    const foot = h('div.wyr-foot');
    const eligible = !online || ctx.isHost || (r.defenders || []).includes(meId) || (!r.minority && inGame());
    const nextText = last ? 'See results' : r.minority ? 'Defended, next' : 'Next dilemma';
    if (eligible) foot.append(ui.button(nextText, () => act('next'), { color: 'sun', size: 'xl', block: true, sfx: 'sticker' }));
    if (online) foot.append(nextLabel);

    const el = h('div.wyr-revwrap',
      h('div.wyr-scroll',
        h('div.wyr-opts.wyr-opts--sm', optionSticker('a', pub.a, { tag: 'div' }), optionSticker('b', pub.b, { tag: 'div' })),
        split,
        banner,
        h('div.wyr-cols', col('a'), col('b'))),
      foot);
    return {
      key: keyNow(), el,
      enter() {
        later(() => { fillA.style.width = `${pa}%`; }, 80);
        sound.play('whoosh', { volume: 0.3 });
        later(() => {
          if (r.minority) { sound.play('buzzer', { volume: 0.4 }); haptic('heavy'); } else { sound.play('correct', { volume: 0.6 }); haptic('success'); }
        }, 700);
      },
      tick() {
        if (online && pub?.phase === 'reveal' && pub.nextAt) {
          const left = pub.nextAt - now();
          const s = Math.max(0, Math.ceil(left / 1000));
          const txt = r.minority ? `Defence time left: ${s}s` : `Next in ${s}s`;
          if (nextLabel.textContent !== txt) nextLabel.textContent = txt;
          const f = defTimer.firstChild;
          if (f) f.style.transform = `scaleX(${Math.max(0, Math.min(1, left / (pub.defendMs || 20000)))})`;
        }
      },
    };
  }

  // ---------- final ----------
  function buildDone() {
    const d = pub;
    const log = d.log || [];
    const decided = log.filter((x) => x.na + x.nb > 0);
    const closest = decided.length ? decided.reduce((m, x) => (Math.abs(x.na - x.nb) < Math.abs(m.na - m.nb) ? x : m)) : null;
    const lopsided = decided.length ? decided.reduce((m, x) => (Math.abs(x.na - x.nb) > Math.abs(m.na - m.nb) ? x : m)) : null;
    const unanimous = decided.filter((x) => x.na === 0 || x.nb === 0).length;
    const t = online ? titles(d.players, d.stats || {}) : null;

    const roundLine = (title, x) => x ? h('div.paper.wyr-fact',
      h('span.label', title),
      h('p.wyr-fact__t', `${x.a}  vs  ${x.b}`),
      h('span.pill', `${x.na} : ${x.nb}`)) : null;

    const playerRows = t ? t.rows.slice().sort((a, b) => b.rate - a.rate || b.decided - a.decided).map((r) => h('div.stk.wyr-prow.c-white', { class: t.hive.includes(r.p.id) && r.decided ? 'c-sun' : '' },
      ui.playerChip(r.p, 34),
      h('div.wyr-prow__mid',
        h('span.wyr-prow__name', r.p.name),
        h('span.wyr-prow__tags',
          r.decided && t.hive.includes(r.p.id) ? h('span.pill', 'Hive mind') : null,
          t.wolf.includes(r.p.id) ? h('span.pill.wyr-pill-wolf', 'Lone wolf') : null)),
      h('span.wyr-prow__s', r.decided ? `${r.agree} / ${r.decided}` : '0 / 0'))) : null;

    const again = online
      ? (ctx.isHost ? ui.button('Play again', restartOnline, { color: 'sun', size: 'xl', block: true, sfx: 'sticker' })
        : ui.button('Waiting for host', null, { color: 'sun', size: 'xl', block: true, disabled: true, sfx: null }))
      : ui.button('Play again', startLocal, { color: 'sun', size: 'xl', block: true, sfx: 'sticker' });

    const el = h('div.wyr-revwrap',
      h('div.wyr-scroll',
        ui.tape(online ? 'Who agreed with the group?' : 'How the room split', { size: 'clamp(1.25rem, 6.2vw, 1.8rem)', rotate: -2 }),
        h('p.wyr-sum', `${log.length} ${log.length === 1 ? 'dilemma' : 'dilemmas'} played. ${unanimous} ${unanimous === 1 ? 'was' : 'were'} unanimous.`),
        t ? h('div.wyr-pl', h('div.label', 'Agreed with the group'), playerRows) : null,
        roundLine('Closest call', closest),
        roundLine('Most one-sided', lopsided)),
      h('div.wyr-foot', again, ui.button('Done', () => ctx.exit(), { color: 'white', block: true })));
    return {
      key: 'done', el,
      enter() {
        if (doneHandled) return;
        doneHandled = true;
        later(() => ctx.celebrate({ count: 90 }), 200);
      },
    };
  }

  function restartOnline() {
    if (!online || !ctx.isHost) return;
    stopHost?.();
    doneHandled = false; localPick = null;
    startHost();
  }

  // Start last: the screen builders above must exist before the first render.
  if (online) {
    if (ctx.isHost) startHost();
    offs.push(ctx.room.onState((p) => { pub = p; update(); }));
    offs.push(ctx.room.onPriv((m) => { mine = m; update(); }));
  } else {
    startLocal();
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
