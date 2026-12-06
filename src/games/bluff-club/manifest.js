export default {
  id: 'bluff-club',
  name: 'Bluff Club',
  tagline: 'Write a fake answer. Fool your friends. Find the truth.',
  color: 'cobalt',
  shape: 'pill',
  order: 55,
  players: { min: 3, max: 10 },
  needsNames: true,
  modes: ['online'],
  shelves: ['party'],
  rules: [
    'Everyone sees the same strange-but-true question, with a blank where the answer goes.',
    'On your own phone, secretly write a fake answer that sounds real enough to fool the others.',
    'All the answers are mixed together with the real one. Pick the one you think is true (not your own).',
    'Find the truth: +1000. Every player who falls for your fake: +500 to you.',
    'Most points after the last round wins. There are prizes for the Biggest liar and the Truth seeker.',
  ],
  options: [
    { id: 'pack', label: 'Question pack', default: 'mixed', choices: [
      { value: 'india', label: 'Weird India' },
      { value: 'odd', label: 'Odd facts' },
      { value: 'bollywood', label: 'Bollywood trivia' },
      { value: 'food', label: 'Food' },
      { value: 'mixed', label: 'Mixed' },
    ] },
    { id: 'rounds', label: 'Rounds', default: 5, choices: [
      { value: 5, label: '5' }, { value: 8, label: '8' }, { value: 12, label: '12' },
    ] },
    { id: 'write', label: 'Time to write', default: 60, choices: [
      { value: 45, label: '45 s' }, { value: 60, label: '60 s' }, { value: 90, label: '90 s' },
    ] },
  ],
  sfx: ['pop', 'flip', 'deal', 'sticker', 'peel', 'correct', 'wrong', 'tick', 'whoosh', 'win'],
  load: () => import('./game.js'),
};
