import assert from 'node:assert/strict';
import test from 'node:test';
import {
  assertSafeDeploymentTarget,
  QA_PREVIEW_BRANCH,
  QA_SUPABASE_URL,
  RELEASE_INTEGRATION_BRANCH,
} from '../src/lib/deployment-target';

test('guards the release integration preview like the QA branch', () => {
  assert.doesNotThrow(() =>
    assertSafeDeploymentTarget({ commitRef: RELEASE_INTEGRATION_BRANCH, supabaseUrl: QA_SUPABASE_URL }),
  );
  assert.throws(
    () =>
      assertSafeDeploymentTarget({
        commitRef: RELEASE_INTEGRATION_BRANCH,
        supabaseUrl: 'https://yyksxbfzjhmkdejnpgeq.supabase.co',
      }),
    /refusing to build against another database/,
  );
  assert.throws(() => assertSafeDeploymentTarget({ commitRef: RELEASE_INTEGRATION_BRANCH }), /missing or invalid/);
});

test('does not constrain non-QA branches', () => {
  assert.doesNotThrow(() =>
    assertSafeDeploymentTarget({
      commitRef: 'codex/m2-training-management',
      supabaseUrl: 'https://yyksxbfzjhmkdejnpgeq.supabase.co',
    }),
  );
});

test('accepts the approved Supabase QA project', () => {
  assert.doesNotThrow(() =>
    assertSafeDeploymentTarget({
      commitRef: QA_PREVIEW_BRANCH,
      supabaseUrl: `${QA_SUPABASE_URL}/`,
    }),
  );
});

test('rejects the development project on the QA branch', () => {
  assert.throws(
    () =>
      assertSafeDeploymentTarget({
        commitRef: QA_PREVIEW_BRANCH,
        supabaseUrl: 'https://yyksxbfzjhmkdejnpgeq.supabase.co',
      }),
    /refusing to build against another database/,
  );
});

test('rejects a missing or invalid QA URL', () => {
  assert.throws(
    () => assertSafeDeploymentTarget({ commitRef: QA_PREVIEW_BRANCH }),
    /missing or invalid/,
  );
  assert.throws(
    () => assertSafeDeploymentTarget({ commitRef: QA_PREVIEW_BRANCH, supabaseUrl: 'not-a-url' }),
    /missing or invalid/,
  );
});

test('rejects deceptive hosts and URL suffixes', () => {
  assert.throws(() =>
    assertSafeDeploymentTarget({
      commitRef: QA_PREVIEW_BRANCH,
      supabaseUrl: 'https://vnfhcqqadwwusesrqjwi.supabase.co.evil.example',
    }),
  );
  assert.throws(() =>
    assertSafeDeploymentTarget({
      commitRef: QA_PREVIEW_BRANCH,
      supabaseUrl: `${QA_SUPABASE_URL}/rest/v1`,
    }),
  );
});
