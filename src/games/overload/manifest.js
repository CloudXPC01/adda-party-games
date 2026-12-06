export default {
  id: 'overload',
  name: 'Overload',
  tagline: 'Shed your cards. Stack the pain. Don’t hit 25.',
  color: 'sun',
  shape: 'rect',
  order: 10,
  // min 1 so one person can play against bots; the game itself checks people + bots >= 2
  players: { min: 1, max: 6 },
  needsNames: true,
  modes: ['local', 'online'],
  shelves: ['party', 'solo'],
  rules: [
    'Everyone gets 7 cards. On your turn play one that matches the colour, number or symbol. Wilds go on anything.',
    'Draw cards stack: hit back with an equal or bigger one (+2, +4, +6, +10) or take the whole pile.',
    '0 spins every hand round the table, 7 swaps your hand with anyone. Skip All, Colour Dump and Roulette bring the chaos.',
    'Down to one card? Tap Last card! fast, or anyone can catch you for +2.',
    'Empty your hand to win. Hit the Overload limit and you are out of the round.',
  ],
  options: [
    { id: 'bots', label: 'Add bots', default: 0, choices: [
      { value: 0, label: 'No bots' }, { value: 1, label: '1 bot' }, { value: 2, label: '2 bots' }, { value: 3, label: '3 bots' },
    ], hint: 'Play solo, or fill seats. Max 6 at the table.' },
    { id: 'stacking', label: 'Stacking', default: true, choices: [{ value: true, label: 'On' }, { value: false, label: 'Off' }] },
    { id: 'knockout', label: 'Overload knockout', default: 25, choices: [
      { value: 25, label: '25 cards' }, { value: 30, label: '30 cards' }, { value: 0, label: 'Off' },
    ] },
    { id: 'drawUntil', label: 'When you can’t play', default: true, choices: [
      { value: true, label: 'Draw till playable' }, { value: false, label: 'Draw 1' },
    ] },
    { id: 'zeroSeven', label: '0 Spin and 7 Swap', default: true, choices: [{ value: true, label: 'On' }, { value: false, label: 'Plain numbers' }] },
  ],
  sfx: ['deal', 'flip', 'shuffle', 'pop', 'wrong', 'boom', 'win', 'sticker', 'tap', 'peel', 'whoosh'],
  load: () => import('./game.js'),
};
