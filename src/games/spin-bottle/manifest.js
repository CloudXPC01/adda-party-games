export default {
  id: 'spin-bottle',
  name: 'Spin the Bottle',
  tagline: 'Flick the glass bottle. Whoever it points at, it is on.',
  color: 'lime',
  shape: 'pill',
  order: 95,
  players: { min: 2, max: 12 },
  needsNames: true,
  modes: ['local'],
  shelves: ['tool', 'party'],
  rules: [
    'Everyone sits around the phone. Their name stickers are around the bottle.',
    'Swipe the bottle to flick it, or tap Spin.',
    'It slows down and points at one person. That person is picked.',
    'Optional: the picked person chooses Truth or Dare.',
  ],
  options: [
    { id: 'then', label: 'Then', default: 'none', choices: [
      { value: 'none', label: 'Nothing' },
      { value: 'tod', label: 'Truth or Dare' },
    ] },
  ],
  sfx: ['spin', 'pop', 'sticker', 'tap', 'win'],
  load: () => import('./game.js'),
};
