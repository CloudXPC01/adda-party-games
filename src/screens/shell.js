// Bottom navigation strip shared by the four main tabs.
import { h, icon } from '../core/dom.js';
import { play } from '../core/sound.js';

const TABS = [
  { path: '/', label: 'Games', icon: 'games' },
  { path: '/rooms', label: 'Rooms', icon: 'rooms' },
  { path: '/players', label: 'Players', icon: 'players' },
  { path: '/cards', label: 'My cards', icon: 'cards' },
];

export function bottomNav(active) {
  return h('nav.bottomnav', { 'aria-label': 'Main' },
    TABS.map((t) => h('a', {
      href: '#' + t.path,
      'aria-current': t.path === active ? 'page' : null,
      onclick: () => play('tap', { volume: 0.5 }),
    }, icon(t.icon), t.label)));
}
