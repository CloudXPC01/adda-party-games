export default {
  id: 'most-likely-to',
  name: 'Most Likely To',
  tagline: 'Vote on who is most likely. Collect the awards.',
  color: 'tang',
  shape: 'rect',
  order: 25,
  players: { min: 3, max: 12 },
  needsNames: true,
  modes: ['local', 'online'],
  shelves: ['party'],
  rules: [
    'A prompt appears: "Who is most likely to ...?"',
    'Online, everyone secretly votes on their own phone. On one phone, point on 3 or pass the phone for secret votes.',
    'The player with the most votes wins a sticker award. Ties share it.',
    'Play your rounds, then open the awards cabinet to see who collected what.',
  ],
  options: [
    { id: 'heat', label: 'Heat level', default: 2, choices: [
      { value: 1, label: '1 Chill' }, { value: 2, label: '2 Warm' }, { value: 3, label: '3 Spicy' }, { value: 4, label: '4 Chaos' },
    ] },
    { id: 'rounds', label: 'Rounds', default: 10, choices: [
      { value: 10, label: '10' }, { value: 15, label: '15' }, { value: 20, label: '20' }, { value: 0, label: 'Endless' },
    ] },
    { id: 'selfVote', label: 'Vote for yourself', default: false, choices: [{ value: false, label: 'Not allowed' }, { value: true, label: 'Allowed' }] },
    { id: 'localMode', label: 'One-phone style', default: 'point', when: ({ mode }) => mode === 'local', choices: [
      { value: 'point', label: 'Point on 3' }, { value: 'secret', label: 'Secret votes' },
    ] },
  ],
  customCards: { kinds: [{ id: 'prompt', label: 'Prompt' }], placeholder: { prompt: 'finish the sentence: "most likely to…"' } },
  sfx: ['flip', 'sticker', 'tap', 'tick', 'correct', 'buzzer', 'whoosh', 'pop', 'win'],
  load: () => import('./game.js'),
};
