import { h, icon } from '../core/dom.js';
import { topbar, button, playerChip, toast, confirm, tape } from '../core/ui.js';
import { go, current, setLeaveGuard } from '../core/router.js';
import { me } from '../core/players.js';
import { createRoom, joinRoom, openRoom, currentRoom, lastRoomCode, onlineConfigured, normalizeCode } from '../core/net/room.js';
import { GAMES } from '../games/registry.js';
import { gameSticker } from './home.js';
import { profileSheet } from './players.js';
import { play } from '../core/sound.js';
import { haptic } from '../core/haptics.js';
import { bottomNav } from './shell.js';

// ---- App-wide watcher: pulls everyone into the game the host starts ----
let watching = null;
let lastPlayerCount = 0;
export function watchRoom(room) {
  if (watching === room) return;
  watching = room;
  lastPlayerCount = room.players.length;
  room.onMeta((m) => {
    if (!m || !m.host) return;
    const here = current().path;
    // The host drives these moves, so they skip the "Leave this game?" guard (it is for the player's own back button).
    if (m.status === 'playing' && m.game) {
      if (here !== `/play/${m.game}`) { setLeaveGuard(null); go(`/play/${m.game}?mode=online&r=${m.round}`); }
    } else if (here.startsWith('/play/') && current().query.mode === 'online') {
      setLeaveGuard(null);
      if (m.host !== room.me) toast('The host ended the game', { color: 'sky' });
      go('/rooms');
    }
  });
  room.onPlayers((list) => {
    if (list.length > lastPlayerCount) { play('join', { volume: 0.6 }); haptic('select'); }
    lastPlayerCount = list.length;
  });
}

export async function rejoinLastRoom() {
  const code = lastRoomCode();
  const profile = me();
  if (!code || !profile) return null;
  try {
    const room = await joinRoom(code, profile);
    watchRoom(room);
    return room;
  } catch { return null; }
}

function joinLink(code) {
  return `${location.origin}${location.pathname}#/join/${code}`;
}

