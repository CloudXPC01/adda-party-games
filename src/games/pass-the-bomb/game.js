// Pass the Bomb: hidden random fuse, 3D bomb, tick that speeds up, boom.
import { shuffle, clear, pick } from '../../core/dom.js';
import { CATEGORIES, LETTERS } from './data.js';
import { createCssBomb } from './bomb-css.js';
import './style.css';

const FUSES = { short: [10, 25], normal: [20, 45], long: [35, 70] };

export function mount(root, ctx) {
  const { h, ui, sound, haptic, options } = ctx;
  const [fuseMin, fuseMax] = FUSES[options.fuse] || FUSES.normal;
  const useLetter = options.letter === 'on';
  const players = ctx.players || [];

  let alive = true;
  let phase = 'ready'; // ready | lit | boom | final
  let bomb = null;
  let raf = 0;
  let round = 1;
  let booms = 0;
  let queue = shuffle(CATEGORIES);
  let category = '';
  let letter = '';
  let lastLetter = '';
  let startAt = 0, fuseMs = 0, nextTick = 0;
  let losses = Object.fromEntries(players.map((p) => [p.id, 0]));
  let assigned = null; // player who took this round's loss
  const timers = [];
  const later = (fn, ms) => { const t = setTimeout(() => { if (alive) fn(); }, ms); timers.push(t); };

  const wrap = h('div.pb-bombwrap');
  const top = h('div.pb-top');
  const bottom = h('div.pb-bottom');
  const bar = ctx.topbar('Pass the Bomb', { sub: 'Round 1', right: ui.roundButton('check', finishAsk, { label: 'Finish game', color: 'white' }) });
  const stage = h('div.stage.pb-stage', top, wrap, bottom);
  root.append(bar, stage);

  function setSub() { const s = bar.querySelector('small'); if (s) s.textContent = `Round ${round}${booms ? ` · ${booms} boom${booms > 1 ? 's' : ''}` : ''}`; }

  // 3D bomb (lazy), with a CSS fallback
  (async () => {
    try {
      const mod = await import('./bomb3d.js');
      if (!alive) return;
      bomb = mod.createBomb(wrap);
    } catch (e) {
      console.warn('3D bomb unavailable, using CSS bomb', e);
      if (alive) bomb = createCssBomb(wrap);
    }
    if (alive && !raf) loop();
  })();

  function nextCategory() {
    if (!queue.length) queue = shuffle(CATEGORIES);
    category = queue.pop();
  }
  function nextLetter() {
    let l; do { l = pick(LETTERS); } while (l === lastLetter);
    lastLetter = letter = l;
  }

  function categoryCard() {
    return h('div.paper.pb-card.stk--slap',
      h('div.pb-card__text',
        h('div.label.pb-card__label', 'Category'),
        h('div.pb-cat.print', category)),
      useLetter ? h('div.stk.pb-letter.c-lilac', { style: { '--r': '4deg' }, 'aria-label': `Letter ${letter}` }, h('span.print', letter)) : null);
  }

  // ---------- ready ----------
  function readyView() {
    phase = 'ready';
    bomb?.reset();
    assigned = null;
    setSub();
    clear(top); clear(bottom);
    top.append(h('div.paper.pb-card',
      h('div.pb-card__text',
        h('div.label.pb-card__label', `Round ${round}`),
        h('div.pb-ready', 'Sit in a circle. When the fuse is lit, answer fast and pass the phone.'),
        useLetter ? h('div.pb-sub', 'Letter rule is on: start your answer with the letter shown.') : null)));
    bottom.append(ui.button('Light the fuse', light, { color: 'sun', size: 'xl', block: true, sfx: 'pop' }));
  }

  // ---------- lit ----------
  function light() {
    if (phase !== 'ready') return;
    phase = 'lit';
    nextCategory();
    if (useLetter) nextLetter();
    fuseMs = (fuseMin + Math.random() * (fuseMax - fuseMin)) * 1000;
    startAt = performance.now();
    nextTick = startAt + 500;
    clear(top); clear(bottom);
    top.append(categoryCard());
    bottom.append(ui.button('Said it · pass', passIt, { color: 'sun', size: 'xl', block: true, sfx: null }));
    sound.play('whoosh', { volume: 0.5 });
    haptic('select');
  }

  function passIt() {
    if (phase !== 'lit') return;
    bomb?.pass();
    sound.play('pop', { volume: 0.6, vary: true });
    haptic('tap');
    if (useLetter) {
      nextLetter();
      const el = top.querySelector('.pb-letter span');
      if (el) {
        el.textContent = letter;
        el.animate([{ transform: 'scale(1.7) rotate(-12deg)', opacity: 0 }, { transform: 'none', opacity: 1 }], { duration: 300, easing: 'cubic-bezier(.3,1.6,.5,1)' });
      }
    }
  }

  // ---------- boom ----------
  function boom() {
    phase = 'boom';
    booms++;
    bomb?.explode();
    sound.play('boom', { volume: 1 });
    haptic('boom');
    const flash = h('div.pb-flash');
    root.append(flash);
    flash.addEventListener('animationend', () => flash.remove());
    setSub();
    clear(top); clear(bottom);
    const chips = players.length ? h('div.pb-who', { role: 'group', 'aria-label': 'Who was holding it?' },
      h('div.label', 'Tap who was holding it'),
      h('div.pb-who__row', players.map((p) => h('button.pb-who__btn', { type: 'button', 'aria-pressed': 'false', onclick: (e) => assign(p, e.currentTarget) },
        ui.playerChip(p, 32), h('span.pb-who__name', p.name), h('span.pb-who__n.print', String(losses[p.id])))))) : null;
    top.append(h('div.stk.pb-boom.c-pink.stk--slap', { style: { '--r': '-1.5deg' } },
      h('div.pb-boom__big.print', 'BOOM!'),
      h('p.pb-boom__sub', 'Whoever is holding it loses the round.'),
      h('div.pb-boom__count', h('span.pill', `Round ${round}`), h('span.pill', `Booms: ${booms}`)),
      chips));
    bottom.append(
      ui.button('Next round', () => { round++; readyView(); }, { color: 'sun', size: 'xl', block: true }),
      ui.button('Finish', finishNow, { color: 'white', size: 'sm' }));
  }

  function assign(p, btn) {
    if (assigned === p.id) return;
    if (assigned) losses[assigned]--;
    assigned = p.id;
    losses[p.id]++;
    top.querySelectorAll('.pb-who__btn').forEach((b) => { b.setAttribute('aria-pressed', 'false'); });
    btn.setAttribute('aria-pressed', 'true');
    top.querySelectorAll('.pb-who__btn').forEach((b, i) => { b.querySelector('.pb-who__n').textContent = String(losses[players[i].id]); });
    sound.play('wrong', { volume: 0.6 });
    haptic('fail');
  }

  // ---------- results ----------
  async function finishAsk() {
    if (phase === 'ready' && round === 1 && !booms) { ctx.exit(); return; }
    if (await ui.confirm('Finish the game?', 'Go to the results.', { yes: 'Finish' })) finishNow();
  }
  function finishNow() {
    phase = 'final';
    clear(top); clear(bottom);
    const played = booms;
    const ranked = players.slice().sort((a, b) => losses[b.id] - losses[a.id]);
    const maxLoss = ranked.length ? losses[ranked[0].id] : 0;
    top.append(h('div.pb-final',
      ui.tape(`${played} round${played === 1 ? '' : 's'} blown up`, { size: 'clamp(1.3rem, 6.5vw, 1.9rem)', rotate: -2 }),
      players.length && maxLoss > 0
        ? h('div.pb-rank', h('div.label.on-kraft', 'Most booms in the hand'), ranked.map((p) => h('div.stk.pb-row', { class: losses[p.id] === maxLoss ? 'c-pink' : 'c-paper', style: { '--r': '0deg' } },
          ui.playerChip(p, 34), h('span.pb-row__name', p.name), h('span.print.pb-row__n', String(losses[p.id])))))
        : h('p.on-kraft.pb-sub', 'Nobody kept score. Everyone pretends they were never holding it.')));
    bottom.append(
      ui.button('Play again', () => { round = 1; booms = 0; losses = Object.fromEntries(players.map((p) => [p.id, 0])); readyView(); }, { color: 'sun', size: 'xl', block: true }),
      ui.button('Done', () => ctx.exit(), { color: 'white', block: true }));
    setSub();
    bomb?.reset();
  }

  // ---------- frame loop: tension, ticking, detonation ----------
  function loop() {
    raf = requestAnimationFrame(loop);
    if (!alive) return;
    if (phase === 'lit') {
      const now = performance.now();
      const elapsed = now - startAt;
      const t = Math.min(1, elapsed / fuseMs);
      const remain = fuseMs - elapsed;
      bomb?.setTension(t, remain);
      if (now >= nextTick) {
        const k = t ** 1.8;
        sound.play('tick', { volume: 0.35 + k * 0.6, rate: 0.9 + k * 0.55 });
        if (remain < 6000) haptic('tick');
        const gap = (820 - 700 * k) * (0.88 + Math.random() * 0.24);
        nextTick = now + Math.max(110, gap);
      }
      if (remain <= 0) boom();
    } else if (phase === 'ready') {
      bomb?.setTension(0, 1e9);
    }
  }

  readyView();
  if (!raf) raf = requestAnimationFrame(loop);

  return () => {
    alive = false;
    cancelAnimationFrame(raf);
    timers.forEach(clearTimeout);
    bomb?.dispose();
    bomb = null;
  };
}
