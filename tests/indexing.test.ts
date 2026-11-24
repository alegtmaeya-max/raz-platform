import assert from 'node:assert/strict';
import test from 'node:test';
import { indexingEnabled, siteOrigin } from '../src/lib/indexing';

test('indexing is off by default and only on for an explicit true', () => {
  assert.equal(indexingEnabled({}), false);
  assert.equal(indexingEnabled({ RAZ_INDEXING_ENABLED: '1' }), false);
  assert.equal(indexingEnabled({ RAZ_INDEXING_ENABLED: 'true' }), true);
});

test('site origin accepts only https origins', () => {
  assert.equal(siteOrigin({}), null);
  assert.equal(siteOrigin({ RAZ_SITE_URL: 'http://a.sa' }), null);
  assert.equal(siteOrigin({ RAZ_SITE_URL: 'not a url' }), null);
  assert.equal(siteOrigin({ RAZ_SITE_URL: 'https://a.sa/path' }), 'https://a.sa');
});
