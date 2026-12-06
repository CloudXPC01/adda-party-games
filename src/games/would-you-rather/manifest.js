export default {
  id: 'would-you-rather',
  name: 'Would You Rather',
  tagline: 'Two bad (or great) options. Pick one. Defend it.',
  color: 'lilac',
  shape: 'pill',
  order: 27,
  players: { min: 2, max: 12 },
  needsNames: true,
  modes: ['local', 'online'],
  shelves: ['party'],
  rules: [
    'Two options appear as stickers: A and B.',
    'Online, everyone secretly taps A or B on their own phone. On one phone, do a show of hands and enter how many chose A.',
    'The split is revealed. The smaller side must defend their pick out loud.',
    'Online, the final screen shows who agreed with the group most (Hive mind) and who went solo most (Lone wolf).',
  ],
  options: [
    { id: 'heat', label: 'Heat level', default: 2, choices: [
      { value: 1, label: '1 Chill' }, { value: 2, label: '2 Warm' }, { value: 3, label: '3 Spicy' }, { value: 4, label: '4 Chaos' },
    ] },
    { id: 'rounds', label: 'Rounds', default: 10, choices: [
      { value: 10, label: '10' }, { value: 15, label: '15' }, { value: 20, label: '20' }, { value: 0, label: 'Endless' },
    ] },
  ],
  customCards: { kinds: [{ id: 'pair', label: 'Dilemma' }], placeholder: { pair: 'Never sleep | Never eat' } },
  sfx: ['flip', 'sticker', 'tap', 'tick', 'correct', 'buzzer', 'whoosh', 'pop', 'win'],
  load: () => import('./game.js'),
};
