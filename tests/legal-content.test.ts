import assert from 'node:assert/strict';
import test from 'node:test';
import { contactLinks, contactSections, contactVisible } from '../src/lib/legal/content';

const none = { support_email: '', phone: '', working_hours: '', address: '' };

test('/contact appears automatically once an email or a phone is entered, with no publishing step', () => {
  assert.equal(contactVisible(none), false);
  assert.equal(contactVisible({ ...none, working_hours: 'الأحد–الخميس', address: 'مكة' }), false, 'hours or address alone are not contact channels');
  assert.equal(contactVisible({ ...none, support_email: ' ' }), false);
  assert.equal(contactVisible({ ...none, support_email: 'info@example.test' }), true);
  assert.equal(contactVisible({ ...none, phone: '+966500000000' }), true);
  assert.deepEqual(contactLinks(none), []);
  assert.deepEqual(contactLinks({ ...none, phone: '+966500000000' }), [{ href: '/contact', label: 'تواصل معنا' }]);
});

test('the contact page lists only the details that were filled in, in a fixed order, and invents no text', () => {
  assert.deepEqual(contactSections(none), []);
  const sections = contactSections({ support_email: ' info@example.test ', phone: '', working_hours: 'الأحد–الخميس', address: '' });
  assert.deepEqual(sections, [{ heading: 'البريد الإلكتروني للدعم', text: 'info@example.test' }, { heading: 'ساعات العمل', text: 'الأحد–الخميس' }]);
});
