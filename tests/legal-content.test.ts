import assert from 'node:assert/strict';
import test from 'node:test';
import { LEGAL_PAGES, LEGAL_SLUGS, legalPageVisible, publishedLegalLinks } from '../src/lib/legal/content';

test('the contact page invents no text: every section is pending until approved', () => {
  assert.deepEqual(LEGAL_SLUGS, ['contact']);
  const page = LEGAL_PAGES.contact;
  assert.equal(page.approved, false);
  assert.ok(page.sections.length > 0);
  for (const section of page.sections) assert.equal(section.body, null, section.heading);
});

test('the pending contact page is hidden publicly and visible only in explicit preview', () => {
  assert.equal(publishedLegalLinks({}).length, 0);
  assert.equal(legalPageVisible(LEGAL_PAGES.contact, {}), false);
  assert.equal(legalPageVisible(LEGAL_PAGES.contact, { RAZ_LEGAL_PREVIEW: 'true' }), true);
  assert.equal(publishedLegalLinks({ RAZ_LEGAL_PREVIEW: 'true' }).length, 1);
});
