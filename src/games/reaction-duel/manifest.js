export default {
  id: 'reaction-duel',
  name: 'Reaction Duel',
  tagline: 'Fastest finger wins the round. Jump early and you lose.',
  color: 'pink',
  shape: 'pill',
  order: 110,
  players: { min: 2, max: 4 },
  needsNames: false,
  modes: ['local'],
  shelves: ['duo'],
  rules: [
    'Everyone sits around the phone. Each person owns the pad in front of them.',
    'Wait for the signal. Tap your pad first to win the round.',
    'Tap too early and you lose the round.',
    'Some rounds are tricky: wait for GREEN in green, or tap on the counted beep.',
  ],
  options: [
    { id: 'players', label: 'Players', default: 2, choices: [{ value: 2, label: '2' }, { value: 3, label: '3' }, { value: 4, label: '4' }] },
    { id: 'best', label: 'Match', default: 5, choices: [{ value: 5, label: 'Best of 5' }, { value: 7, label: 'Best of 7' }] },
  ],
  sfx: ['pop', 'wrong', 'tick', 'correct', 'win', 'tap'],
  load: () => import('./game.js'),
};
