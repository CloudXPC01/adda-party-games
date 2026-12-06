export default {
  id: 'two-truths',
  name: 'Two Truths & a Lie',
  tagline: 'Three things about you. One is a lie. Can they tell?',
  color: 'lilac',
  shape: 'tab',
  order: 39,
  players: { min: 3, max: 12 },
  needsNames: true,
  modes: ['online'],
  shelves: ['party'],
  rules: [
    'On your own phone, secretly write 3 things about yourself: two true, one lie. Mark the lie.',
    'One player at a time goes in the spotlight. Their 3 statements show on every phone in a mixed order.',
    'Everyone else taps the one they think is the lie. You cannot guess your own.',
    'Spot the lie: +1. The spotlight player gets +1 for every person they fool.',
    'Most points wins. Prizes for the Best liar and the Lie detector.',
  ],
  options: [
    { id: 'write', label: 'Time to write', default: 120, choices: [
      { value: 90, label: '90 s' }, { value: 120, label: '2 min' }, { value: 180, label: '3 min' },
    ] },
  ],
  sfx: ['tap', 'pop', 'flip', 'deal', 'sticker', 'correct', 'wrong', 'tick', 'whoosh', 'win'],
  load: () => import('./game.js'),
};
