import Link from 'next/link';
import type { ReactNode } from 'react';
import { formatRange } from '@/lib/format/range';
import { StatusBadge, trainingMoney } from './display';

const n = (value: number) => value.toLocaleString('ar-SA-u-nu-latn');

export type BatchSummaryProps = {
  offeringStatus: string;
  courseStatus: string;
  startsAt: string;
  endsAt: string;
  online: boolean;
  priceHalalas: number;
  capacity: number;
  occupied: number;
  sessionCount: number;
  trainerNames: string[];
  /** Set only while the batch can still be published: the publication requirements and the first one that is missing. */
  publication: { ready: boolean; complete: number; total: number; next: { label: string; href?: string } | null } | null;
  links: Array<{ href: string; label: string }>;
};

/**
 * One summary at the top of a batch: what it is, when, how full, who teaches and what is still missing.
 * It reads the same saved data as the page below it, and every gap points at the place that fixes it.
 */
export function BatchSummary(props: BatchSummaryProps) {
  const { capacity, occupied } = props;
  const percent = capacity > 0 ? Math.min(100, Math.round((occupied / capacity) * 100)) : 0;
  const left = Math.max(0, capacity - occupied);
  const published = props.offeringStatus === 'published';
  const gaps: ReactNode[] = [];
  if (published && props.trainerNames.length === 0) gaps.push(<li key="trainer">لا مدرب مسندًا إلى هذه الدفعة. أسنده من تبويب «الجلسات».</li>);
  if (published && props.sessionCount === 0) gaps.push(<li key="sessions">لا جلسات في الجدول. أضفها من تبويب «الجلسات».</li>);
  return <section className="batch-summary" aria-label="ملخص الدفعة">
    <dl className="batch-summary-facts">
      <div><dt>الحالة</dt><dd><StatusBadge status={props.offeringStatus} /><span className="batch-summary-quiet">الدورة: </span><StatusBadge status={props.courseStatus} /></dd></div>
      <div><dt>الموعد</dt><dd>{formatRange(props.startsAt, props.endsAt)}<span className="batch-summary-quiet">{props.online ? 'عن بُعد' : 'حضوري'}، {trainingMoney(props.priceHalalas)}</span></dd></div>
      <div><dt>المقاعد</dt><dd><span>{n(occupied)} مشغول من {n(capacity)}{capacity > 0 && ` (بقي ${n(left)})`}</span>
        {capacity > 0 && <span className="batch-summary-meter" role="img" aria-label={`الإشغال ${n(percent)}%`} data-hot={percent >= 85 ? 'true' : undefined}><span style={{ inlineSize: `${percent}%` }} /></span>}</dd></div>
      <div><dt>المدربون</dt><dd>{props.trainerNames.length ? props.trainerNames.join('، ') : <span className="batch-summary-warning">لم يُسند مدرب</span>}<span className="batch-summary-quiet">{props.sessionCount ? `${n(props.sessionCount)} جلسة` : 'بلا جلسات بعد'}</span></dd></div>
    </dl>
    {props.publication && <p className={`batch-summary-next${props.publication.ready ? ' ready' : ''}`}>
      {props.publication.ready
        ? <><strong>جاهزة للنشر</strong> اكتملت {n(props.publication.total)} من {n(props.publication.total)} متطلبات. <a href="#training-publication">الانتقال إلى زر النشر</a></>
        : <><strong>الخطوة التالية:</strong> {props.publication.next?.href ? <Link href={props.publication.next.href}>{props.publication.next.label}</Link> : props.publication.next?.label}
          <span className="batch-summary-quiet"> ({n(props.publication.complete)} من {n(props.publication.total)} متطلبات مكتملة)</span></>}
    </p>}
    {gaps.length > 0 && <ul className="batch-summary-gaps" role="note">{gaps}</ul>}
    {props.links.length > 0 && <p className="batch-summary-links">{props.links.map((link) => <Link key={link.href} href={link.href}>{link.label}</Link>)}</p>}
  </section>;
}
