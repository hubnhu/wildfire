import test from 'node:test';
import assert from 'node:assert/strict';
import { validateProjectName } from '../src/lib/content.mjs';

// Chinese, full-width punctuation and emoji count 1.5; everything else counts 1; the limit is 14.
const accepted = [
  ['nine Chinese characters (13.5)', '野'.repeat(9)],
  ['fourteen English letters and a space (14)', 'Holdem Manager'],
  ['eight Chinese and two English (14)', '野'.repeat(8) + 'AB'],
  ['mixed name from the PRD (10)', '野火 Holdem'],
  ['full-width punctuation (6 × 1.5 + 5 = 14)', '「野火」！野Point'],
  ['Chinese quotes and middle dot (4 × 1.5 + 8 = 14)', '“野·”Wildfire'],
  ['emoji joiner sequence counts once (1.5 + 12 = 13.5)', '👩‍💻' + 'A'.repeat(12)],
  ['digits, spaces and half-width symbols (14)', '12 34-56_78!?()'.slice(0, 14)],
];

const rejected = [
  ['ten Chinese characters', '野'.repeat(10), 15],
  ['fifteen English letters', 'W'.repeat(15), 15],
  ['nine Chinese and one English', '野'.repeat(9) + 'A', 14.5],
  ['full-width punctuation counts as Chinese', '野火，野火：野火！A', 14.5],
  ['corner and angle brackets count as Chinese', '「野火」《野火》野A', 14.5],
  ['emoji counts as Chinese', '🔥'.repeat(10), 15],
  ['Chinese quotes and middle dot count as Chinese', '“野火·野火”Wild', 14.5],
  ['fifteen half-width symbols and spaces', '!? ()-_ !? ()-_', 15],
];

test('project names within 14 weighted characters are accepted', () => {
  for (const [label, name] of accepted) {
    assert.doesNotThrow(() => validateProjectName(name), label);
  }
});

test('project names over 14 weighted characters are rejected with their weighted length', () => {
  for (const [label, name, length] of rejected) {
    assert.throws(
      () => validateProjectName(name),
      { message: `项目名称「${name}」计 ${length}，超过上限 14（中文、全角符号和 emoji 每个计 1.5，其他字符每个计 1）` },
      label,
    );
  }
});

test('project names must contain non-whitespace text', () => {
  for (const name of ['', '   ', null, undefined, 14]) {
    assert.throws(() => validateProjectName(name), /项目名称不能为空/);
  }
});
