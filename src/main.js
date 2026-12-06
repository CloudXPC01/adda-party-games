// Latin subsets only: keeps the offline download small (Dela Gothic ships 100+ Japanese files otherwise)
import '@fontsource/dela-gothic-one/latin-400.css';
import '@fontsource/dela-gothic-one/latin-ext-400.css';
import '@fontsource-variable/bricolage-grotesque/index.css';
import '@fontsource/permanent-marker/latin-400.css';
import './styles/tokens.css';
import './styles/base.css';
import './styles/components.css';
import './styles/screens.css';

import { route, start } from './core/router.js';
import { unlock, preload } from './core/sound.js';
import { homeScreen } from './screens/home.js';
import { gameScreen } from './screens/game.js';
import { playScreen } from './screens/play.js';
import { playersScreen } from './screens/players.js';
import { roomsScreen, rejoinLastRoom } from './screens/rooms.js';
import { cardsScreen } from './screens/cards.js';
import { settingsScreen } from './screens/settings.js';

route('/', homeScreen);
route('/game/:id', gameScreen);
route('/play/:id', playScreen);
route('/players', playersScreen);
route('/rooms', roomsScreen);
route('/join/:code', roomsScreen);
route('/cards', cardsScreen);
route('/settings', settingsScreen);

// Audio must be unlocked inside a user gesture (iOS)
const unlockOnce = () => { unlock(); window.removeEventListener('pointerdown', unlockOnce, true); };
window.addEventListener('pointerdown', unlockOnce, true);
preload(['tap', 'sticker', 'peel', 'pop', 'whoosh', 'join', 'win', 'tick', 'correct', 'wrong']);

// Long-press / right-click menus break games on Android
window.addEventListener('contextmenu', (e) => { if (!e.target.closest('input, textarea')) e.preventDefault(); });

// Room rejoin after a reload, then route
(async () => {
  if (!location.hash.startsWith('#/join/')) await rejoinLastRoom().catch(() => null);
  start(document.getElementById('app'));
})();

// Offline + updates
if ('serviceWorker' in navigator && import.meta.env.PROD) {
  import('virtual:pwa-register').then(({ registerSW }) => registerSW({ immediate: true })).catch(() => {});
}
