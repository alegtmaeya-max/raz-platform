import Link from 'next/link';
import { publicationSummary, type PublicationCheck } from '@/lib/training/publication';

export function PublicationPanel({ title, description, checks, advice = [], children }: {
  title: string; description: string; checks: PublicationCheck[]; advice?: string[]; children: React.ReactNode;
}) {
  const summary = publicationSummary(checks);
  return <section id="training-publication" className="training-publication" data-ready={summary.ready} aria-label="نشر الدورة والدفعة" tabIndex={-1}>
    <div className="training-publication-heading"><div><span className="eyebrow">النشر</span><h2>{title}</h2><p>{description}</p></div><div className="training-publication-action">{children}</div></div>
    {summary.missing.length > 0 ? <div className="training-publication-missing"><h3>{summary.missing.length === 1 ? 'متطلب واحد يحتاج إلى استكمال قبل النشر' : `${summary.missing.length.toLocaleString('ar-SA-u-nu-latn')} متطلبات تحتاج إلى استكمال قبل النشر`}</h3>
      <ul>{summary.missing.map((check) => <li key={check.id}><div><strong>{check.label}</strong><p>{check.detail}</p></div><Link className="button secondary" href={check.href}>{check.actionLabel}</Link></li>)}</ul>
    </div> : <p className="training-publication-ready">البيانات المحفوظة مكتملة. اضغط زر النشر أعلاه لإظهارها للمتدربين.</p>}
    {advice.map((line) => <p key={line} className="notice" role="note">{line}</p>)}
    <p className="hint training-publication-note">احفظ تعديلاتك قبل النشر. يعيد النظام التحقق من الصلاحيات والمواعيد والبيانات عند تنفيذ النشر.</p>
  </section>;
}
