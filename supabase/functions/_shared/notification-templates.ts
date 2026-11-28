// Plain Arabic email templates: text + simple RTL HTML. No images, no tracking pixels,
// no wrapped links. Pure functions so they run under Deno (Edge) and Node (tests).
export type NotificationKind = 'enrollment_confirmed' | 'session_reminder' | 'submission_reviewed' | 'certificate_issued' | 'support_replied';
export type RenderedEmail = { subject: string; text: string; html: string };
type Payload = Record<string, unknown>;

export function escapeHtml(value: string) {
  return value.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;').replace(/'/g, '&#39;');
}
const str = (value: unknown, max = 180) => (typeof value === 'string' ? value.replace(/[\r\n]+/g, ' ').trim().slice(0, max) : '');
const uuid = (value: unknown) => (typeof value === 'string' && /^[0-9a-f-]{36}$/i.test(value) ? value : '');
function when(value: unknown) {
  const date = new Date(typeof value === 'string' ? value : NaN);
  if (Number.isNaN(date.getTime())) return '';
  return new Intl.DateTimeFormat('ar-SA', { dateStyle: 'full', timeStyle: 'short', timeZone: 'Asia/Riyadh' }).format(date);
}

type Draft = { subject: string; lines: string[]; path: string; action: string };

function draft(kind: NotificationKind, payload: Payload): Draft | null {
  const course = str(payload.course_title);
  const offering = uuid(payload.offering_id);
  switch (kind) {
    case 'enrollment_confirmed':
      return { subject: `تم تأكيد تسجيلك في ${course || 'الدورة'}`, path: offering ? `/my-courses/${offering}` : '/my-courses', action: 'فتح دورتي',
        lines: [`تم تأكيد تسجيلك في دورة «${course}».`, when(payload.starts_at) ? `موعد البداية: ${when(payload.starts_at)}.` : '', 'ستجد المواد والجلسات في صفحة دورتك.'] };
    case 'session_reminder':
      return { subject: `تذكير: جلسة «${str(payload.session_title)}» خلال 24 ساعة`, path: offering ? `/my-courses/${offering}` : '/my-courses', action: 'فتح دورتي',
        lines: [`نذكّرك بجلسة «${str(payload.session_title)}» ضمن دورة «${course}».`, when(payload.starts_at) ? `الموعد: ${when(payload.starts_at)}.` : ''] };
    case 'submission_reviewed': {
      const revise = payload.decision === 'revise';
      return { subject: revise ? `مطلوب تعديل على واجبك «${str(payload.assignment_title)}»` : `تم تقييم واجبك «${str(payload.assignment_title)}»`,
        path: offering ? `/my-courses/${offering}` : '/my-courses', action: 'عرض التقييم',
        lines: [revise ? `راجع المدرب واجب «${str(payload.assignment_title)}» وطلب تعديله.` : `قيّم المدرب واجب «${str(payload.assignment_title)}».`, 'افتح دورتك لقراءة الملاحظات.'] };
    }
    case 'certificate_issued':
      return { subject: `صدرت شهادتك في ${course || 'الدورة'}`, path: '/my-courses/certificates', action: 'عرض الشهادة',
        lines: [`صدرت شهادتك في دورة «${course}».`, 'يمكنك عرضها وتنزيلها من صفحة الشهادات.'] };
    case 'support_replied':
      return { subject: 'ردّ فريق الدعم على رسالتك', path: uuid(payload.ticket_id) ? `/help/${uuid(payload.ticket_id)}` : '/help', action: 'قراءة الرد',
        lines: ['ردّ فريق الدعم على رسالتك.', 'افتح التذكرة لقراءة الرد.'] };
    default: return null;
  }
}

export function renderNotification(kind: string, payload: Payload, name: string | null, siteUrl: string, organization = 'مركز راز للتدريب'): RenderedEmail | null {
  const content = draft(kind as NotificationKind, payload ?? {});
  if (!content) return null;
  const origin = siteUrl.replace(/\/+$/, '');
  const link = `${origin}${content.path}`;
  const greeting = name ? `مرحبًا ${str(name, 80)}،` : 'مرحبًا،';
  const lines = content.lines.filter(Boolean);
  const text = [greeting, '', ...lines, '', `${content.action}: ${link}`, '', str(organization, 120) || 'مركز راز للتدريب'].join('\n');
  const html = `<!doctype html><html lang="ar" dir="rtl"><body style="margin:0;padding:16px;background:#ffffff;color:#16212b;font-family:Tahoma,Arial,sans-serif;line-height:1.8" dir="rtl">`
    + `<p>${escapeHtml(greeting)}</p>${lines.map(line => `<p>${escapeHtml(line)}</p>`).join('')}`
    + `<p><a href="${escapeHtml(link)}" style="color:#1a6a8e">${escapeHtml(content.action)}</a></p>`
    + `<p style="color:#5b6b78">${escapeHtml(str(organization, 120) || 'مركز راز للتدريب')}</p></body></html>`;
  return { subject: content.subject, text, html };
}
