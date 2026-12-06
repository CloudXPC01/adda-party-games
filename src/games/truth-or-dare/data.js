// Truth or Dare prompts. Built from data1.js / data2.js. Each item: { id, kind, level, text, group, phone }
import { L1_TRUTH, L1_DARE, L2_TRUTH, L2_DARE } from './data1.js';
import { L3_TRUTH, L3_DARE, L4_TRUTH, L4_DARE } from './data2.js';

// Truths for the whole group (everyone answers). Level, text.
const GROUP_TRUTHS = [
  [1, 'Truth for the group: everyone say your most-used emoji. Who has the weirdest?'],
  [1, 'Truth for the group: everyone name their comfort food. Most unusual wins a point.'],
  [1, 'Truth for the group: everyone say the worst nickname they were given in school.'],
  [1, 'Truth for the group: on three, everyone says the last song they played. No lying.'],
  [2, 'Truth for the group: everyone say the last thing they Googled. Pass if you dare.'],
  [2, 'Truth for the group: everyone share the most embarrassing thing their parents have said about them.'],
  [2, 'Truth for the group: go round and each say who in the room is the funniest. Majority picks the winner.'],
  [2, 'Truth for the group: everyone say which teacher they would bring back to life for one more class.'],
  [3, 'Truth for the group: everyone say one thing they like about the person on their right.'],
  [3, 'Truth for the group: on three, everyone points at the most likely to get married first.'],
  [3, 'Truth for the group: everyone share their worst "wrong chat" moment.'],
  [4, 'Truth for the group: on three, everyone points at the person most likely to be late to their own wedding.'],
  [4, 'Truth for the group: everyone say their most unpopular opinion about this group. Kindly!'],
  [4, 'Truth for the group: on three, everyone points at who would survive a week without a phone. Fewest votes owes a dare.'],
];

function build(kind, level, list) {
  return list.map((raw, i) => {
    let text = raw, group = false, phone = false;
    if (text.startsWith('G|')) { group = true; text = text.slice(2); }
    else if (text.startsWith('P|')) { phone = true; text = text.slice(2); }
    return { id: `${level}${kind[0]}${i}`, kind, level, text, group, phone };
  });
}

export const PROMPTS = [
  ...build('truth', 1, L1_TRUTH), ...build('dare', 1, L1_DARE),
  ...build('truth', 2, L2_TRUTH), ...build('dare', 2, L2_DARE),
  ...build('truth', 3, L3_TRUTH), ...build('dare', 3, L3_DARE),
  ...build('truth', 4, L4_TRUTH), ...build('dare', 4, L4_DARE),
  ...GROUP_TRUTHS.map(([level, text], i) => ({ id: `${level}tg${i}`, kind: 'truth', level, text, group: true, phone: false })),
];
