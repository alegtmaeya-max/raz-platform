import test from 'node:test';
import assert from 'node:assert/strict';
import { brandParts, DEFAULT_ORGANIZATION, parseOrganization, telHref } from '../src/lib/organization-data';
import { LEGAL_PAGES, withOrganizationDetails } from '../src/lib/legal/content';

test('organization payload is validated before the site uses it', () => {
  assert.deepEqual(parseOrganization({ ...DEFAULT_ORGANIZATION, version: 3 })?.version, 3);
  for (const bad of [null, 'x', {}, { ...DEFAULT_ORGANIZATION, name: ' ' }, { ...DEFAULT_ORGANIZATION, name: 5 }, { ...DEFAULT_ORGANIZATION, version: 1.5 }, { ...DEFAULT_ORGANIZATION, phone: 'x'.repeat(31) }])
    assert.equal(parseOrganization(bad), null);
});
test('brand name splits into two lines and phone becomes a tel link', () => {
  assert.deepEqual(brandParts('مركز راز للتدريب'), { main: 'مركز راز', sub: 'للتدريب' });
  assert.deepEqual(brandParts('راز'), { main: 'راز', sub: '' });
  assert.equal(telHref('+966 12 345-6789'), 'tel:+966123456789');
});
test('the contact page fills only the sections the administrators completed, others stay pending', () => {
  const page = withOrganizationDetails(LEGAL_PAGES.contact, { support_email: 'info@example.test', phone: '', working_hours: '', address: '' });
  assert.deepEqual(page.sections.find(s => s.heading === 'البريد الإلكتروني للدعم')?.body, ['info@example.test']);
  assert.equal(page.sections.find(s => s.heading === 'ساعات العمل')?.body, null);
  assert.equal(page.approved, false, 'visibility still needs the owner approval flag');
  assert.equal(withOrganizationDetails(LEGAL_PAGES.privacy, { support_email: 'a@b.c', phone: '', working_hours: '', address: '' }), LEGAL_PAGES.privacy);
});
