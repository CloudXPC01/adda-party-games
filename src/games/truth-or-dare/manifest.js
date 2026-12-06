export default {
  id: 'truth-or-dare',
  name: 'Truth or Dare',
  tagline: '4 heat levels. No repeats tonight.',
  color: 'pink',
  shape: 'rect',
  order: 20,
  players: { min: 2, max: 12 },
  needsNames: true,
  modes: ['local'],
  shelves: ['party'],
  rules: [
    'On your turn, pick Truth or Dare, or hit Random.',
    'Read the card out loud. Do it, or answer honestly.',
    'Did it: +2 points. Chickened out: -1. You can skip a card, no points.',
    'Cards never repeat in a night. Most points wins.',
  ],
  options: [
    { id: 'heat', label: 'Heat level', default: 2, choices: [
      { value: 1, label: '1 Chill' }, { value: 2, label: '2 Warm' }, { value: 3, label: '3 Spicy' }, { value: 4, label: '4 Chaos' },
    ] },
    { id: 'rounds', label: 'Rounds', default: 5, choices: [
      { value: 3, label: '3' }, { value: 5, label: '5' }, { value: 10, label: '10' }, { value: 0, label: 'Endless' },
    ] },
  ],
  customCards: { kinds: [{ id: 'truth', label: 'Truth' }, { id: 'dare', label: 'Dare' }], placeholder: { truth: 'What is…', dare: 'Do…' } },
  sfx: ['flip', 'pop', 'correct', 'wrong', 'marker', 'win'],
  load: () => import('./game.js'),
};
