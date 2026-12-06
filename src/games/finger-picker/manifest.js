export default {
  id: 'finger-picker',
  name: 'Finger Picker',
  tagline: 'Everyone touch the screen. One finger gets picked.',
  color: 'white',
  shape: 'pill',
  order: 90,
  players: { min: 2, max: 10 },
  needsNames: false,
  modes: ['local'],
  shelves: ['tool', 'party'],
  rules: [
    'Everyone puts one finger on the screen and keeps it there.',
    'When nobody moves for 2 seconds, the stickers start to spin.',
    'One finger is picked. Use it to decide who goes first, who pays, or who takes the dare.',
  ],
  options: [
    { id: 'pick', label: 'Pick', default: 'one', choices: [
      { value: 'one', label: 'One person' },
      { value: 'teams', label: 'Split into 2 teams' },
      { value: 'order', label: 'Playing order' },
    ] },
  ],
  sfx: ['sticker', 'tick', 'pop', 'win'],
  load: () => import('./game.js'),
};
