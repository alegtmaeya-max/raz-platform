import { test } from 'node:test';
import assert from 'node:assert/strict';
import { safeLearnerNext } from '../src/lib/safe-next';

test('learner sign-in destinations stay on approved same-origin paths', () => {
  assert.equal(safeLearnerNext('/enroll/00000000-0000-4000-8000-000000000099'), '/enroll/00000000-0000-4000-8000-000000000099');
  assert.equal(safeLearnerNext('/my-courses'), '/my-courses');
  assert.equal(safeLearnerNext('/courses/intro-course'), '/courses/intro-course');
  for (const bad of ['https://evil.example', '//evil.example', '/admin', '/staff/access', '/enroll//evil', 'javascript:alert(1)', '/my-courses?x=1', '', null, 42, '/'.padEnd(201, 'a')]) {
    assert.equal(safeLearnerNext(bad), '/my-courses', String(bad));
  }
});
