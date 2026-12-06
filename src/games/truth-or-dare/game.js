// Truth or Dare: heat levels, no repeats tonight, scores, results.
import { shuffle, pick, clear } from '../../core/dom.js';
import { PROMPTS } from './data.js';
import './style.css';

const FALLBACK_COLORS = ['#ff4fa3', '#ffd23f', '#7fd1ff', '#b8f06a'];

export function mount(root, ctx) {
  const { h, ui, sound, haptic, options, store } = ctx;
  const heat = Number(options.heat) || 2;
  const rounds = Number(options.rounds ?? 5);
  const players = ctx.players.length
    ? ctx.players
    : [1, 2].map((n) => ({ id: `p${n}`, name: `Player ${n}`, color: FALLBACK_COLORS[n - 1] }));

  let used = new Set(store.get('used', []));
  let scores = {};
  let turn = 0;
  let current = null; // card in play
  let alive = true;
  const timers = [];
  const later = (fn, ms) => { const t = setTimeout(() => { if (alive) fn(); }, ms); timers.push(t); return t; };

  const custom = (ctx.customCards || [])
    .filter((c) => (c.kind === 'truth' || c.kind === 'dare') && c.text)
    .map((c) => ({ id: `c:${c.id}`, kind: c.kind, level: heat, text: c.text, group: false, phone: false, custom: true }));
  const all = [...PROMPTS, ...custom];

  const body = h('div.stage.td-stage');
  const topRight = ui.roundButton('check', finishEarly, { label: 'Finish game', color: 'white' });
  const bar = ctx.topbar('Truth or Dare', { sub: subLabel(), right: topRight });
  root.append(bar, body);

  const total = () => (rounds > 0 ? rounds * players.length : Infinity);
  function subLabel() {
    const r = Math.floor(turn / players.length) + 1;
    return rounds > 0 ? `Round ${Math.min(r, rounds)} of ${rounds}` : `Round ${r} (endless)`;
  }
  function setSub() {
    const sub = bar.querySelector('small');
    if (sub) sub.textContent = subLabel();
  }
  function resetScores() { scores = Object.fromEntries(players.map((p) => [p.id, 0])); }
  resetScores();

  // ---------- card drawing ----------
  function draw(kind) {
    const fits = all.filter((c) => c.kind === kind && c.level <= heat);
    let fresh = fits.filter((c) => !used.has(c.id));
    if (!fresh.length) {
      // this kind is exhausted at this heat: recycle just those cards
      for (const c of fits) used.delete(c.id);
      fresh = fits;
      ui.toast('Every card seen. Shuffled them back in.', { color: 'sky' });
    }
    // favour the chosen heat: own level weighs 4, custom 6, lower levels 1
    const bag = [];
    for (const c of fresh) {
      const w = c.custom ? 6 : c.level === heat ? 4 : 1;
      for (let i = 0; i < w; i++) bag.push(c);
    }
    const card = pick(bag);
    used.add(card.id);
    store.set('used', [...used]);
    return card;
  }
  const usedCount = () => all.filter((c) => used.has(c.id)).length;

  // ---------- views ----------
  function scoreboard(activeId) {
    return h('div.td-board', { 'aria-label': 'Scores' }, players.map((p) =>
      h('div.td-chip', { class: p.id === activeId ? 'td-chip--on' : '' },
        ui.playerChip(p, 30),
        h('span.td-chip__name', p.name),
        h('span.td-chip__pts.print', String(scores[p.id])))));
  }

  function turnView() {
    const p = players[turn % players.length];
    current = null;
    setSub();
    clear(body);
    const truth = h('button.stk.press.td-pick.c-sky', { type: 'button', style: { '--r': '-2deg' }, onclick: () => reveal('truth') },
      h('span.td-pick__word.print', 'Truth'), h('span.td-pick__hint', 'Say it honestly'));
    const dare = h('button.stk.press.td-pick.c-pink', { type: 'button', style: { '--r': '2deg' }, onclick: () => reveal('dare') },
      h('span.td-pick__word.print', 'Dare'), h('span.td-pick__hint', 'Do it, no excuses'));
    truth.classList.add('stk--slap'); dare.classList.add('stk--slap');
    body.append(
      scoreboard(p.id),
      h('div.td-mid',
        h('div.td-banner', ui.tape(`${p.name}'s turn`, { size: 'clamp(1.35rem, 7vw, 1.9rem)', rotate: -2 })),
        h('div.td-picks', truth, dare)),
      h('div.td-foot',
        ui.button('Random', () => reveal(Math.random() < 0.5 ? 'truth' : 'dare'), { color: 'white', size: 'sm', iconName: 'shuffle' }),
        ui.button(`Reset used cards (${usedCount()})`, resetUsed, { color: 'paper', size: 'sm', sfx: 'tap' })),
    );
    sound.play('marker', { volume: 0.5 });
  }

  async function resetUsed() {
    if (!usedCount()) { ui.toast('Nothing used yet'); return; }
    if (await ui.confirm('Reset used cards?', 'Every card can come up again tonight.', { yes: 'Reset' })) {
      used = new Set(); store.set('used', []);
      if (alive && !current) turnView();
    }
  }

  function heatDots(level) {
    return h('div.td-heat', { role: 'img', 'aria-label': `Heat level ${level} of 4` },
      [1, 2, 3, 4].map((n) => h('span.td-dot', { class: n <= level ? 'td-dot--on' : '' })));
  }

  function reveal(kind, fromSkip = false) {
    const p = players[turn % players.length];
    current = draw(kind);
    clear(body);
    const isTruth = current.kind === 'truth';
    const tags = [];
    if (current.group) tags.push('Whole group');
    if (current.phone) tags.push('Uses your phone');
    if (current.custom) tags.push('Your card');
    const card = h('div.paper.td-card', { class: fromSkip ? 'td-card--in' : 'td-card--in' },
      h(`div.stk.td-corner.c-${isTruth ? 'sky' : 'pink'}`, { style: { '--r': '5deg' } }, h('span.print', isTruth ? 'TRUTH' : 'DARE')),
      h('div.td-card__who.marker', p.name),
      h('p.td-text', current.text),
      h('div.td-card__meta', heatDots(current.level), tags.map((t) => h('span.pill', t))),
    );
    body.append(
      scoreboard(p.id),
      h('div.td-mid.td-mid--card', card),
      h('div.td-actions',
        ui.button('Did it +2', () => resolve(2), { color: 'sun', size: 'xl', block: true, sfx: 'pop' }),
        ui.button('Chicken −1', () => resolve(-1), { color: 'sky', block: true, sfx: 'tap' }),
        ui.button('Skip card', () => { if (current) { sound.play('flip', { volume: 0.5 }); reveal(current.kind, true); } }, { color: 'paper', size: 'sm', sfx: null })),
    );
    sound.play('flip', { volume: 0.8 });
    haptic('select');
  }

  function resolve(delta) {
    if (!current) return;
    const p = players[turn % players.length];
    scores[p.id] += delta;
    if (delta > 0) { sound.play('correct', { volume: 0.8 }); haptic('success'); }
    else { sound.play('wrong', { volume: 0.7 }); haptic('fail'); }
    turn++;
    if (turn >= total()) results();
    else turnView();
  }

  async function finishEarly() {
    if (turn === 0 && !Object.values(scores).some(Boolean)) { ctx.exit(); return; }
    if (await ui.confirm('Finish the game?', 'Go to the results now.', { yes: 'Finish' })) results();
  }

  function results() {
    current = null;
    clear(body);
    const ranked = players.slice().sort((a, b) => scores[b.id] - scores[a.id]);
    const top = scores[ranked[0].id];
    const winners = ranked.filter((p) => scores[p.id] === top);
    body.append(
      h('div.td-res',
        ui.tape(winners.length > 1 ? 'It is a tie!' : `${winners[0].name} wins!`, { size: 'clamp(1.4rem, 7vw, 2rem)', rotate: -2 }),
        h('div.td-rank', ranked.map((p, i) => h('div.stk.td-row', { class: scores[p.id] === top ? 'c-sun' : 'c-paper', style: { '--r': '0deg' } },
          h('span.print.td-row__n', String(i + 1)),
          ui.playerChip(p, 36),
          h('span.td-row__name', p.name),
          h('span.print.td-row__pts', String(scores[p.id])))))),
      h('div.td-actions',
        ui.button('Play again', () => { turn = 0; resetScores(); turnView(); }, { color: 'sun', size: 'xl', block: true }),
        ui.button('Done', () => ctx.exit(), { color: 'white', block: true })),
    );
    setSub();
    later(() => ctx.celebrate({ count: 90 }), 250);
  }

  turnView();

  return () => { alive = false; timers.forEach(clearTimeout); };
}
