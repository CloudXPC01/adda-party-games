export default {
  id: 'heads-up',
  name: 'Heads Up',
  tagline: 'Phone on forehead. Friends act. You guess.',
  color: 'sky',
  shape: 'pill',
  order: 30,
  players: { min: 2, max: 12 },
  needsNames: false,
  modes: ['local'],
  shelves: ['party'],
  rules: [
    'Pick a deck. The guesser holds the phone sideways on their forehead, screen facing the group.',
    'Friends act or describe the word. No saying any part of the word itself.',
    'Tilt the phone DOWN when you got it. Tilt UP to pass. Or tap: right side = correct, left side = pass.',
    'Get as many as you can before time runs out, then hand the phone to the next guesser.',
  ],
  options: [
    { id: 'deck', label: 'Deck', default: 'movies', choices: [
      { value: 'movies', label: 'Bollywood Movies' },
      { value: 'stars', label: 'Bollywood Stars' },
      { value: 'memes', label: 'Memes & Internet' },
      { value: 'cricket', label: 'Cricket' },
      { value: 'college', label: 'College Life' },
      { value: 'food', label: 'Food & Street Food' },
      { value: 'act', label: 'Act It Out' },
      { value: 'songs', label: 'Songs to Hum' },
    ] },
    { id: 'time', label: 'Round length', default: 60, choices: [
      { value: 60, label: '60 s' }, { value: 90, label: '90 s' }, { value: 120, label: '120 s' },
    ] },
    { id: 'controls', label: 'Controls', default: 'tilt', choices: [
      { value: 'tilt', label: 'Tilt' }, { value: 'tap', label: 'Tap' },
    ] },
  ],
  sfx: ['correct', 'whoosh', 'buzzer', 'tick', 'pop', 'win'],
  load: () => import('./game.js'),
};
