// The /contact page has no text of its own: it shows what administrators entered under "بيانات الجهة".
// It is public as soon as an email or a phone number exists there, and 404 otherwise. No publishing step.
export type ContactDetails = { support_email: string; phone: string; working_hours: string; address: string };
export type ContactSection = { heading: string; text: string };

export const CONTACT_TITLE = 'تواصل معنا';
export const CONTACT_SUMMARY = 'قنوات الدعم وساعات العمل.';

export function contactVisible(org: ContactDetails): boolean {
  return Boolean(org.support_email.trim() || org.phone.trim());
}

/** Only the details that were filled in, in a fixed order. */
export function contactSections(org: ContactDetails): ContactSection[] {
  return [
    { heading: 'البريد الإلكتروني للدعم', text: org.support_email },
    { heading: 'الجوال أو واتساب', text: org.phone },
    { heading: 'ساعات العمل', text: org.working_hours },
    { heading: 'العنوان', text: org.address },
  ].map(section => ({ ...section, text: section.text.trim() })).filter(section => section.text);
}

export function contactLinks(org: ContactDetails) {
  return contactVisible(org) ? [{ href: '/contact', label: CONTACT_TITLE }] : [];
}
