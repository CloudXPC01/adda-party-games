// Overload cards as die-cut stickers (DOM + CSS only, no images).
// cardFace(card, { size: 'sm' | 'md' | 'lg', zeroSeven }) and cardBack({ size }).
// Sizes come from CSS (--ol-w); every glyph scales from the card width so it stays readable at 'sm'.
import { h, svg } from '../../core/dom.js';
import { cardName } from './engine.js';

export const COLOR_LABEL = { pink: 'Pink', sun: 'Sun', sky: 'Sky', lime: 'Lime', wild: 'Wild' };

const STROKE = (d) => `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.6" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${d}</svg>`;
const ICONS = {
  skip: STROKE('<circle cx="12" cy="12" r="8.4"/><path d="M6.2 17.8L17.8 6.2"/>'),
  skipall: STROKE('<circle cx="8.6" cy="12" r="5.8"/><path d="M4.6 16l8-8"/><circle cx="15.4" cy="12" r="5.8"/><path d="M11.4 16l8-8"/>'),
  rev: STROKE('<path d="M8 20V5M4 9l4-4 4 4"/><path d="M16 4v15M12 15l4 4 4-4"/>'),
  dump: STROKE('<path d="M4 4.5h16M6.5 8.5h11M9 12.5h6"/><path d="M12 14.5v6M9 17.5l3 3 3-3"/>'),
  spin: STROKE('<path d="M19 12a7 7 0 1 1-2.05-4.95"/><path d="M19.2 3.8v4.4h-4.4"/>'),
  swap: STROKE('<path d="M4 8h15M15 4l4 4-4 4"/><path d="M20 16H5M9 12l-4 4 4 4"/>'),
  bolt: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M13.5 1.8L4.2 13.6h6.6l-1.3 8.6 9.3-12h-6.6z" fill="currentColor" stroke="#fff" stroke-width="1.6" stroke-linejoin="round"/></svg>',
};
export const olIcon = (name) => svg(ICONS[name]);

const TAGS = { d2: 'Draw 2', d4: 'Draw 4', skip: 'Skip', rev: 'Reverse', skipall: 'Skip all', dump: 'Dump', wild: 'Wild', w6: 'Wild', w10: 'Wild', wr4: 'Reverse', roul: 'Roulette' };
const TEXT = { d2: '+2', d4: '+4', w6: '+6', w10: '+10', wr4: '+4' };

const txt = (s) => h('span.ol-g-txt', { 'data-len': String(s.length) }, s);
const ico = (name) => h('span.ol-g-ico', olIcon(name));
const sub = (name) => h('span.ol-g-sub', olIcon(name));

function glyph(card, zeroSeven, size) {
  const small = size === 'sm';
  switch (card.k) {
    case 'num': {
      const special = zeroSeven && (card.n === 0 || card.n === 7);
      return [txt(String(card.n)), special && !small ? sub(card.n === 0 ? 'spin' : 'swap') : null];
    }
    case 'wr4': return [txt('+4'), small ? null : sub('rev')];
    case 'd2': case 'd4': case 'w6': case 'w10': return [txt(TEXT[card.k])];
    case 'skip': case 'skipall': case 'rev': case 'dump': return [ico(card.k)];
    case 'wild': return [h('span.ol-quad', h('i.ol-q-pink'), h('i.ol-q-sun'), h('i.ol-q-sky'), h('i.ol-q-lime'))];
    case 'roul': return [h('span.ol-wheel')];
    default: return [txt('?')];
  }
}

function tagFor(card, zeroSeven) {
  if (card.k === 'num') {
    if (zeroSeven && card.n === 0) return 'Spin';
    if (zeroSeven && card.n === 7) return 'Swap';
    return null;
  }
  return TAGS[card.k] || null;
}

/** A card face. The tag line (small print) only shows on the large size. */
export function cardFace(card, { size = 'md', zeroSeven = true, cls = '' } = {}) {
  if (!card) return cardBack({ size });
  const tag = size === 'lg' ? tagFor(card, zeroSeven) : null;
  const dots = card.c === 'wild' && card.k !== 'wild' && card.k !== 'roul';
  return h(`div.ol-card.ol-card--${size}.ol-c-${card.c}`, {
    class: [tag && 'has-tag', cls].filter(Boolean).join(' '),
    role: 'img',
    'aria-label': `${COLOR_LABEL[card.c] || ''} ${cardName(card, zeroSeven)}`.trim(),
    'data-k': card.k,
  },
  dots ? [h('i.ol-dot.ol-dot--tl'), h('i.ol-dot.ol-dot--tr'), h('i.ol-dot.ol-dot--bl'), h('i.ol-dot.ol-dot--br')] : null,
  h('span.ol-card__glyph', glyph(card, zeroSeven, size)),
  tag ? h('span.ol-card__tag', tag) : null);
}

/** The back: ink sticker with a sun lightning bolt (Overload = too much charge). */
export function cardBack({ size = 'md', cls = '' } = {}) {
  return h(`div.ol-card.ol-card--${size}.ol-back`, { class: cls, 'aria-hidden': 'true' }, h('span.ol-back__bolt', olIcon('bolt')));
}
