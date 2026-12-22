import Link from 'next/link';
import { formatDateTime } from '@/lib/format/locale';
import { nextSession, whenLabel, type SessionTime } from '@/lib/training/trainer-view';

/** Under the batch title: the next session and the three places a trainer goes from here. Anchors point at sections already on the page. */
export function TrainerActionBar({ offeringId, sessions, product }: { offeringId: string; sessions: SessionTime[]; product: boolean }) {
  const now = new Date();
  const next = nextSession(sessions, now);
  return <section className="trainer-actions" aria-label="ما تحتاجه الآن">
    <div className="trainer-next">
      <span className="trainer-next-label">الجلسة القادمة</span>
      {next ? <>
        <strong>{next.session.title}</strong>
        <span className="trainer-next-when"><b>{whenLabel(next.session.starts_at, now, next.inProgress)}</b> · {formatDateTime(new Date(next.session.starts_at))}</span>
      </> : <strong>لا توجد جلسات قادمة</strong>}
    </div>
    {product && <nav className="trainer-links" aria-label="اختصارات الدفعة">
      <a className="button" href="#deliveries-heading">الجلسات والحضور</a>
      <a className="button secondary" href="#roster-heading">المتدربون</a>
      <Link className="button secondary" href={`/trainer/learning/${offeringId}`}>المواد والاختبارات</Link>
    </nav>}
  </section>;
}
