export default {
  id: 'quiz-battle',
  name: 'Quiz Battle',
  tagline: 'Same question, every phone. Fast and right wins.',
  color: 'cobalt',
  shape: 'rect',
  order: 80,
  players: { min: 1, max: 12 },
  needsNames: false,
  modes: ['local', 'online'],
  shelves: ['solo', 'party'],
  rules: [
    'Everyone sees the same question at the same time, on their own phone.',
    'Tap A, B, C or D. Right answers score up to 1000 points; the faster you tap, the more you get (down to 500).',
    'When the timer runs out, or everyone has answered, the right answer is revealed and the leaderboard moves.',
    'Playing alone? Practise with the same questions, build a streak and beat your best score.',
  ],
  options: [
    { id: 'pack', label: 'Question pack', default: 'mixed', choices: [
      { value: 'india', label: 'General India' },
      { value: 'bollywood', label: 'Bollywood' },
      { value: 'cricket', label: 'Cricket' },
      { value: 'science', label: 'Science & Tech' },
      { value: 'food', label: 'Food' },
      { value: 'mixed', label: 'Mixed' },
    ] },
    { id: 'count', label: 'Questions', default: 10, choices: [
      { value: 10, label: '10' }, { value: 15, label: '15' }, { value: 20, label: '20' },
    ] },
    { id: 'timer', label: 'Time per question', default: 15, choices: [
      { value: 10, label: '10 s' }, { value: 15, label: '15 s' }, { value: 20, label: '20 s' },
    ] },
  ],
  sfx: ['correct', 'wrong', 'tick', 'pop', 'win', 'whoosh', 'sticker', 'buzzer'],
  load: () => import('./game.js'),
};
