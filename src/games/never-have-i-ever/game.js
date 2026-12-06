// Never Have I Ever: one phone. Tap everyone who HAS done it; each of them folds a finger down.
import { engine, buildDeck, replay, standings, aliveIds } from './engine.js';
import { PROMPTS } from './data.js';
import { mountOnline } from './online-game.js';
import './style.css';

export function mount(root, ctx) {
  if (ctx.mode === 'online') return mountOnline(root, ctx);
  const { h, ui, sound, haptic, store } = ctx;
  const heat = Number(ctx.options.heat) || 2;
  const fingers = Number(ctx.options.fingers) || 5;

  let alive = true;
  let state = null;
  let sel = new Set();
  let doneHandled = false;
  const timeouts = new Set();
  const later = (fn, ms) => { const t = setTimeout(() => { timeouts.delete(t); if (alive) fn(); }, ms); timeouts.add(t); return t; };

  const body = h('div.stage.nhie-stage');
  const finishBtn = ui.roundButton('check', finishEarly, { label: 'Finish game', color: 'white' });
  const bar = ctx.topbar('Never Have I Ever', { sub: '', right: finishBtn });
  root.append(bar, body);
  const setSub = (text) => { const t = bar.querySelector('small'); if (t && t.textContent !== text) t.textContent = text; };

  // ---------- state ----------
  function markUsed(card) {
    if (!card) return;
    const used = store.get('used', []);
    if (!used.includes(card.id)) store.set('used', [...used, card.id].slice(-400));
  }
  function startGame() {
    const used = store.get('used', []);
    const custom = (ctx.customCards || []).filter((c) => c.kind === 'prompt' && c.text).map((c) => c.text);
    const deck = buildDeck(PROMPTS, { heat, used, custom });
    state = engine.init(ctx.players, { ...ctx.options, heat, fingers, deck });
    doneHandled = false;
    render();
  }
  function act(type, payload) {
    const next = engine.reduce(state, { type, payload });
    if (next !== state) { state = next; render(); }
  }

  // ---------- bits ----------
  function fingerRow(left, total, going = false) { // going: preview of the finger that will fold
    return h('span.nhie-fingers', { role: 'img', 'aria-label': `${left} of ${total} fingers left` },
      Array.from({ length: total }, (_, i) => h('span.nhie-f', { class: i < left ? (going && i === left - 1 ? 'nhie-f--going' : 'nhie-f--up') : 'nhie-f--down' })));
  }
  const heatDots = (level) => h('div.nhie-heat', { role: 'img', 'aria-label': `Heat level ${level} of 4` },
    [1, 2, 3, 4].map((n) => h('span.nhie-dot', { class: n <= level ? 'nhie-dot--on' : '' })));

  async function finishEarly() {
    if (!state || state.phase === 'done') return;
    if (!state.log.length) { ctx.exit(); return; }
    if (await ui.confirm('Finish the game?', 'Most fingers left wins.', { yes: 'Finish' })) act('finish');
  }

  // ---------- play ----------
  function render() {
    if (!alive) return;
    sel = new Set();
    if (state.phase === 'done') return results();
    const card = state.deck[state.round];
    markUsed(card);
    const { lives } = replay(state.pl, state.fingers, state.log);
    const left = aliveIds(state);
    setSub(`Prompt ${state.round + 1} · ${left.length} still in`);

    const confirmBtn = ui.button('Nobody has', () => {
      const losers = [...sel];
      const before = left;
      const after = (() => { const f = engine.reduce(state, { type: 'confirm', payload: { losers } }); return f; })();
      const outNow = after.pl.filter((p) => before.includes(p.id) && !aliveIds(after).includes(p.id));
      if (losers.length) { sound.play('wrong', { volume: 0.6 }); haptic('fail'); } else { sound.play('pop', { volume: 0.5 }); haptic('tap'); }
      if (outNow.length) {
        later(() => { sound.play('boom', { volume: 0.6 }); haptic('boom'); }, 120);
        ui.toast(outNow.length > 1 ? `${outNow.map((p) => p.name).join(' and ')} are out!` : `${outNow[0].name} is out!`, { color: 'pink' });
      }
      state = after;
      render();
    }, { color: 'sun', size: 'xl', block: true, sfx: null });

    const chips = state.pl.map((p) => {
      const n = lives[p.id];
      const out = n <= 0;
      const fr = h('span.nhie-chip__f');
      const el = h('button.stk.press.nhie-chip', { type: 'button', disabled: out, 'aria-pressed': 'false', class: out ? 'c-white nhie-chip--out' : 'c-white', onclick: () => toggle(p.id) },
        ui.playerChip(p, 36),
        h('span.nhie-chip__mid',
          h('span.nhie-chip__name', p.name),
          out ? h('span.nhie-chip__out.label', 'Out') : fr));
      paintFingers(fr, n, false);
      return { p, el, fr, n };
    });

    function paintFingers(fr, n, going) { fr.replaceChildren(fingerRow(n, state.fingers, going)); }
    function toggle(id) {
      if (sel.has(id)) sel.delete(id); else sel.add(id);
      sound.play('tap', { volume: 0.5 }); haptic('select');
      chips.forEach(({ p, el, fr, n }) => {
        const on = sel.has(p.id);
        el.classList.toggle('nhie-chip--on', on);
        el.classList.toggle('c-pink', on);
        el.classList.toggle('c-white', !on);
        el.setAttribute('aria-pressed', on ? 'true' : 'false');
        if (n > 0) paintFingers(fr, n, on);
      });
      const k = sel.size;
      confirmBtn.querySelector('span').textContent = k === 0 ? 'Nobody has' : k === 1 ? '1 loses a finger' : `${k} lose a finger`;
    }

    const wrap = h('div.nhie-play',
      h('div.paper.nhie-card.nhie-card--in',
        h('div.label.nhie-card__lead', 'Never have I ever'),
        h('p.nhie-card__text', `${card.text}.`),
        heatDots(card.level)),
      h('div.label.nhie-help', 'Tap everyone who HAS done it'),
      h('div.nhie-chips', chips.map((c) => c.el)),
      h('div.nhie-actions',
        confirmBtn,
        h('div.nhie-row',
          ui.button('Undo last', () => { ui.toast('Last round undone', { color: 'sky' }); act('undo'); }, { color: 'paper', size: 'sm', disabled: !state.log.length, sfx: 'tap' }),
          ui.button('Skip prompt', () => { sound.play('flip', { volume: 0.5 }); act('skip'); }, { color: 'white', size: 'sm', disabled: state.round + 1 >= state.deck.length, sfx: null }))));
    body.replaceChildren(wrap);
    sound.play('flip', { volume: 0.6 });
  }

  // ---------- results ----------
  function results() {
    const rank = standings(state);
    const names = state.winners.map((id) => state.pl.find((p) => p.id === id)?.name).filter(Boolean);
    const title = state.winners.length > 1 ? `${names.join(' & ')} share the win` : `${names[0] || 'Nobody'} wins!`;
    const why = {
      last: 'Last one standing.',
      prompts: 'The prompts ran out. Most fingers wins.',
      early: 'Finished early. Most fingers wins.',
      wipeout: 'Everyone left folded on the same prompt.',
    }[state.reason] || '';
    setSub('Results');
    const { lives } = replay(state.pl, state.fingers, state.log);
    body.replaceChildren(h('div.nhie-res',
      h('div.nhie-res__scroll',
        ui.tape(title, { size: 'clamp(1.3rem, 6.4vw, 1.9rem)', rotate: -2 }),
        h('p.nhie-why', `${why} ${state.log.length} ${state.log.length === 1 ? 'prompt' : 'prompts'} played.`),
        h('div.nhie-rank', rank.map((p, i) => h('div.stk.nhie-rrow', { class: state.winners.includes(p.id) ? 'c-sun' : 'c-white', style: { '--r': '0deg' } },
          h('span.print.nhie-rrow__n', String(i + 1)),
          ui.playerChip(p, 34),
          h('span.nhie-rrow__mid',
            h('span.nhie-rrow__name', p.name),
            lives[p.id] > 0 ? fingerRow(lives[p.id], state.fingers) : h('span.label', 'Out')))))),
      h('div.nhie-actions',
        ui.button('Play again', startGame, { color: 'sun', size: 'xl', block: true, sfx: 'sticker' }),
        h('div.nhie-row',
          ui.button('Undo last round', () => act('undo'), { color: 'paper', size: 'sm', disabled: !state.log.length, sfx: 'tap' }),
          ui.button('Done', () => ctx.exit(), { color: 'white', size: 'sm' })))));
    if (!doneHandled) {
      doneHandled = true;
      later(() => ctx.celebrate({ count: 90 }), 250);
    }
  }

  startGame();

  return () => {
    alive = false;
    timeouts.forEach(clearTimeout); timeouts.clear();
  };
}
