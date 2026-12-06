import { h, icon } from '../core/dom.js';
import { GAMES, SHELVES, onShelf, playersLabel } from '../games/registry.js';
import { roundButton, choices } from '../core/ui.js';
import { go } from '../core/router.js';
import { load, save } from '../core/store.js';
import { roster, selectedIds } from '../core/players.js';
import { currentRoom } from '../core/net/room.js';
import { play } from '../core/sound.js';
import { haptic } from '../core/haptics.js';
import { bottomNav } from './shell.js';

// Deterministic "hand-stuck" tilt per game so the board never reshuffles between visits.
function tilt(id) {
  let x = 0;
  for (const ch of id) x = (x * 31 + ch.charCodeAt(0)) % 997;
  return ((x % 9) - 4) * 0.75; // -3deg .. 3deg
}

export function gameSticker(g, i = 0, onClick) {
  const shape = g.shape || 'rect';
  return h('button.stk.press.game-stk.stk--slap', {
    type: 'button',
    class: `c-${g.color} game-stk--${shape}`,
    style: { '--r': `${tilt(g.id)}deg`, animationDelay: `${Math.min(i, 12) * 35}ms` },
    onclick: () => { play('sticker', { volume: 0.6, vary: true }); haptic('select'); onClick ? onClick(g) : go(`/game/${g.id}`); },
  },
    h('span.game-stk__meta',
      h('span.pill', playersLabel(g)),
      g.modes.includes('online') ? h('span.pill.pill--online', { title: 'Can be played on own phones' }, icon('wifi')) : null,
    ),
    h('span.game-stk__name', g.name),
    h('span.game-stk__tag', g.tagline),
  );
}

export function homeScreen(root) {
  const shelf = load('shelf', 'all');
  const room = currentRoom();
  const tonight = (() => {
    const all = roster();
    const sel = selectedIds();
    return sel ? all.filter((p) => sel.includes(p.id)).length : all.length;
  })();

  const grid = h('div.game-grid');
  const fill = (s) => {
    grid.replaceChildren(...GAMES.filter((g) => onShelf(g, s)).map((g, i) => gameSticker(g, i)));
  };
  fill(shelf);

  const screen = h('section.screen',
    h('header.home-top',
      h('div.stk.home-logo', { style: { '--c': 'var(--pink)', '--r': '-5deg' }, role: 'img', 'aria-label': 'Adda' }, 'ADDA'),
      h('div.home-top__right',
        room
          ? h('button.stk.press.room-chip', { type: 'button', 'aria-label': `Room ${room.code}, ${room.players.length} in`, style: { '--r': '3deg' }, onclick: () => go('/rooms') },
              h('span.label', 'Room'), h('b.print', room.code), h('span', `${room.players.length} in`))
          : h('button.stk.press.room-chip.c-cobalt', { type: 'button', 'aria-label': 'Own phones: open or join a room', style: { '--r': '3deg' }, onclick: () => go('/rooms') },
              icon('wifi'), h('span', 'Own phones')),
        roundButton('gear', () => go('/settings'), { label: 'Settings' }),
      ),
    ),
    h('div.scroll.scroll--with-nav',
      h('div.home-hint',
        h('span.marker.on-kraft', { style: { fontSize: 'var(--t-lg)', transform: 'rotate(-2deg)', display: 'inline-block' } }, 'tonight’s lineup ↓'),
        h('button.tape.marker', { type: 'button', style: { '--r': '2deg', fontSize: 'var(--t-sm)' }, onclick: () => go('/players') },
          tonight ? `${tonight} playing` : 'add players'),
      ),
      h('div.shelf-row', choices(SHELVES.map((s) => ({ value: s.id, label: s.label })), shelf, (v) => { save('shelf', v); fill(v); })),
      grid,
      h('p.marker.on-kraft', { style: { textAlign: 'center', fontSize: 'var(--t-md)', opacity: '.8', marginTop: '8px' } }, 'no ads. ever.'),
    ),
    bottomNav('/'),
  );
  root.append(screen);

  // 3D peelable logo (lazy; plain sticker stays if WebGL is missing)
  let disposeLogo = null;
  let alive = true;
  requestAnimationFrame(() => setTimeout(() => {
    import('../core/logo3d.js').then((m) => m.mountLogo(screen.querySelector('.home-logo'))).then((d) => { if (alive) disposeLogo = d; else d?.(); }).catch(() => {});
  }, 550));
  return () => { alive = false; disposeLogo?.(); };
}
