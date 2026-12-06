export default {
  id: 'air-hockey',
  name: 'Air Hockey',
  tagline: 'Phone flat on the table. Two thumbs. First to 7.',
  color: 'sky',
  shape: 'rect',
  order: 100,
  players: { min: 2, max: 2 },
  needsNames: false,
  modes: ['local'],
  shelves: ['duo'],
  rules: [
    'Lay the phone flat between you. Pink sits at the top, sky blue at the bottom.',
    'Drag your mallet with a finger. You can only move it in your own half.',
    'Whack the puck into the other goal. Whoever concedes serves next.',
    'First to the target score wins.',
  ],
  options: [
    { id: 'target', label: 'Play to', default: 7, choices: [{ value: 5, label: '5' }, { value: 7, label: '7' }, { value: 11, label: '11' }] },
  ],
  sfx: ['puck', 'wall', 'correct', 'boom', 'win', 'tap'],
  load: () => import('./game.js'),
};
