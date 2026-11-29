import test from 'node:test';
import assert from 'node:assert/strict';
import { brandParts, DEFAULT_ORGANIZATION, parseOrganization, telHref } from '../src/lib/organization-data';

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
