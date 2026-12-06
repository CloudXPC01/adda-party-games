// Game intro: what it is, how to play, who's playing, options, then Start.
import { h, icon } from '../core/dom.js';
import { getGame, playersLabel } from '../games/registry.js';
import { topbar, button, choices, rulesCard, playerChip, toast, roundButton } from '../core/ui.js';
import { go } from '../core/router.js';
import { load, save } from '../core/store.js';
import { roster, addPlayer, selectedIds, setSelectedIds } from '../core/players.js';
import { currentRoom } from '../core/net/room.js';
import { play } from '../core/sound.js';
import { haptic } from '../core/haptics.js';

export function defaultOptions(game) {
  const o = {};
  for (const opt of game.options || []) o[opt.id] = opt.default;
  return o;
}

export function gameScreen(root, { id }, query) {
  const game = getGame(id);
  if (!game) { go('/', { replace: true }); return; }
  const room = currentRoom();
  const canLocal = game.modes.includes('local');
  const canOnline = game.modes.includes('online');
  let mode = query.mode === 'online' && canOnline ? 'online' : load(`mode:${id}`, canLocal ? 'local' : 'online');
  if (!game.modes.includes(mode)) mode = game.modes[0];
  const options = { ...defaultOptions(game), ...load(`opts:${id}`, {}) };
  const needsNames = game.needsNames ?? game.players.min > 1;

  const body = h('div.scroll');
  const startBar = h('div.start-bar');

  const hero = h('div.stk.intro-hero.stk--slap', { class: `c-${game.color}`, style: { '--r': '-1.5deg' } },
    h('div', { style: { display: 'flex', gap: '6px', flexWrap: 'wrap' } },
      h('span.pill', playersLabel(game)),
      canOnline ? h('span.pill', { style: { background: 'var(--cobalt)' } }, canLocal ? 'one phone or own phones' : 'own phones') : h('span.pill', 'one phone')),
    h('h2.intro-hero__name', game.name),
    h('p.intro-hero__tag', game.tagline),
  );

  const render = () => {
    const parts = [hero];

    if (canLocal && canOnline) {
      parts.push(h('div', { style: { display: 'flex', flexDirection: 'column', gap: '8px' } },
        h('span.label.on-kraft', 'How are you playing?'),
        choices([{ value: 'local', label: 'Pass one phone' }, { value: 'online', label: 'Everyone on own phone' }], mode, (v) => { mode = v; save(`mode:${id}`, v); render(); })));
    }

    if (mode === 'local' && needsNames) parts.push(pickerSection());
    if (mode === 'online') parts.push(onlineSection());

    for (const opt of game.options || []) {
      if (opt.when && !opt.when({ mode, options })) continue;
      parts.push(h('div', { style: { display: 'flex', flexDirection: 'column', gap: '8px' } },
        h('span.label.on-kraft', opt.label),
        choices(opt.choices, options[opt.id], (v) => { options[opt.id] = v; save(`opts:${id}`, options); if (game.options.some((o) => o.when)) render(); }, { multi: !!opt.multi }),
        opt.hint ? h('span', { style: { fontSize: 'var(--t-xs)', fontWeight: 700, color: 'var(--kraft-ink)' } }, opt.hint) : null));
    }

    parts.push(h('div', { style: { display: 'flex', flexDirection: 'column', gap: '10px' } },
      h('span.tape.marker', { style: { '--r': '-2deg', alignSelf: 'flex-start', fontSize: 'var(--t-md)' } }, 'how to play'),
      rulesCard(game.rules || [])));

    body.replaceChildren(...parts);
    renderStart();
  };

  // ---- who's playing (one phone) ----
  function playingNow() {
    const all = roster();
    const sel = selectedIds();
    return sel ? all.filter((p) => sel.includes(p.id)) : all;
  }
  function pickerSection() {
    const all = roster();
    let sel = selectedIds() || all.map((p) => p.id);
    const wrap = h('div', { style: { display: 'flex', flexDirection: 'column', gap: '10px' } });
    const input = h('input.input', { id: `add-player-${id}`, placeholder: 'Add a name', maxlength: 16, enterkeyhint: 'done', autocomplete: 'off' });
    const add = () => {
      const p = addPlayer(input.value);
      if (!p) return;
      setSelectedIds([...(selectedIds() || roster().map((x) => x.id)), p.id].filter((v, i, a) => a.indexOf(v) === i));
      play('sticker', { volume: 0.6 }); haptic('select');
      render();
      requestAnimationFrame(() => document.getElementById(`add-player-${id}`)?.focus());
    };
    input.addEventListener('keydown', (e) => { if (e.key === 'Enter') { e.preventDefault(); add(); } });
    const count = playingNow().length;
    wrap.append(
      h('div.section-title', h('span.label.on-kraft', `Who's playing? (${count})`), h('span.label.on-kraft', `needs ${playersLabel(game)}`)),
      all.length ? h('div.picker', all.map((p) => {
        const on = sel.includes(p.id);
        return h('button.stk.press.picker-btn', {
          type: 'button', 'aria-pressed': on ? 'true' : 'false',
          onclick: () => { sel = on ? sel.filter((x) => x !== p.id) : [...sel, p.id]; setSelectedIds(sel); play('tap', { volume: 0.5 }); haptic('select'); render(); },
        }, playerChip(p, 38), h('span', p.name));
      })) : h('p.on-kraft', { style: { fontWeight: 700 } }, 'No players yet. Add everyone’s name once and the app remembers them.'),
      h('div.inline-add', input, button('Add', add, { color: 'white', size: 'sm', iconName: 'plus' })),
    );
    return wrap;
  }

  // ---- own phones ----
  function onlineSection() {
    const r = currentRoom();
    if (!r) {
      return h('div.paper', { style: { display: 'flex', flexDirection: 'column', gap: '12px' } },
        h('div.notice', icon('wifi'), h('p', 'Everyone joins a room on their own phone with a 4-letter code. Open one, then come back here to start.')),
        button('Open or join a room', () => go('/rooms'), { color: 'cobalt', block: true }));
    }
    return h('div.paper', { style: { display: 'flex', flexDirection: 'column', gap: '10px' } },
      h('div.section-title', h('span.label', `Room ${r.code}`), h('span.label', `${r.players.length} in`)),
      h('div.picker', r.players.map((p) => h('span.stk.picker-btn', { 'aria-pressed': 'true' }, playerChip(p, 34), h('span', p.name)))),
      r.isHost ? null : h('p', { style: { fontWeight: 700 } }, 'Only the host can start a game. Ask them to pick this one.'),
    );
  }

  function validation() {
    if (mode === 'online') {
      const r = currentRoom();
      if (!r) return 'Open a room first';
      if (!r.isHost) return 'Waiting for the host';
      const n = r.players.length;
      if (n < game.players.min) return `Needs at least ${game.players.min} in the room`;
      if (n > game.players.max) return `Max ${game.players.max} players`;
      return null;
    }
    if (!needsNames) return null;
    const n = playingNow().length;
    if (n < game.players.min) return `Add ${game.players.min - n} more player${game.players.min - n > 1 ? 's' : ''}`;
    if (n > game.players.max) return `Too many: max ${game.players.max}. Untick ${n - game.players.max}.`;
    return null;
  }

  function renderStart() {
    const problem = validation();
    startBar.replaceChildren(
      problem ? h('div.warn-note', problem) : null,
      button(mode === 'online' ? 'Start for everyone' : 'Start', () => start(), { color: 'sun', size: 'xl', block: true, iconName: 'play', disabled: !!problem, sfx: 'sticker' }),
    );
  }

  async function start() {
    if (validation()) return;
    save(`opts:${id}`, options);
    if (mode === 'online') {
      const r = currentRoom();
      await r.clearGame();
      await r.setMeta({ status: 'playing', game: id, options, round: (r.meta.round || 0) + 1 });
      // the room watcher moves everyone (including us) to the play screen
      return;
    }
    save('session', { gameId: id, players: needsNames ? playingNow() : [], options, mode: 'local' });
    go(`/play/${id}`);
  }

  root.append(h('section.screen',
    topbar({ title: game.name, onBack: () => go(room && mode === 'online' ? '/rooms' : '/') }),
    body,
    startBar,
  ));
  render();

  // keep online section live as people join
  if (room) {
    const off = room.onPlayers(() => { if (mode === 'online') render(); });
    return () => off?.();
  }
}
