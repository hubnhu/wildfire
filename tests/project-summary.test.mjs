import test from 'node:test';
import assert from 'node:assert/strict';
import { validateProjectSummary } from '../src/lib/content.mjs';

const boundarySummaries = ['野'.repeat(70), 'W'.repeat(70), '🔥'.repeat(70), '中A1! '.repeat(14)];

test('project summaries accept 70 Unicode characters including spaces and symbols', () => {
  for (const summary of boundarySummaries) assert.doesNotThrow(() => validateProjectSummary(summary));
});

test('project summaries reject a seventy-first character including whitespace', () => {
  for (const summary of boundarySummaries) {
    for (const extra of ['中', 'A', '!', ' ', '🔥']) {
      assert.throws(() => validateProjectSummary(summary + extra), /项目简介不得超过70个字符/);
    }
  }
});

test('project summaries must contain non-whitespace text', () => {
  for (const summary of ['', '   ', null, undefined, 70]) {
    assert.throws(() => validateProjectSummary(summary), /项目简介不能为空/);
  }
});
