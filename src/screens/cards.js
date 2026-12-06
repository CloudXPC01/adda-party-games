// My cards: your own prompts for any game that supports custom cards (manifest.customCards).
import { h, uid, icon } from '../core/dom.js';
import { topbar, button, choices, confirm, toast, tape } from '../core/ui.js';
import { GAMES } from '../games/registry.js';
import { load, save } from '../core/store.js';
import { go } from '../core/router.js';
import { play } from '../core/sound.js';
import { bottomNav } from './shell.js';

export function cardsScreen(root) {
  const games = GAMES.filter((g) => g.customCards);
  let gameId = load('cards:game', games[0]?.id);
  if (!games.some((g) => g.id === gameId)) gameId = games[0]?.id;
  let kind = null;
  const body = h('div.scroll.scroll--with-nav');

  const render = () => {
    if (!games.length) { body.replaceChildren(h('div.paper.empty', h('p', 'No games take custom cards yet.'))); return; }
    const g = games.find((x) => x.id === gameId);
    const kinds = g.customCards.kinds;
    if (!kinds.some((k) => k.id === kind)) kind = kinds[0].id;
    const all = load(`custom:${g.id}`, []);
    const mine = all.filter((c) => c.kind === kind);
    const ta = h('textarea.input', { id: 'card-text', placeholder: g.customCards.placeholder?.[kind] || 'Write a card…', maxlength: 220, rows: 3 });
    const add = () => {
      const text = ta.value.trim();
      if (text.length < 2) { ta.focus(); return; }
      save(`custom:${g.id}`, [...all, { id: uid(8), kind, text }]);
      play('sticker', { volume: 0.6, vary: true });
      toast('Card added');
      render();
    };
    body.replaceChildren(
      h('div', { style: { display: 'flex', flexDirection: 'column', gap: '8px' } },
        h('span.label.on-kraft', 'Game'),
        choices(games.map((x) => ({ value: x.id, label: x.name })), gameId, (v) => { gameId = v; save('cards:game', v); kind = null; render(); })),
      kinds.length > 1 ? h('div', { style: { display: 'flex', flexDirection: 'column', gap: '8px' } },
        h('span.label.on-kraft', 'Type'),
        choices(kinds.map((k) => ({ value: k.id, label: k.label })), kind, (v) => { kind = v; render(); })) : null,
      h('div.paper', { style: { display: 'flex', flexDirection: 'column', gap: '12px' } },
        h('label.field', h('span', `New ${kinds.find((k) => k.id === kind).label.toLowerCase()} card`), ta),
        button('Add card', add, { color: 'sun', block: true, iconName: 'plus' })),
      h('div.section-title', tape(`your ${kinds.find((k) => k.id === kind).label.toLowerCase()} cards · ${mine.length}`, { size: 'var(--t-md)' })),
      mine.length
        ? h('div.card-list', mine.slice().reverse().map((c, i) => h('div.stk.card-item', { style: { '--c': 'var(--paper)', '--r': `${(i % 3 - 1) * 0.5}deg` } },
            h('p', c.text),
            h('button.round', { type: 'button', 'aria-label': 'Delete card', style: { width: '44px', height: '44px' }, onclick: async () => {
              if (!(await confirm('Delete this card?', c.text, { yes: 'Delete', danger: true }))) return;
              save(`custom:${g.id}`, load(`custom:${g.id}`, []).filter((x) => x.id !== c.id)); render();
            } }, icon('trash')))))
        : h('p.on-kraft', { style: { fontWeight: 700 } }, `Cards you add here get shuffled into ${g.name} on this phone.`),
    );
  };

  root.append(h('section.screen', topbar({ title: 'My cards', sub: 'your own prompts', onBack: () => go('/') }), body, bottomNav('/cards')));
  render();
}
