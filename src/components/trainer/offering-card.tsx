import Link from 'next/link';
import { formatRange } from '@/lib/format/range';
import { STATUS_LABELS } from '@/lib/training/types';
import type { TrainerOffering } from '@/lib/training/trainer-view';

/** One assigned batch: the course, when it runs and one clear way in. The whole card is the tap target on a phone. */
export function TrainerOfferingCard({ row, tone }: { row: TrainerOffering; tone: 'live' | 'upcoming' | 'past' }) {
  return <article className={`trainer-card trainer-card-${tone}`}>
    <div className="trainer-card-head"><h3>{row.course_title}</h3><span className="trainer-card-status">{tone === 'live' ? 'جارية' : STATUS_LABELS[row.status]}</span></div>
    <p className="trainer-card-dates">{formatRange(row.starts_at, row.ends_at)}</p>
    <Link className="button trainer-card-action" href={`/trainer/offerings/${row.id}`}>فتح الدفعة<span className="visually-hidden"> — {row.course_title}</span></Link>
  </article>;
}
