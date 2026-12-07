import test from 'node:test';
import assert from 'node:assert/strict';
import { validateProjectName } from '../src/lib/content.mjs';

const boundaryNames = [
  'W'.repeat(18),
  '野'.repeat(18),
  '🔥'.repeat(18),
  '中A1! '.repeat(3) + '火?🔥',
  ' ' + 'A'.repeat(17),
];

test('project names accept 18 Unicode characters including spaces and symbols', () => {
  for (const name of boundaryNames) assert.doesNotThrow(() => validateProjectName(name));
});

test('project names reject a nineteenth character including whitespace', () => {
  for (const name of boundaryNames) {
    for (const extra of ['中', 'A', '!', ' ', '🔥']) {
      assert.throws(() => validateProjectName(name + extra), /项目名称不得超过18个字符/);
    }
  }
});

test('project names must contain non-whitespace text', () => {
  for (const name of ['', '   ', null, undefined, 18]) {
    assert.throws(() => validateProjectName(name), /项目名称不能为空/);
  }
});
