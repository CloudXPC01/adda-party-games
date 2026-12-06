export default {
  id: 'never-have-i-ever',
  name: 'Never Have I Ever',
  tagline: 'Fold a finger for everything you have done.',
  color: 'pink',
  shape: 'tab',
  order: 28,
  players: { min: 2, max: 12 },
  needsNames: true,
  modes: ['local', 'online'],
  shelves: ['party'],
  rules: [
    'Everyone starts with the same number of fingers up.',
    'A prompt appears: "Never have I ever ...". Be honest.',
    'Tap every player who HAS done it. Each of them folds one finger down.',
    'At zero fingers you are out. Last one standing wins, or most fingers left when the prompts run out.',
    'Tapped the wrong person? Use Undo last.',
    'Online, everyone taps "I have" or "Never" on their own phone within 20 seconds, then the reveal shows on every phone.',
  ],
  options: [
    { id: 'heat', label: 'Heat level', default: 2, choices: [
      { value: 1, label: '1 Chill' }, { value: 2, label: '2 Warm' }, { value: 3, label: '3 Spicy' }, { value: 4, label: '4 Chaos' },
    ] },
    { id: 'fingers', label: 'Fingers each', default: 5, choices: [
      { value: 3, label: '3' }, { value: 5, label: '5' }, { value: 10, label: '10' },
    ] },
  ],
  customCards: { kinds: [{ id: 'prompt', label: 'Prompt' }], placeholder: { prompt: 'finish the sentence: "never have I ever…"' } },
  sfx: ['flip', 'tap', 'pop', 'wrong', 'boom', 'sticker', 'win'],
  load: () => import('./game.js'),
};
