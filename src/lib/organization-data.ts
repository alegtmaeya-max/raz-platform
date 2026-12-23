// Shared by server and client code; no server-only imports here.
export type Organization = { name: string; tagline: string; support_email: string; phone: string; address: string; working_hours: string;
  commercial_register: string; tax_number: string; training_license: string; version: number };

export const DEFAULT_ORGANIZATION: Organization = { name: 'مركز راز للتدريب', tagline: 'تعلم. جرّب. أنجز.', support_email: '', phone: '', address: '', working_hours: '', commercial_register: '', tax_number: '', training_license: '', version: 0 };

export function parseOrganization(value: unknown): Organization | null {
  if (!value || typeof value !== 'object') return null;
  const v = value as Record<string, unknown>;
  const text = (key: string, max: number) => typeof v[key] === 'string' && (v[key] as string).length <= max;
  if (!text('name', 120) || !(v.name as string).trim() || !text('tagline', 160) || !text('support_email', 254) || !text('phone', 30)
    || !text('address', 300) || !text('working_hours', 300) || typeof v.version !== 'number' || !Number.isSafeInteger(v.version)) return null;
  // Absent in a payload cached before the identifiers existed.
  const optional = (key: string, max: number) => text(key, max) ? v[key] as string : '';
  return { name: v.name as string, tagline: v.tagline as string, support_email: v.support_email as string, phone: v.phone as string,
    address: v.address as string, working_hours: v.working_hours as string,
    commercial_register: optional('commercial_register', 20), tax_number: optional('tax_number', 20), training_license: optional('training_license', 60), version: v.version };
}

// The header shows the name on two lines: everything but the last word, then the last word.
export function brandParts(name: string): { main: string; sub: string } {
  const words = name.trim().split(/\s+/);
  return words.length >= 3 ? { main: words.slice(0, -1).join(' '), sub: words.at(-1) as string } : { main: name.trim(), sub: '' };
}

export const telHref = (phone: string) => `tel:${phone.replace(/[^0-9+]/g, '')}`;

/** The legal identifiers shown in the footer: only the ones that were entered. */
export function businessLines(org: Pick<Organization, 'commercial_register' | 'tax_number' | 'training_license'>): { label: string; value: string }[] {
  return [
    { label: 'السجل التجاري', value: org.commercial_register },
    { label: 'الرقم الضريبي', value: org.tax_number },
    { label: 'ترخيص التدريب', value: org.training_license },
  ].map(line => ({ ...line, value: line.value.trim() })).filter(line => line.value);
}
