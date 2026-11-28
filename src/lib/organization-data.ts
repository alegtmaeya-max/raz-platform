// Shared by server and client code; no server-only imports here.
export type Organization = { name: string; tagline: string; support_email: string; phone: string; address: string; working_hours: string; version: number };

export const DEFAULT_ORGANIZATION: Organization = { name: 'مركز راز للتدريب', tagline: 'تعلم. جرّب. أنجز.', support_email: '', phone: '', address: '', working_hours: '', version: 0 };

export function parseOrganization(value: unknown): Organization | null {
  if (!value || typeof value !== 'object') return null;
  const v = value as Record<string, unknown>;
  const text = (key: string, max: number) => typeof v[key] === 'string' && (v[key] as string).length <= max;
  if (!text('name', 120) || !(v.name as string).trim() || !text('tagline', 160) || !text('support_email', 254) || !text('phone', 30)
    || !text('address', 300) || !text('working_hours', 300) || typeof v.version !== 'number' || !Number.isSafeInteger(v.version)) return null;
  return { name: v.name as string, tagline: v.tagline as string, support_email: v.support_email as string, phone: v.phone as string,
    address: v.address as string, working_hours: v.working_hours as string, version: v.version };
}

// The header shows the name on two lines: everything but the last word, then the last word.
export function brandParts(name: string): { main: string; sub: string } {
  const words = name.trim().split(/\s+/);
  return words.length >= 3 ? { main: words.slice(0, -1).join(' '), sub: words.at(-1) as string } : { main: name.trim(), sub: '' };
}

export const telHref = (phone: string) => `tel:${phone.replace(/[^0-9+]/g, '')}`;
