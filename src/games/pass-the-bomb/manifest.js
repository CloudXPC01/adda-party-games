export default {
  id: 'pass-the-bomb',
  name: 'Pass the Bomb',
  tagline: 'Say an answer, pass it on. Do not be holding it.',
  color: 'lime',
  shape: 'tab',
  order: 40,
  players: { min: 3, max: 12 },
  needsNames: true, // the boom screen asks who was holding it and keeps a loss tally
  modes: ['local'],
  shelves: ['party'],
  rules: [
    'A category appears. Light the fuse. Nobody knows how long it is.',
    'Whoever holds the phone says an answer in the category, taps "Said it", and passes the phone on.',
    'No repeats and no pausing. With the letter rule on, the answer must start with the shown letter.',
    'The bomb goes off at a random moment. Whoever is holding it loses the round.',
  ],
  options: [
    { id: 'fuse', label: 'Fuse', default: 'normal', choices: [
      { value: 'short', label: 'Short 10-25 s' }, { value: 'normal', label: 'Normal 20-45 s' }, { value: 'long', label: 'Long 35-70 s' },
    ] },
    { id: 'letter', label: 'Letter rule', default: 'off', choices: [
      { value: 'off', label: 'Off' }, { value: 'on', label: 'On' },
    ] },
  ],
  sfx: ['tick', 'boom', 'pop', 'whoosh', 'win'],
  load: () => import('./game.js'),
};
