// Never Have I Ever, own phones. Everyone answers privately on their own phone, then the reveal shows on every phone.
// The host's phone runs online.js; everyone renders the public view.
import { onlineEngine, mostExperienced } from './online.js';
import { buildDeck } from './engine.js';
import { PROMPTS } from './data.js';
import './style.css';

export function mountOnline(root, ctx) {
  const { h, ui, sound, haptic, store } = ctx;
  const meId = ctx.me;
  const now = () => ctx.room.now();
  const heat = Number(ctx.options.heat) || 2;
  const fingers = Number(ctx.options.fingers) || 5;

  let alive = true;
  let pub = null;
  let mine = null;
  let localSay = null;
  let cur = null;
  let doneHandled = false;
  let stopHost = null;
  let lastTickSec = -1;
  const offs = [];
  const timeouts = new Set();
  const later = (fn, ms) => { const t = setTimeout(() => { timeouts.delete(t); if (alive) fn(); }, ms); timeouts.add(t); return t; };

  const body = h('div.stage.nhie-stage');
  const finishBtn = ui.roundButton('check', finishEarly, { label: 'Finish game', color: 'white' });
  const bar = ctx.topbar('Never Have I Ever', { sub: 'Online', right: ctx.isHost ? finishBtn : null });
  root.append(bar, body);
  const setSub = (text) => { const t = bar.querySelector('small'); if (t && t.textContent !== text) t.textContent = text; };

  // ---------- plumbing ----------
  function gameOptions() {
    const used = store.get('used', []);
    const custom = (ctx.customCards || []).filter((c) => c.kind === 'prompt' && c.text).map((c) => c.text);
    const deck = buildDeck(PROMPTS, { heat, used, custom });
    store.set('used', [...new Set([...used, ...deck.slice(0, 60).map((d) => d.id)])].slice(-400));
    return { ...ctx.options, heat, fingers, deck, hostId: meId };
  }
  const startHost = () => { stopHost = ctx.runHost(onlineEngine, { options: gameOptions() }); };
  const act = (type, payload) => ctx.room.send(type, payload || null);
  if (ctx.isHost) startHost();
  offs.push(ctx.room.onState((p) => { pub = p || null; update(); }));
  offs.push(ctx.room.onPriv((m) => { mine = m || null; update(); }));

  const loop = setInterval(() => {
    if (!alive) return;
    if (pub && keyNow() !== cur?.key) update();
    cur?.tick?.();
  }, 200);

  const inGame = () => !pub || pub.players.some((p) => p.id === meId);
  const me = () => pub && pub.players.find((p) => p.id === meId);
  const imOut = () => !!me()?.out;

  async function finishEarly() {
    if (!pub || pub.phase === 'done') return;
    if (await ui.confirm('Finish the game?', 'Most fingers left wins.', { yes: 'Finish' })) act('finish');
  }

  function keyNow() {
    if (!pub) return 'wait';
    if (pub.phase === 'ask') return `a${pub.round}:${pub.text}`;
    if (pub.phase === 'reveal') return `r${pub.round}`;
    return 'done';
  }
  function update() {
    if (!alive) return;
    const key = keyNow();
    if (!cur || cur.key !== key) {
      cur?.destroy?.();
      if (key[0] === 'a') { localSay = null; lastTickSec = -1; }
      if (key !== 'done') doneHandled = false;
      cur = build(key);
      body.replaceChildren(cur.el);
      if (!pub) setSub('Online');
      else if (pub.phase === 'done') setSub('Results');
      else setSub(`Prompt ${pub.round + 1} · ${pub.players.filter((p) => !p.out).length} still in`);
      cur.enter?.();
    }
    cur.patch?.();
  }
  function build(key) {
    if (key === 'wait') return { key, el: h('div.nhie-center', h('div.stk.c-pink.nhie-wait.stk--slap', { style: { '--r': '-2deg' } }, h('span.print', 'Shuffling the prompts…'))) };
    if (key[0] === 'a') return buildAsk();
    if (key[0] === 'r') return buildReveal();
    return buildDone();
  }

  // ---------- bits ----------
  function fingerRow(left, total) {
    return h('span.nhie-fingers', { role: 'img', 'aria-label': `${left} of ${total} fingers left` },
      Array.from({ length: total }, (_, i) => h('span.nhie-f', { class: i < left ? 'nhie-f--up' : 'nhie-f--down' })));
  }
  const heatDots = (level) => h('div.nhie-heat', { role: 'img', 'aria-label': `Heat level ${level} of 4` },
    [1, 2, 3, 4].map((n) => h('span.nhie-dot', { class: n <= level ? 'nhie-dot--on' : '' })));
  const promptCard = () => h('div.paper.nhie-card.nhie-card--in',
    h('div.label.nhie-card__lead', 'Never have I ever'),
    h('p.nhie-card__text', `${pub.text}.`),
    heatDots(pub.level));

  /** One tile per player: face, name, fingers. cls(p) adds state classes, note(p) adds a small tag. */
  function board(players, { note = () => null, cls = () => '' } = {}) {
    return h('div.nhie-chips', players.map((p) => h('div.stk.nhie-chip', { class: `${p.out ? 'c-white nhie-chip--out' : 'c-white'} ${cls(p)}`.trim(), style: { '--r': '0deg' } },
      ui.playerChip(p, 36),
      h('span.nhie-chip__mid',
        h('span.nhie-chip__name', p.id === meId ? `${p.name} (you)` : p.name),
        p.out ? h('span.nhie-chip__out.label', 'Out') : fingerRow(p.lives, pub.fingers),
        note(p)))));
  }

  // ---------- ask ----------
  function buildAsk() {
    const q = pub;
    const fill = h('div.nhie-timer__fill');
    const secs = h('span.nhie-secs.print', '');
    const timer = h('div.nhie-timer', { role: 'progressbar', 'aria-label': 'Time left' }, fill);
    const status = h('p.nhie-status', { 'aria-live': 'polite' });
    const haveBtn = ui.button('I have', () => choose('have'), { color: 'pink', size: 'xl', block: true, sfx: null });
    const neverBtn = ui.button('Never', () => choose('never'), { color: 'lime', size: 'xl', block: true, sfx: null });
    const chipsHost = h('div.nhie-boardhost');
    let shownKey = '';
    const mySay = () => (mine && mine.say) || localSay;
    function choose(say) {
      if (mySay() || !pub || pub.phase !== 'ask' || !inGame() || imOut()) return;
      if (pub.endsAt && now() > pub.endsAt) return;
      localSay = say;
      sound.play(say === 'have' ? 'wrong' : 'pop', { volume: 0.5 }); haptic('select');
      act('answer', { say });
      patch();
    }
    function patch() {
      if (!pub || pub.phase !== 'ask') return;
      const s = mySay();
      const blocked = !!s || !inGame() || imOut();
      for (const [v, btn] of [['have', haveBtn], ['never', neverBtn]]) {
        btn.disabled = blocked;
        btn.classList.toggle('nhie-pick--on', s === v);
        btn.classList.toggle('nhie-pick--dim', !!s && s !== v);
        btn.setAttribute('aria-pressed', s === v ? 'true' : 'false');
      }
      const answered = pub.answered || [];
      const aliveN = pub.players.filter((p) => !p.out).length;
      status.textContent = !inGame() ? 'You joined late. Watching this round.'
        : imOut() ? `You are out. Watching (${answered.length}/${aliveN} answered)`
          : s ? `Locked in. Waiting for others (${answered.length}/${aliveN})` : 'Be honest. Nobody sees until everyone is in.';
      const k = `${answered.join(',')}|${pub.players.map((p) => p.lives).join(',')}`;
      if (k !== shownKey) {
        shownKey = k;
        chipsHost.replaceChildren(board(pub.players, { note: (p) => (answered.includes(p.id) ? h('span.nhie-tick', 'answered') : null) }));
      }
    }
    const hostRow = ctx.isHost ? h('div.nhie-row',
      ui.button('Close early', () => act('close'), { color: 'paper', size: 'sm', sfx: 'tap' }),
      ui.button('Skip prompt', () => { sound.play('flip', { volume: 0.5 }); act('skip'); }, { color: 'white', size: 'sm', disabled: !q.canSkip, sfx: null })) : null;
    return {
      key: keyNow(), patch,
      el: h('div.nhie-play',
        h('div.nhie-meta', h('span.pill', `#${q.round + 1}`), h('span.nhie-gap'), secs),
        timer,
        promptCard(),
        h('div.nhie-actions.nhie-actions--top', haveBtn, neverBtn, status),
        chipsHost,
        hostRow),
      enter() { sound.play('flip', { volume: 0.6 }); },
      tick() {
        if (!pub || pub.phase !== 'ask') return;
        if (!pub.endsAt) { secs.textContent = ''; fill.style.transform = 'scaleX(1)'; return; }
        const left = pub.endsAt - now();
        fill.style.transform = `scaleX(${Math.max(0, Math.min(1, left / pub.askMs))})`;
        const s = Math.max(0, Math.ceil(left / 1000));
        secs.textContent = String(s);
        const hot = left <= 6000;
        timer.classList.toggle('nhie-timer--hot', hot);
        secs.classList.toggle('nhie-secs--hot', hot);
        if (hot && s >= 1 && s <= 5 && s !== lastTickSec && !mySay() && inGame() && !imOut()) { lastTickSec = s; sound.play('tick', { volume: 0.5 }); haptic('tick'); }
      },
    };
  }

  // ---------- reveal ----------
  function buildReveal() {
    const r = pub.reveal || {};
    const have = r.have || [];
    const silent = r.silent || [];
    const newlyOut = r.newlyOut || [];
    const names = (ids) => ids.map((id) => pub.players.find((p) => p.id === id)?.name).filter(Boolean);
    const nextLabel = h('span.label.nhie-next', '');
    const banner = !have.length
      ? h('div.stk.c-lime.nhie-banner.stk--slap', { style: { '--r': '-1.5deg' } }, h('span.print', 'Nobody has'), h('small', 'Everyone keeps every finger.'))
      : h('div.stk.c-pink.nhie-banner.stk--slap', { style: { '--r': '1.5deg' } },
        h('span.print', have.length === 1 ? '1 player folds' : `${have.length} players fold`),
        h('small.nhie-banner__who', names(have).join(', ')));
    const el = h('div.nhie-res',
      h('div.nhie-res__scroll',
        promptCard(),
        banner,
        newlyOut.length ? h('div.stk.c-sun.nhie-banner', h('span.print', newlyOut.length > 1 ? 'Out!' : 'Out!'), h('small.nhie-banner__who', names(newlyOut).join(', '))) : null,
        board(pub.players, {
          cls: (p) => (have.includes(p.id) ? 'nhie-chip--fold' : ''),
          note: (p) => (have.includes(p.id) ? h('span.pill.nhie-pill-fold', 'HAS. -1 finger') : silent.includes(p.id) ? h('span.nhie-tick', 'no answer') : null),
        })),
      h('div.nhie-actions',
        ctx.isHost ? ui.button(pub.last ? 'See results' : 'Next prompt', () => act('next'), { color: 'sun', size: 'xl', block: true, sfx: 'sticker' }) : null,
        nextLabel));
    return {
      key: keyNow(), el,
      enter() {
        sound.play('whoosh', { volume: 0.3 });
        if (have.length) later(() => { sound.play('wrong', { volume: 0.5 }); haptic(have.includes(meId) ? 'fail' : 'tap'); }, 350);
        if (newlyOut.length) later(() => { sound.play('boom', { volume: 0.6 }); haptic('boom'); }, 700);
      },
      tick() {
        if (pub?.phase === 'reveal' && pub.nextAt) {
          const s = Math.max(0, Math.ceil((pub.nextAt - now()) / 1000));
          const txt = pub.last ? `Results in ${s}s` : `Next prompt in ${s}s`;
          if (nextLabel.textContent !== txt) nextLabel.textContent = txt;
        }
      },
    };
  }

  // ---------- results ----------
  function buildDone() {
    const d = pub;
    const byId = Object.fromEntries(d.players.map((p) => [p.id, p]));
    const winners = d.winners || [];
    const names = winners.map((id) => byId[id]?.name).filter(Boolean);
    const title = winners.length > 1 ? `${names.join(' & ')} share the win` : `${names[0] || 'Nobody'} wins!`;
    const why = {
      last: 'Last one standing.',
      prompts: 'The prompts ran out. Most fingers wins.',
      early: 'Finished early. Most fingers wins.',
      wipeout: 'Everyone left folded on the same prompt.',
    }[d.reason] || '';
    const exp = mostExperienced(d.players, d.lost);
    const rank = d.rank || [];
    const again = ctx.isHost
      ? ui.button('Play again', restartOnline, { color: 'sun', size: 'xl', block: true, sfx: 'sticker' })
      : ui.button('Waiting for host', null, { color: 'sun', size: 'xl', block: true, disabled: true, sfx: null });
    const el = h('div.nhie-res',
      h('div.nhie-res__scroll',
        ui.tape(title, { size: 'clamp(1.3rem, 6.4vw, 1.9rem)', rotate: -2 }),
        h('p.nhie-why', `${why} ${d.rounds} ${d.rounds === 1 ? 'prompt' : 'prompts'} played.`),
        exp ? h('div.paper.nhie-fact', h('span.label', 'Most experienced'),
          h('p.nhie-fact__t', exp.players.map((p) => p.name).join(' & ')),
          h('span.pill', `${exp.n} ${exp.n === 1 ? 'finger' : 'fingers'} folded`)) : null,
        h('div.nhie-rank', rank.map((r, i) => {
          const p = byId[r.id];
          if (!p) return null;
          return h('div.stk.nhie-rrow', { class: winners.includes(p.id) ? 'c-sun' : 'c-white', style: { '--r': '0deg' } },
            h('span.print.nhie-rrow__n', String(i + 1)),
            ui.playerChip(p, 34),
            h('span.nhie-rrow__mid',
              h('span.nhie-rrow__name', p.id === meId ? `${p.name} (you)` : p.name),
              r.lives > 0 ? fingerRow(r.lives, d.fingers) : h('span.label', 'Out')));
        }))),
      h('div.nhie-actions', again, ui.button('Done', () => ctx.exit(), { color: 'white', block: true })));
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
    doneHandled = false; localSay = null;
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
