import { formatNumber } from '@/lib/format/plural';
import { formatPercent } from '@/lib/format/locale';
import type { CardData } from '@/lib/learner/dashboard';

function Row({ label, value, percent }: { label: string; value: string; percent: number | null }) {
  return <li className="learner-progress-row">
    <span className="learner-progress-label">{label}</span>
    <span className="learner-progress-value num">{value}</span>
    <span className="learner-progress-track" aria-hidden="true"><span style={{ inlineSize: `${percent ?? 0}%` }} /></span>
  </li>;
}

/** One composite progress block: attendance, assignments, quizzes. Every row says its number in words; the bar only repeats it. */
export function ProgressRows({ card }: { card: CardData }) {
  const { assignments: a, assessments: q } = card;
  return <ul className="learner-progress" aria-label="تقدمك في هذه الدورة">
    <Row label="الحضور" value={card.attendance_percent == null ? 'لم تبدأ الجلسات' : formatPercent(card.attendance_percent)} percent={card.attendance_percent} />
    {a.total > 0 && <Row label="الواجبات" value={`${formatNumber(a.done)} من ${formatNumber(a.total)}`} percent={(100 * a.done) / a.total} />}
    {q.total > 0 && <Row label="الاختبارات" value={`${formatNumber(q.done)} من ${formatNumber(q.total)}`} percent={(100 * q.done) / q.total} />}
  </ul>;
}
