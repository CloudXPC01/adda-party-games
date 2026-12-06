// Runs a game. Builds the ctx object every game receives (see docs/ADDING-A-GAME.md).
import { h } from '../core/dom.js';
import { getGame } from '../games/registry.js';
import * as ui from '../core/ui.js';
import { go, setLeaveGuard } from '../core/router.js';
import { load, gameStore } from '../core/store.js';
import { sound } from '../core/sound.js';
import { haptic } from '../core/haptics.js';
import { celebrate } from '../core/celebrate.js';
import { currentRoom } from '../core/net/room.js';
import { runHost } from '../core/net/host-loop.js';
import { defaultOptions } from './game.js';

export async function playScreen(root, { id }, query) {
  const game = getGame(id);
  if (!game) { go('/', { replace: true }); return; }
  const online = query.mode === 'online';
  const room = online ? currentRoom() : null;
  if (online && !room) { go('/rooms', { replace: true }); return; }

  const session = load('session', null);
  const players = online
    ? room.players.map(({ id: pid, name, color }) => ({ id: pid, name, color }))
    : (session?.gameId === id ? session.players : []);
  // A direct link or old history entry can land here without a picked group: send it to the intro to pick one.
  const needsNames = game.needsNames ?? game.players.min > 1;
  if (!online && needsNames && players.length < game.players.min) { go(`/game/${id}`, { replace: true }); return; }
  const options = online ?{ ...defaultOptions(game), ...(room.meta.options || {}) } : { ...defaultOptions(game), ...(session?.gameId === id ? session.options : {}) };

  const host = h('section.screen.play-screen', { 'data-game': id });
  root.append(host);
  const loading = h('div.stage', { style: { alignItems: 'center', justifyContent: 'center' } }, h('div.marker.on-kraft', { style: { fontSize: 'var(--t-xl)' } }, 'shuffling…'));
  host.append(loading);

  let mod;
  try { mod = await game.load(); } catch (e) {
    console.error(e);
    loading.replaceChildren(h('p.on-kraft', 'This game could not load. Check your connection once so it can be saved for offline.'), ui.button('Back', () => go('/'), { color: 'white' }));
    return;
  }
  loading.remove();

  let exiting = false;
  const exit = async () => {
    exiting = true;
    setLeaveGuard(null);
    // lobby first so guests leave before the state they render disappears
    if (online && room.isHost) { await room.setMeta({ status: 'lobby', game: null }); await room.clearGame(); }
    go(online ? '/rooms' : `/game/${id}`);
  };

  const ctx = {
    game,
    players,
    options,
    mode: online ? 'online' : 'local',
    room,
    me: online ? room.me : null,
    isHost: online ? room.isHost : true,
    runHost: (engine, extra = {}) => runHost(room, engine, { players, options, ...extra }),
    ui,
    h,
    sound,
    haptic,
    celebrate,
    store: gameStore(id),
    customCards: load(`custom:${id}`, []),
    /** Leave the game (no confirm). Online host: returns the room to the lobby. */
    exit,
    /** Standard top bar for games: close button with confirm + title. */
    topbar: (title = game.name, { sub = '', right = null } = {}) => ui.topbar({
      title, sub, right, backIcon: 'close',
      onBack: async () => { if (await ui.confirm('Leave this game?', online && room.isHost ? 'Everyone goes back to the room.' : 'Scores from this round are lost.', { yes: 'Leave', danger: true })) exit(); },
    }),
  };

  if (game.sfx) sound.preload(game.sfx);

  // Android back / browser back asks before quitting a running game
  setLeaveGuard(async () => {
    if (exiting) return true;
    const ok = await ui.confirm('Leave this game?', null, { yes: 'Leave', danger: true });
    if (ok && online && room.isHost) { await room.setMeta({ status: 'lobby', game: null }); await room.clearGame(); }
    return ok;
  });

  let cleanup = null;
  try {
    cleanup = await mod.mount(host, ctx);
  } catch (e) {
    console.error(e);
    host.replaceChildren(h('div.stage', h('p.on-kraft', 'Something went wrong starting this game.'), ui.button('Back', () => exit(), { color: 'white' })));
  }

  return () => {
    setLeaveGuard(null);
    try { typeof cleanup === 'function' && cleanup(); } catch (e) { console.warn(e); }
  };
}
