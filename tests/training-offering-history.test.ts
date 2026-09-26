import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

test('enrolled learner sees the immutable course title captured with accepted terms', () => {
  const component = readFileSync(new URL('../src/components/training-shared/offering-overview.tsx', import.meta.url), 'utf8');
  const types = readFileSync(new URL('../src/lib/training/types.ts', import.meta.url), 'utf8');

  assert.match(types, /terms: \{ course_title: string;/);
  assert.match(component, /enrollment && <p>اسم الدورة عند التسجيل: \{terms\.course_title\}<\/p>/);
});
