// Shared UI building blocks. Every game uses these so the app stays consistent.
import { h, icon, clear } from './dom.js';
import { play } from './sound.js';
import { haptic } from './haptics.js';
import { initials, isDark } from './players.js';

/** Sticker button. color: sun|pink|sky|lime|tang|cobalt|lilac|paper|white|ink */
export function button(label, onClick, { color = 'sun', size = '', block = false, rotate = 0, sub = '', sfx = 'tap', disabled = false, iconName = null, ariaLabel = null } = {}) {
  const b = h(`button.stk.press.btn.c-${color}`, {
    type: 'button',
    class: [size && `btn--${size}`, block && 'btn--block'].filter(Boolean).join(' '),
    style: { '--r': `${rotate}deg` },
    'aria-label': ariaLabel,
    disabled,
    onclick: (e) => {
      if (b.disabled) return;
      if (sfx) play(sfx, { volume: 0.7, vary: true });
      haptic('tap');
      onClick?.(e);
    },
  });
  if (iconName) b.append(icon(iconName));
  if (sub) b.append(h('span', { style: { display: 'flex', flexDirection: 'column', alignItems: 'center', gap: '3px' } }, h('span', label), h('small', sub)));
  else if (label) b.append(h('span', label));
  return b;
}

export function roundButton(iconName, onClick, { label, color = 'white' } = {}) {
  return h(`button.stk.press.round.c-${color}`, {
    type: 'button',
    'aria-label': label || iconName,
    onclick: () => { play('tap', { volume: 0.6 }); haptic('tap'); onClick?.(); },
  }, icon(iconName));
}

/** Top bar with back (or close) button, title, optional right button. */
export function topbar({ title = '', sub = '', onBack = null, backIcon = 'back', right = null } = {}) {
  return h('header.topbar',
    onBack ? roundButton(backIcon, onBack, { label: backIcon === 'close' ? 'Close' : 'Back' }) : h('span'),
    h('h1.topbar__title', title, sub ? h('small', sub) : null),
    right || h('span'),
  );
}

/** Circular player sticker with initials in the player's colour. */
export function playerChip(p, size = 44) {
  return h('span.who', {
    class: isDark(p?.color) ? 'who--dark' : '',
    style: { '--c': p?.color || '#fff', '--size': `${size}px` },
    'aria-hidden': 'true',
  }, initials(p?.name));
}

/** Masking-tape label written in marker. */
export function tape(text, { rotate = -2, size = 'var(--t-lg)', cls = '' } = {}) {
  return h('span.tape.marker', { class: cls, style: { '--r': `${rotate}deg`, fontSize: size, alignSelf: 'flex-start' } }, text);
}

/** A row of choice stickers. Returns element; calls onChange(value). */
export function choices(options, value, onChange, { multi = false } = {}) {
  let current = multi ? new Set(value || []) : value;
  const wrap = h('div.choices', { role: multi ? 'group' : 'radiogroup' });
  const render = () => {
    clear(wrap);
    for (const o of options) {
      const v = typeof o === 'object' ? o.value : o;
      const label = typeof o === 'object' ? o.label : String(o);
      const on = multi ? current.has(v) : current === v;
      wrap.append(h('button.stk.press.choice', {
        type: 'button',
        'aria-pressed': on ? 'true' : 'false',
        onclick: () => {
          play('tap', { volume: 0.5, vary: true }); haptic('select');
          if (multi) { on ? current.delete(v) : current.add(v); onChange?.([...current]); }
          else { current = v; onChange?.(v); }
          render();
        },
      }, label));
    }
  };
  render();
  return wrap;
}

// ---------- Toast ----------
let toastWrap = null;
export function toast(text, { color = 'paper', ms = 2200 } = {}) {
  if (!toastWrap) { toastWrap = h('div.toast-wrap', { role: 'status', 'aria-live': 'polite' }); document.body.append(toastWrap); }
  const t = h(`div.stk.toast.stk--slap.c-${color}`, text);
  toastWrap.append(t);
  setTimeout(() => { t.classList.add('stk--peel'); setTimeout(() => t.remove(), 300); }, ms);
}

