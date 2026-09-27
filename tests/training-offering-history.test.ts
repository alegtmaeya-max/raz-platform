import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

test('enrolled learner sees the immutable course title captured with accepted terms', () => {
  const component = readFileSync(new URL('../src/components/training-shared/offering-overview.tsx', import.meta.url), 'utf8');
  const types = readFileSync(new URL('../src/lib/training/types.ts', import.meta.url), 'utf8');

  assert.match(types, /terms: \{ course_title: string;/);
  assert.match(component, /enrollment && <p>اسم الدورة عند التسجيل: \{terms\.course_title\}<\/p>/);
});

test('learner enrollment list reads the accepted course title with a legacy fallback', () => {
  const migration = readFileSync(new URL('../supabase/migrations/20260927000723_enrollment_history_course_title.sql', import.meta.url), 'utf8');

  assert.match(migration, /left join private\.offering_terms_versions accepted on accepted\.id=e\.accepted_terms_version_id/);
  assert.match(migration, /'course_title',coalesce\(nullif\(accepted\.terms->>'course_title',''\),c\.title\)/);
  assert.match(migration, /where e\.learner_id=auth\.uid\(\)/);
});
