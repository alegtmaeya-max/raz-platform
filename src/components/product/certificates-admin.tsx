import { requireStaff } from '@/lib/access/server';
import { count } from '@/lib/format/plural';
import { formatMakkahDate } from '@/lib/catalog-data';
import { issueCertificate, revokeCertificate } from '@/lib/product/certificate-actions';
import { attendancePercent, formatCertificateCode, isCandidateList, type CertificateCandidate } from '@/lib/product/certificates';
import { ActionForm } from './action-form';
import './product.css';

function blockers(row: CertificateCandidate): string[] {
  const e = row.eligibility, out: string[] = [];
  if (!e.offering_ended) out.push('الدفعة لم تنتهِ بعد');
  if (e.session_count === 0) out.push('لا توجد جلسات نشطة');
  else if (e.recorded_sessions < e.session_count) out.push(`حضور غير مسجل لـ ${e.session_count - e.recorded_sessions} من ${count(e.session_count, 'session')}`);
  if (e.stale_sessions > 0) out.push('حضور يحتاج مراجعة بعد تعديل جلسة');
  if (e.session_count > 0 && !e.meets_attendance && e.stale_sessions === 0) out.push('نسبة الحضور أقل من الحد المعتمد');
  if (e.rule?.require_assessments && e.meets_assessments === false) out.push(`اختبارات لم تُجتز: ${(e.assessments_total ?? 0) - (e.assessments_passed ?? 0)} من ${e.assessments_total ?? 0}`);
  if (e.rule?.require_assignments && e.meets_assignments === false) out.push(`تكاليف غير معتمدة: ${(e.assignments_total ?? 0) - (e.assignments_passed ?? 0)} من ${e.assignments_total ?? 0}`);
  return out;
}

function activities(row: CertificateCandidate) {
  const e = row.eligibility, parts: string[] = [];
  if (e.assessments_total) parts.push(`اختبارات ${e.assessments_passed ?? 0}/${e.assessments_total}`);
  if (e.assignments_total) parts.push(`تكاليف ${e.assignments_passed ?? 0}/${e.assignments_total}`);
  if (!parts.length) return <span className="hint">لا توجد</span>;
  const required = [e.rule?.require_assessments && 'الاختبارات', e.rule?.require_assignments && 'التكاليف'].filter(Boolean);
  return <>{parts.map((p) => <span key={p}>{p}<br /></span>)}<small>{required.length ? `مطلوب: ${required.join(' و')}` : 'غير مطلوبة في القاعدة'}</small></>;
}

export async function CertificatesAdmin({ offering }: { offering: string }) {
  const { db } = await requireStaff('certificates.issue');
  const { data, error } = await db.rpc('certificate_candidates', { target_offering: offering });
  if (error || !isCandidateList(data)) throw new Error('Certificate candidates unavailable');
  return <section className="panel" aria-labelledby="certificates-heading">
    <h2 id="certificates-heading">الشهادات</h2>
    <p className="hint">الأهلية تُحسب في الخادم من مدد الحضور الخام والقاعدة السارية على الدفعة. راجع بقية متطلبات الإتمام النصية قبل الإصدار، واكتب سببًا يُحفظ في سجل التدقيق.</p>
    {data.length ? <div className="product-table-wrap" tabIndex={0} role="region" aria-label="جدول، مرّر أفقيًا لرؤية بقية الأعمدة"><table className="product-table">
      <thead><tr><th scope="col">المتدرب</th><th scope="col">الحضور</th><th scope="col">الاختبارات والتكاليف</th><th scope="col">الأهلية</th><th scope="col">الشهادة</th></tr></thead>
      <tbody>{data.map(row => {
        const issued = row.certificates.find(c => c.status === 'issued');
        const reasons = blockers(row);
        return <tr key={row.enrollment_id}>
          <td>{row.full_name || 'اسم غير مسجل'}</td>
          <td>{attendancePercent(Number(row.eligibility.attended_seconds), Number(row.eligibility.scheduled_seconds))}
            {row.eligibility.attendance_threshold_bps !== null && <small> (الحد {row.eligibility.attendance_threshold_bps / 100}%)</small>}</td>
          <td>{activities(row)}</td>
          <td>{row.eligibility.eligible ? 'مستوفٍ' : <ul>{reasons.map(r => <li key={r}>{r}</li>)}</ul>}</td>
          <td>
            {issued ? <>
              <p>صادرة {formatMakkahDate(issued.issued_at, true)}<br />{issued.certificate_number && <><code dir="ltr">{issued.certificate_number}</code><br /></>}<code dir="ltr">{formatCertificateCode(issued.verification_code)}</code></p>
              <details><summary>إلغاء الشهادة</summary>
                <ActionForm action={revokeCertificate} label="إلغاء الشهادة" confirm={{ title: 'إلغاء الشهادة؟', lead: 'ستظهر الشهادة ملغاة لكل من يتحقق منها من صفحة التحقق العامة.',
                  effects: ['يبقى الإلغاء في سجل التدقيق.'], confirmLabel: 'إلغاء الشهادة' }}>
                  <input type="hidden" name="offering_id" value={offering} /><input type="hidden" name="certificate_id" value={issued.id} /><input type="hidden" name="confirm" value="on" />
                </ActionForm>
              </details>
            </> : row.eligibility.eligible ?
              <ActionForm action={issueCertificate} label="إصدار الشهادة" confirm={{ title: 'إصدار الشهادة؟', lead: 'ستصدر الشهادة للمتدرب برقم ورمز تحقق عامين، ويستطيع أي شخص التحقق منها.', confirmLabel: 'إصدار الشهادة', tone: 'primary' }}>
                <input type="hidden" name="offering_id" value={offering} /><input type="hidden" name="enrollment_id" value={row.enrollment_id} />
              </ActionForm> : <span>غير متاحة بعد</span>}
            {row.certificates.some(c => c.status === 'revoked') && <p className="hint">يوجد في السجل {count(row.certificates.filter(c => c.status === 'revoked').length, 'certificate')} ملغاة.</p>}
          </td>
        </tr>;
      })}</tbody>
    </table></div> : <p>لا يوجد متدربون مؤكدون في هذه الدفعة.</p>}
  </section>;
}
