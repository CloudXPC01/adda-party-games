export default {
  id: 'hot-seat',
  name: 'Hot Seat',
  tagline: 'One friend picks. Everyone else guesses. Who knows you?',
  color: 'sun',
  shape: 'rect',
  order: 40,
  players: { min: 3, max: 12 },
  needsNames: true,
  modes: ['online'],
  shelves: ['party'],
  rules: [
    'Each round one player takes the Hot Seat. Everyone sees the same question with 4 options.',
    'On their own phone the Hot Seat player secretly picks their true answer.',
    'Everyone else guesses which option they picked. You have about 25 seconds.',
    'Every right guesser scores +1, and the Hot Seat player scores +1 for each person who knew them.',
    'Everyone gets a turn. Prizes: Open book (best known) and Mind reader (most right guesses).',
  ],
  options: [
    { id: 'rounds', label: 'Laps', default: 1, choices: [
      { value: 1, label: '1 lap' }, { value: 2, label: '2 laps' },
    ] },
    { id: 'timer', label: 'Time to answer', default: 25, choices: [
      { value: 15, label: '15 s' }, { value: 25, label: '25 s' }, { value: 40, label: '40 s' },
    ] },
  ],
  sfx: ['flip', 'pop', 'tick', 'whoosh', 'correct', 'wrong', 'sticker', 'win'],
  load: () => import('./game.js'),
};
