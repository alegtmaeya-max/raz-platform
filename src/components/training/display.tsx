import Link from 'next/link';
import { STATUS_LABELS } from '@/lib/training/types';
import { formatDateTime } from '@/lib/format/locale';

export function StatusBadge({ status }: { status: string }) {
  return <span className={`training-status training-status-${status}`}>{STATUS_LABELS[status as keyof typeof STATUS_LABELS] ?? status}</span>;
}
export function ActiveBadge({ active }: { active: boolean }) {
  return <span className={`training-status training-status-${active ? 'published' : 'archived'}`}>{active ? 'مفعّل' : 'غير مفعّل'}</span>;
}
export function TrainingHeading({ title, description, back, action }: { title: string; description: string; back?: { href: string; label: string }; action?: { href: string; label: string } }) {
  return <header className="training-heading">{back && <nav className="training-breadcrumbs" aria-label="مسار الصفحة"><Link href="/admin/training/courses">الدورات</Link>{back.href !== '/admin/training/courses' && <><span aria-hidden="true">/</span><Link href={back.href}>{back.label}</Link></>}</nav>}<div className="training-heading-row"><div><span className="eyebrow">مساحة التدريب</span><h1>{title}</h1><p>{description}</p></div>{action && <Link className="button" href={action.href}><span aria-hidden="true">＋</span>{action.label}</Link>}</div></header>;
}
export function EmptyTraining({ title, description, href, linkLabel, primary = false }: { title: string; description: string; href?: string; linkLabel?: string; primary?: boolean }) {
  return <div className="empty training-empty"><h2>{title}</h2><p>{description}</p>{href && <Link href={href} className={primary ? 'button' : 'button secondary'}>{linkLabel}</Link>}</div>;
}
export function makkahDate(value: string) {
  return formatDateTime(value);
}
export function trainingMoney(halalas: number) {
  return halalas === 0 ? 'مجانية' : new Intl.NumberFormat('ar-SA-u-nu-latn', { style: 'currency', currency: 'SAR' }).format(halalas / 100);
}

export function ReadinessList({ checks }: { checks: Array<{ text: string; ready: boolean; href?: string }> }) {
  const complete = checks.filter((check) => check.ready).length;
  return <div className="training-readiness"><div className="training-section-heading"><h3>جاهزية النشر</h3><span className="training-readiness-count">{complete.toLocaleString('ar-SA-u-nu-latn')} / {checks.length.toLocaleString('ar-SA-u-nu-latn')} مكتمل</span></div><div className="training-readiness-track" aria-hidden="true"><span style={{ width: `${complete / Math.max(1, checks.length) * 100}%` }} /></div><ul className="training-checks">{checks.map((check) => <li key={check.text} data-ready={check.ready}><span aria-hidden="true">{check.ready ? '✓' : '○'}</span><span>{check.text}</span>{!check.ready && check.href ? <Link href={check.href} aria-label={`استكمال ${check.text}`}>استكمال</Link> : <span className="hint">{check.ready ? 'مكتمل' : 'مطلوب'}</span>}</li>)}</ul></div>;
}
