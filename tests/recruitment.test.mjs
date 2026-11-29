import test from 'node:test';
import assert from 'node:assert/strict';
import {
  getRoleCounts, getRoleRecruitmentText, isRoleFull, isProjectFull,
  applicationProjectOptions, applicationProjects,
  validateRecruitmentData, validateParticipantCount,
} from '../src/lib/content.mjs';

const position = (filledCount, requiredCount = 4) => ({ role: 'dev', filledCount, requiredCount });
const project = (roles, overrides = {}) => ({ slug: 'synthetic-project', published: true, roles, ...overrides });

test('missing counts default to 0/4 and explicit zero demand is preserved', () => {
  assert.deepEqual(getRoleCounts({ role: 'dev' }), { filledCount: 0, requiredCount: 4 });
  assert.equal(getRoleRecruitmentText({ role: 'dev' }), '开发（0/4）');
  assert.equal(getRoleRecruitmentText(position(5)), '开发（5/4）');
  assert.equal(getRoleRecruitmentText(position(0, 0)), '开发（0/0）');
  assert.equal(isRoleFull(position(0, 0)), true);
});

test('every position must reach its demand; an empty role list is not full', () => {
  assert.equal(isRoleFull(position(3)), false);
  assert.equal(isRoleFull(position(4)), true);
  assert.equal(isRoleFull(position(5)), true);
  assert.equal(isProjectFull(project([position(5), position(3)])), false);
  assert.equal(isProjectFull(project([position(5), position(4)])), true);
  assert.equal(isProjectFull(project([])), false);
  assert.equal(isProjectFull(project([{ role: 'dev' }])), false);
});

test('a vacancy reopens applications', () => {
  const item = project([position(4)]);
  assert.deepEqual(applicationProjects([item]), []);
  assert.deepEqual(applicationProjectOptions([item]), [item]);
  item.roles[0].filledCount = 3;
  assert.deepEqual(applicationProjects([item]), [item]);
  assert.equal(isProjectFull(item), false);
});

test('published projects remain visible as options; only non-full projects accept applications', () => {
  const open = project([position(1)]);
  const full = project([position(5)], { slug: 'full' });
  const hidden = project([position(1)], { slug: 'hidden', published: false });
  assert.deepEqual(applicationProjectOptions([open, full, hidden]).map((item) => item.slug), ['synthetic-project', 'full']);
  assert.deepEqual(applicationProjects([open, full, hidden]), [open]);
});

test('role count validation accepts defaults and rejects invalid numbers', () => {
  assert.doesNotThrow(() => validateRecruitmentData(project([{ role: 'dev' }])));
  assert.doesNotThrow(() => validateRecruitmentData(project([position(null, null)])));
  assert.doesNotThrow(() => validateRecruitmentData(project([position(5), position(0, 0)])));
  for (const value of [-1, 1.5, '4', false, NaN, Infinity, Number.MAX_SAFE_INTEGER + 1]) {
    for (const key of ['filledCount', 'requiredCount']) {
      assert.throws(() => validateRecruitmentData(project([{ ...position(0), [key]: value }])), /必须为非负安全整数/);
    }
  }
});

test('site participant count is a required non-negative safe integer', () => {
  for (const value of [0, 21, Number.MAX_SAFE_INTEGER]) assert.doesNotThrow(() => validateParticipantCount(value));
  for (const value of [-1, 1.5, '21', false, null, undefined, NaN, Infinity, Number.MAX_SAFE_INTEGER + 1]) {
    assert.throws(() => validateParticipantCount(value), /participantCount 必须为非负安全整数/);
  }
});