export function roomsScreen(root, params = {}) {
  const body = h('div.scroll.scroll--with-nav');
  let offs = [];
  const cleanup = () => { offs.forEach((f) => f?.()); offs = []; };

  async function ensureProfile() {
    if (me()) return me();
    return new Promise((resolve) => profileSheet((p) => resolve(p)));
  }

  function testModeNotice() {
    if (onlineConfigured()) return null;
    return h('div.stk.notice', { style: { '--c': 'var(--tape)', padding: '12px 14px', borderRadius: '14px', '--r': '-0.5deg' } },
      icon('info'),
      h('p', h('b', 'Test mode. '), 'Rooms only connect tabs on this device until online play is switched on (see SETUP-ONLINE.md in the project).'));
  }

  function renderOutside(prefill = '') {
    const boxes = [0, 1, 2, 3].map((i) => h('input.code-box', {
      id: `code-${i}`, maxlength: 1, inputmode: 'text', autocapitalize: 'characters', autocomplete: 'off', spellcheck: 'false', 'aria-label': `Letter ${i + 1}`,
      value: prefill[i] || '',
    }));
    boxes.forEach((b, i) => {
      b.addEventListener('input', () => {
        const v = normalizeCode(b.value);
        if (v.length > 1) { // pasted
          v.split('').slice(0, 4 - i).forEach((ch, k) => { boxes[i + k].value = ch; });
          boxes[Math.min(3, i + v.length - 1)].focus();
        } else {
          b.value = v;
          if (v && i < 3) boxes[i + 1].focus();
        }
        if (boxes.every((x) => x.value)) doJoin();
      });
      b.addEventListener('keydown', (e) => { if (e.key === 'Backspace' && !b.value && i > 0) boxes[i - 1].focus(); });
    });
    const code = () => boxes.map((b) => b.value).join('');
    let busy = false;
    async function doJoin() {
      if (busy) return;
      if (code().length !== 4) { toast('Type all 4 letters'); return; }
      busy = true;
      try {
        const p = await ensureProfile();
        if (!p) { busy = false; return; }
        const room = await joinRoom(code(), p);
        watchRoom(room);
        play('join'); haptic('success');
        go('/rooms', { replace: true });
      } catch (e) { toast(e.message || 'Could not join', { color: 'pink', ms: 3200 }); play('wrong'); haptic('fail'); }
      busy = false;
    }
    async function doCreate() {
      if (busy) return; busy = true;
      try {
        const p = await ensureProfile();
        if (!p) { busy = false; return; }
        const room = await createRoom(p);
        watchRoom(room);
        play('sticker');
        render();
      } catch (e) { toast(e.message || 'Could not open a room. Check your internet.', { color: 'pink', ms: 3200 }); }
      busy = false;
    }

    body.replaceChildren(
      testModeNotice(),
      h('div.stk', { style: { '--c': 'var(--cobalt)', color: 'var(--white)', padding: '20px 16px', display: 'flex', flexDirection: 'column', gap: '12px', '--r': '-1deg' } },
        h('h2.print', { style: { fontSize: 'var(--t-xl)' } }, 'Host a room'),
        h('p', { style: { fontWeight: 600 } }, 'Your phone runs the game. Friends join with a code or by scanning a QR.'),
        button('Open a room', doCreate, { color: 'sun', block: true })),
      h('div.paper', { style: { display: 'flex', flexDirection: 'column', gap: '14px' } },
        h('h2.print', { style: { fontSize: 'var(--t-xl)' } }, 'Join a room'),
        h('p', 'Type the 4 letters on your host’s screen.'),
        h('div.code-boxes', boxes),
        button('Join', doJoin, { color: 'cobalt', block: true })),
      me() ? h('button.label.on-kraft', { type: 'button', style: { minHeight: '44px', alignSelf: 'center' }, onclick: () => profileSheet(() => render()) }, `Joining as ${me().name} · change`) : null,
    );
  }

  function renderLobby(room) {
    const qrBox = h('div.qr-wrap', { 'aria-label': 'QR code to join' });
    import('qrcode').then(({ default: QR }) => QR.toCanvas(joinLink(room.code), { margin: 1, width: 220, color: { dark: '#141414', light: '#ffffff' } }).then((c) => qrBox.replaceChildren(c))).catch(() => qrBox.remove());

    const playersBox = h('div.lobby-list');
    const countLabel = h('span.label.on-kraft', `In the room (${room.players.length})`);
    const drawPlayers = (list) => (countLabel.textContent = `In the room (${list.length})`, playersBox.replaceChildren(...list.map((p, i) => h('div.stk.lobby-player', { style: { '--c': 'var(--white)', '--r': `${(i % 3 - 1) * 0.5}deg` } },
      playerChip(p, 42),
      h('span.lobby-player__name', p.name + (p.id === room.me ? ' (you)' : '')),
      h('span', { style: { display: 'flex', gap: '8px', alignItems: 'center' } },
        room.meta.host === p.id ? h('span.pill', { title: 'Host' }, icon('crown'), 'host') : null,
        h('span.online-dot', { class: p.online === false ? 'online-dot--off' : '', title: p.online === false ? 'Offline' : 'Online' }),
        room.isHost && p.id !== room.me ? h('button.round', { type: 'button', style: { width: '40px', height: '40px', border: '0' }, 'aria-label': `Remove ${p.name}`, onclick: async () => { if (await confirm(`Remove ${p.name} from the room?`, null, { yes: 'Remove', danger: true })) room.kick(p.id); } }, icon('close')) : null)))));
    drawPlayers(room.players);
    offs.push(room.onPlayers((list) => {
      if (!list.some((p) => p.id === room.me)) { toast('You were removed from the room'); room.detach(); render(); return; }
      drawPlayers(list); drawPicker();
    }));

    const share = async () => {
      const url = joinLink(room.code);
      try {
        if (navigator.share) await navigator.share({ title: 'Join my Adda room', text: `Room code ${room.code}`, url });
        else { await navigator.clipboard.writeText(url); toast('Link copied'); }
      } catch { /* cancelled */ }
    };

    const picker = h('div', { style: { display: 'flex', flexDirection: 'column', gap: '10px' } });
    const drawPicker = () => {
      if (room.isHost) {
        picker.replaceChildren(
          tape('pick a game for everyone', { size: 'var(--t-md)' }),
          h('div.game-grid', GAMES.filter((g) => g.modes.includes('online')).map((g, i) => gameSticker(g, i, () => go(`/game/${g.id}?mode=online`)))));
      } else if (!room.hostOnline) {
        picker.replaceChildren(h('div.paper', { style: { display: 'flex', flexDirection: 'column', gap: '12px', textAlign: 'center' } },
          h('p.marker', { style: { fontSize: 'var(--t-lg)' } }, 'The host’s phone went offline.'),
          button('Take over as host', async () => { try { await room.claimHost(); toast('You’re the host now'); } catch { toast('Could not take over. Try again.', { color: 'pink' }); } }, { color: 'sun', block: true })));
      } else {
        picker.replaceChildren(h('div.paper', { style: { textAlign: 'center' } }, h('p.marker', { style: { fontSize: 'var(--t-lg)' } }, 'Waiting for the host to pick a game…')));
      }
    };
    drawPicker();
    offs.push(room.onMeta(() => { drawPicker(); drawPlayers(room.players); }));

    body.replaceChildren(
      testModeNotice(),
      h('div.stk', { style: { '--c': 'var(--cobalt)', color: 'var(--white)', padding: '18px 16px 20px', display: 'flex', flexDirection: 'column', gap: '12px', '--r': '-1deg' } },
        h('span.label', { style: { textAlign: 'center' } }, 'Room code'),
        h('div.big-code', room.code),
        qrBox,
        h('div.btn-row', button('Share link', share, { color: 'white', size: 'sm', iconName: 'share' }),
          button('Copy code', async () => { try { await navigator.clipboard.writeText(room.code); toast('Code copied'); } catch { toast(room.code); } }, { color: 'white', size: 'sm', iconName: 'copy' }))),
      h('div', { style: { display: 'flex', flexDirection: 'column', gap: '10px' } },
        h('div.section-title', countLabel),
        playersBox),
      picker,
      button('Leave room', async () => {
        if (!(await confirm('Leave this room?', room.isHost ? 'The next person becomes host.' : null, { yes: 'Leave', danger: true }))) return;
        cleanup(); await room.leave(); render();
      }, { color: 'paper', block: true }),
    );
  }

  async function render() {
    cleanup();
    const room = currentRoom();
    if (room) { renderLobby(room); return; }
    renderOutside(params.code ? normalizeCode(params.code) : '');
    if (params.code && normalizeCode(params.code).length === 4) {
      // arrived from a shared link / QR: join straight away
      const p = await ensureProfile();
      if (!p) return;
      try { const r = await joinRoom(params.code, p); watchRoom(r); go('/rooms', { replace: true }); } catch (e) { toast(e.message, { color: 'pink', ms: 3200 }); }
    }
  }

  root.append(h('section.screen', topbar({ title: 'Rooms', sub: 'everyone on their own phone', onBack: () => go('/') }), body, bottomNav('/rooms')));
  (async () => {
    if (!currentRoom() && lastRoomCode() && !params.code) await rejoinLastRoom();
    render();
  })();
  return cleanup;
}
