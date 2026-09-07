import Link from 'next/link';
import { STATUS_LABELS } from '@/lib/training/types';

export function StatusBadge({ status }: { status: string }) {
  return <span className={`training-status training-status-${status}`}>{STATUS_LABELS[status as keyof typeof STATUS_LABELS] ?? status}</span>;
}
export function ActiveBadge({ active }: { active: boolean }) {
  return <span className={`training-status training-status-${active ? 'published' : 'archived'}`}>{active ? 'مفعّل' : 'غير مفعّل'}</span>;
}
export function TrainingHeading({ title, description, back }: { title: string; description: string; back?: { href: string; label: string } }) {
  return <div className="page-heading">{back && <Link className="training-back" href={back.href}>{back.label}</Link>}<span className="eyebrow">إدارة التدريب</span><h1>{title}</h1><p>{description}</p></div>;
}
export function EmptyTraining({ title, description, href, linkLabel }: { title: string; description: string; href?: string; linkLabel?: string }) {
  return <div className="empty training-empty"><h2>{title}</h2><p>{description}</p>{href && <Link href={href} className="button secondary">{linkLabel}</Link>}</div>;
}
export function makkahDate(value: string) {
  return new Intl.DateTimeFormat('ar-SA', { dateStyle: 'medium', timeStyle: 'short', timeZone: 'Asia/Riyadh', calendar: 'gregory' }).format(new Date(value));
}
export function trainingMoney(halalas: number) {
  return halalas === 0 ? 'مجانية' : new Intl.NumberFormat('ar-SA', { style: 'currency', currency: 'SAR' }).format(halalas / 100);
}
