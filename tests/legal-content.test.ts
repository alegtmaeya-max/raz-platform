import assert from 'node:assert/strict';
import test from 'node:test';
import { LEGAL_PAGES, LEGAL_SLUGS, legalPageVisible, publishedLegalLinks } from '../src/lib/legal/content';

test('no legal text is invented: every section is pending until approved', () => {
  for (const slug of LEGAL_SLUGS) {
    const page = LEGAL_PAGES[slug];
    assert.equal(page.approved, false);
    assert.ok(page.sections.length > 0);
    for (const section of page.sections) assert.equal(section.body, null, `${slug}/${section.heading}`);
  }
});

test('pending pages are hidden publicly and visible only in explicit preview', () => {
  assert.equal(publishedLegalLinks({}).length, 0);
  assert.equal(legalPageVisible(LEGAL_PAGES.privacy, {}), false);
  assert.equal(legalPageVisible(LEGAL_PAGES.privacy, { RAZ_LEGAL_PREVIEW: 'true' }), true);
  assert.equal(publishedLegalLinks({ RAZ_LEGAL_PREVIEW: 'true' }).length, 3);
});
