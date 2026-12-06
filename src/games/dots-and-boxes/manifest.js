export default {
  id: 'dots-and-boxes',
  name: 'Dots & Boxes',
  tagline: 'Draw lines. Close boxes. Steal the chain.',
  color: 'lilac',
  shape: 'tab',
  order: 105,
  // min 1 so one person can play a bot; the game adds a bot seat when someone plays alone
  players: { min: 1, max: 4 },
  needsNames: true,
  modes: ['local', 'online'],
  shelves: ['duo', 'solo'],
  rules: [
    'Take turns drawing one line between two neighbouring dots. Tap a line, drag away to cancel.',
    'Draw the fourth side of a box and it becomes your sticker. Then you go again.',
    'Giving a box its third side hands it to the next player, so think before you do it.',
    'When every box is taken, most stickers wins.',
    'Own phones: everyone sees the same board. You can only draw on your turn, and there is no undo.',
  ],
  options: [
    { id: 'size', label: 'Board', default: 5, choices: [
      { value: 4, label: '4 x 4' }, { value: 5, label: '5 x 5' }, { value: 6, label: '6 x 6' },
    ] },
    { id: 'bot', label: 'Bot', default: 'none', choices: [
      { value: 'none', label: 'No bot' }, { value: 'easy', label: 'Easy' }, { value: 'smart', label: 'Smart' },
    ], hint: 'Adds one bot seat (max 4 at the table). Playing alone always adds a bot.' },
  ],
  sfx: ['marker', 'sticker', 'tap', 'win', 'wrong', 'pop', 'deal'],
  load: () => import('./game.js'),
};