// ---------- Sheet ----------
/** Opens a bottom sheet. content: Node | (close) => Node. Returns close(). */
export function sheet(title, content, { tapeText = null, onClose = null } = {}) {
  let closed = false;
  const close = () => {
    if (closed) return; closed = true;
    back.style.transition = 'opacity 180ms ease'; back.style.opacity = '0';
    setTimeout(() => back.remove(), 190);
    onClose?.();
  };
  const body = h('div.sheet__body', title ? h('h2.sheet__title', title) : null, typeof content === 'function' ? content(close) : content);
  const panel = h('div.sheet', { role: 'dialog', 'aria-modal': 'true', 'aria-label': title || tapeText || 'Panel' },
    tapeText ? h('span.sheet__tape', tape(tapeText, { size: 'var(--t-md)' })) : null,
    body);
  const back = h('div.sheet-backdrop', { onclick: (e) => { if (e.target === back) close(); } }, panel);
  document.body.append(back);
  play('peel', { volume: 0.4 });
  return close;
}

/** Confirm sheet. Resolves true/false. */
export function confirm(title, text, { yes = 'Yes', no = 'Cancel', danger = false } = {}) {
  return new Promise((resolve) => {
    let done = false;
    const close = sheet(title, (c) => h('div', { style: { display: 'flex', flexDirection: 'column', gap: '16px' } },
      text ? h('p', text) : null,
      h('div.btn-row',
        button(no, () => { done = true; resolve(false); c(); }, { color: 'paper' }),
        button(yes, () => { done = true; resolve(true); c(); }, { color: danger ? 'pink' : 'sun' }),
      ),
    ), { onClose: () => { if (!done) resolve(false); } });
  });
}

// ---------- Pass the phone ----------
/**
 * Full-screen black curtain: "Hand the phone to RIYA". Resolves when that player taps "I'm Riya".
 * Use before showing anything secret (a hand of cards, a role, a word).
 */
export function passPhone(player, { note = 'Everyone else, look away.', cta = null } = {}) {
  return new Promise((resolve) => {
    const el = h('div.curtain', { role: 'dialog', 'aria-modal': 'true' },
      h('div.label', { style: { opacity: '.7' } }, 'Pass the phone to'),
      playerChip(player, 96),
      h('div.marker', player.name),
      h('p', note),
      button(cta || `I'm ${player.name}, show me`, () => { el.remove(); resolve(); }, { color: 'sun', size: 'xl' }),
    );
    document.body.append(el);
    play('whoosh', { volume: 0.5 });
    haptic('select');
  });
}

/** 3-2-1 count-in overlay. Resolves when done. */
export function countIn(n = 3, { go = 'Go!' } = {}) {
  return new Promise((resolve) => {
    const word = h('div.bigword', { style: { color: 'var(--white)' } });
    const el = h('div.curtain', { style: { background: 'rgba(20,20,20,.86)' } }, word);
    document.body.append(el);
    let i = n;
    const step = () => {
      word.textContent = i > 0 ? String(i) : go;
      word.animate([{ transform: 'scale(1.6) rotate(-8deg)', opacity: 0 }, { transform: 'scale(1) rotate(0)', opacity: 1 }], { duration: 300, easing: 'cubic-bezier(.3,1.6,.5,1)' });
      play(i > 0 ? 'tick' : 'pop', { volume: 0.8 });
      haptic(i > 0 ? 'tick' : 'success');
      if (i-- > 0) setTimeout(step, 750); else setTimeout(() => { el.remove(); resolve(); }, 500);
    };
    step();
  });
}

/** Paper card for reading text (rules, prompts). */
export function paper(...children) { return h('div.paper', ...children); }

/** Rules list as a paper card */
export function rulesCard(steps) {
  return h('div.paper.paper--lined',
    h('ol', { style: { margin: '0', paddingLeft: '22px', display: 'flex', flexDirection: 'column', gap: '8px', lineHeight: '1.4' } },
      steps.map((s) => h('li', s))));
}

/** Format seconds mm:ss */
export function fmtTime(s) { s = Math.max(0, Math.ceil(s)); return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`; }
