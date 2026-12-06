import { h } from '../core/dom.js';
import { topbar, button, playerChip, sheet, confirm, tape } from '../core/ui.js';
import { roster, addPlayer, removePlayer, renamePlayer, recolorPlayer, PLAYER_COLORS, selectedIds, setSelectedIds, me, setMe, nextColor } from '../core/players.js';
import { play } from '../core/sound.js';
import { haptic } from '../core/haptics.js';
import { bottomNav } from './shell.js';
import { go } from '../core/router.js';

export function colorPicker(current, onPick) {
  const wrap = h('div.palette', { role: 'radiogroup', 'aria-label': 'Sticker colour' });
  const draw = (cur) => wrap.replaceChildren(...PLAYER_COLORS.map((c) => h('button.swatch', {
    type: 'button', style: { '--c': c }, 'aria-label': `Colour ${c}`, 'aria-pressed': c === cur ? 'true' : 'false',
    onclick: () => { play('tap', { volume: 0.5 }); haptic('select'); onPick(c); draw(c); },
  })));
  draw(current);
  return wrap;
}

export function editPlayerSheet(p, onDone) {
  sheet('Edit player', (close) => {
    const input = h('input.input', { id: 'edit-player-name', value: p.name, maxlength: 16, autocomplete: 'off' });
    let color = p.color;
    return h('div', { style: { display: 'flex', flexDirection: 'column', gap: '16px' } },
      h('label.field', h('span', 'Name'), input),
      h('div.field', h('span', 'Sticker colour'), colorPicker(color, (c) => { color = c; })),
      h('div.btn-row',
        button('Remove', async () => { if (await confirm(`Remove ${p.name}?`, null, { yes: 'Remove', danger: true })) { removePlayer(p.id); close(); onDone(); } }, { color: 'paper' }),
        button('Save', () => { renamePlayer(p.id, input.value); recolorPlayer(p.id, color); close(); onDone(); }, { color: 'sun' })),
    );
  });
}

export function profileSheet(onDone) {
  const cur = me() || { name: '', color: nextColor([]) };
  let saved = false;
  sheet('You on this phone', (close) => {
    const input = h('input.input', { id: 'me-name', value: cur.name, placeholder: 'Your name', maxlength: 16, autocomplete: 'off' });
    let color = cur.color;
    const save = () => {
      const name = input.value.trim();
      if (!name) { input.focus(); return; }
      saved = true;
      setMe({ name, color }); close(); onDone?.({ name, color });
    };
    input.addEventListener('keydown', (e) => { if (e.key === 'Enter') save(); });
    return h('div', { style: { display: 'flex', flexDirection: 'column', gap: '16px' } },
      h('p', 'This is how friends see you in rooms.'),
      h('label.field', h('span', 'Name'), input),
      h('div.field', h('span', 'Your sticker colour'), colorPicker(color, (c) => { color = c; })),
      button('Save', save, { color: 'sun', block: true }));
  }, { tapeText: 'hello, my name is', onClose: () => { if (!saved) onDone?.(null); } });
}

export function playersScreen(root) {
  const list = h('div', { style: { display: 'flex', flexDirection: 'column', gap: '10px' } });
  const meBox = h('div');
  const input = h('input.input', { id: 'roster-add', placeholder: 'Add a friend’s name', maxlength: 16, enterkeyhint: 'done', autocomplete: 'off' });

  const render = () => {
    const all = roster();
    let sel = selectedIds() || all.map((p) => p.id);
    const m = me();
    meBox.replaceChildren(h('button.stk.press.player-row', { type: 'button', style: { '--c': 'var(--paper)', width: '100%' }, onclick: () => profileSheet(render) },
      m ? playerChip(m, 46) : h('span.who', { style: { '--c': 'var(--paper-2)', '--size': '46px' } }, '?'),
      h('span', { style: { display: 'flex', flexDirection: 'column', alignItems: 'flex-start', minWidth: 0 } },
        h('span.label', 'You (rooms)'),
        h('span.player-row__name', { style: { minHeight: '0' } }, m ? m.name : 'Set your name')),
      h('span'), h('span.pill', 'Edit')));

    if (!all.length) {
      list.replaceChildren(h('div.paper.empty',
        h('p.print', { style: { fontSize: 'var(--t-lg)' } }, 'Nobody here yet'),
        h('p', 'Add everyone who plays on one phone with you. Names stay saved, so this is a one-time thing.')));
      return;
    }
    list.replaceChildren(
      h('div.section-title', h('span.label.on-kraft', `${sel.filter((id) => all.some((p) => p.id === id)).length} of ${all.length} playing tonight`),
        h('button.label.on-kraft', { type: 'button', style: { minHeight: '44px', textDecoration: 'underline' }, onclick: () => { const allOn = sel.length >= all.length; setSelectedIds(allOn ? [] : all.map((p) => p.id)); render(); } }, sel.length >= all.length ? 'Nobody' : 'Everyone')),
      ...all.map((p, i) => {
        const on = sel.includes(p.id);
        return h('div.stk.player-row', { style: { '--c': 'var(--white)', '--r': `${(i % 3 - 1) * 0.6}deg` } },
          playerChip(p, 46),
          h('button.player-row__name', { type: 'button', onclick: () => editPlayerSheet(p, render) }, p.name),
          h('button.round', { type: 'button', 'aria-label': `Edit ${p.name}`, onclick: () => editPlayerSheet(p, render), style: { width: '44px', height: '44px', fontSize: '14px', fontWeight: 800 } }, '•••'),
          h('button.toggle', {
            type: 'button', role: 'switch', 'aria-checked': on ? 'true' : 'false', 'aria-label': `${p.name} playing tonight`,
            onclick: () => { sel = on ? sel.filter((x) => x !== p.id) : [...sel, p.id]; setSelectedIds(sel); play('tap', { volume: 0.5 }); haptic('select'); render(); },
          }));
      }));
  };

  const add = () => {
    const p = addPlayer(input.value);
    if (!p) { input.focus(); return; }
    const sel = selectedIds();
    if (sel) setSelectedIds([...sel, p.id]);
    input.value = '';
    play('sticker', { volume: 0.6, vary: true }); haptic('select');
    render();
    input.focus();
  };
  input.addEventListener('keydown', (e) => { if (e.key === 'Enter') { e.preventDefault(); add(); } });

  root.append(h('section.screen',
    topbar({ title: 'Players', onBack: () => go('/') }),
    h('div.scroll.scroll--with-nav',
      meBox,
      h('div', { style: { display: 'flex', flexDirection: 'column', gap: '8px' } },
        tape('the gang', { rotate: -2, size: 'var(--t-md)', cls: '' }),
        h('div.inline-add', input, button('Add', add, { color: 'sun', size: 'sm', iconName: 'plus' }))),
      list),
    bottomNav('/players')));
  render();
}
