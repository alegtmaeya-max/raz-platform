import Link from 'next/link';
import { notFound } from 'next/navigation';
import { requireStaff } from '@/lib/access/server';
import { formatMakkahDate } from '@/lib/catalog-data';
import { productModulesEnabled } from '@/lib/product/config';
import { isCertificateFilters } from '@/lib/product/certificate-admin';
import { saveCertificateRule } from '@/lib/product/certificate-rule-actions';
import { BUILT_IN_RULE, bpsToPercent, describeRule, isRulesOverview, parseRuleTarget, ruleTargetValue, type RuleTarget } from '@/lib/product/certificate-rules';
import { ActionForm } from '@/components/product/action-form';
import { CertificateHelp, CertificateTabs } from '@/components/product/certificate-admin-parts';
import '@/components/product/certificate.css';
import '@/components/users/user-admin.css';
export const metadata = { title: 'قواعد أهلية الشهادات' };
export const dynamic = 'force-dynamic';

export default async function CertificateRulesPage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  if (!productModulesEnabled()) notFound();
  const { db } = await requireStaff('certificates.issue');
  const raw = (await searchParams).target;
  const target: RuleTarget = parseRuleTarget(typeof raw === 'string' ? raw : '') ?? { scope: 'default', id: '' };
  const [rules, filters] = await Promise.all([db.rpc('certificate_rules_read'), db.rpc('certificate_filters')]);
  if (rules.error || !isRulesOverview(rules.data) || filters.error || !isCertificateFilters(filters.data)) throw new Error('Rules could not be loaded');
  const overview = rules.data, { courses, offerings } = filters.data;
  const courseTitle = (id: string) => courses.find((c) => c.id === id)?.title ?? 'دورة';
  const offeringLabel = (o: { course_id: string; starts_at: string }) => `${courseTitle(o.course_id)} — ${formatMakkahDate(o.starts_at)}`;
  const number = (n: number) => n.toLocaleString('ar-SA');

  const offeringInfo = target.scope === 'offering' ? offerings.find((o) => o.id === target.id) : undefined;
  const courseId = target.scope === 'course' ? target.id : offeringInfo?.course_id ?? '';
  if (target.scope === 'offering' && !offeringInfo) notFound();
  if (target.scope === 'course' && !courses.some((c) => c.id === target.id)) notFound();
  const own = target.scope === 'offering' ? overview.offerings.find((o) => o.offering_id === target.id)
    : target.scope === 'course' ? overview.courses.find((c) => c.course_id === target.id) : overview.default;
  const parent = target.scope === 'offering' ? overview.courses.find((c) => c.course_id === courseId) ?? overview.default : overview.default;
  const initial = own ?? parent ?? { ...BUILT_IN_RULE };
  const heading = target.scope === 'default' ? 'القاعدة الافتراضية (لكل الدورات)' : target.scope === 'course' ? `قاعدة دورة «${courseTitle(target.id)}»` : `قاعدة دفعة «${offeringLabel(offeringInfo!)}»`;
  const status = own ? `النسخة الحالية ${number(own.version)}: ${describeRule(own)}.`
    : `لا قاعدة محفوظة هنا؛ يُطبَّق: ${describeRule(parent ?? { ...BUILT_IN_RULE })}${parent ? '' : ' (القاعدة الداخلية)'}.`;

  return <>
    <div className="page-heading"><span className="eyebrow">التدريب</span><h1>قواعد أهلية الشهادات</h1>
      <p>تحدد ما يلزم ليكون المتدرب مؤهلًا للشهادة. الأخص يغلب: قاعدة الدفعة، ثم قاعدة الدورة، ثم القاعدة الافتراضية. كل حفظ ينشئ نسخة جديدة لا تتغير.</p></div>
    <CertificateTabs current="rules" />
    <CertificateHelp />
    <form className="panel user-filters" action="/admin/certificates/rules" method="get">
      <div><label htmlFor="rule-target">القاعدة التي تعدّلها</label>
        <select id="rule-target" name="target" defaultValue={ruleTargetValue(target)}>
          <option value="default">القاعدة الافتراضية (لكل الدورات)</option>
          <optgroup label="دورة">{courses.map((c) => <option key={c.id} value={`course:${c.id}`}>{c.title}</option>)}</optgroup>
          <optgroup label="دفعة">{offerings.map((o) => <option key={o.id} value={`offering:${o.id}`}>{offeringLabel(o)}</option>)}</optgroup>
        </select></div>
      <button className="button" type="submit">فتح</button>
    </form>
    <section className="panel" aria-labelledby="rule-edit">
      <h2 id="rule-edit">{heading}</h2>
      <p role="status">{status}</p>
      <ActionForm action={saveCertificateRule} label="حفظ كنسخة جديدة">
        <input type="hidden" name="target" value={ruleTargetValue(target)} />
        <label>أقل نسبة حضور (٪)
          <input type="number" name="min_attendance" required min={50} max={100} step="0.01" inputMode="decimal" defaultValue={bpsToPercent(initial.min_attendance_bps)} /></label>
        <p className="hint">لا تقل عن 50٪. إن كان الحد الذي وافق عليه المتدرب عند التسجيل أعلى من هذه النسبة فالأعلى هو المعتمد، فلا تُسهّل القاعدة شرطًا وُعد به المتدرب.</p>
        <label><input type="checkbox" name="require_assessments" defaultChecked={initial.require_assessments} /> يجب اجتياز كل اختبارات الدفعة</label>
        <label><input type="checkbox" name="require_assignments" defaultChecked={initial.require_assignments} /> يجب اعتماد كل تكاليف الدفعة بدرجة النجاح أو أعلى</label>
        <label>سبب التعديل<textarea name="reason" required minLength={3} maxLength={500} defaultValue="" /></label>
      </ActionForm>
      <p className="hint">تُطبَّق القاعدة الجديدة على من لم تصدر شهادته بعد. الشهادات الصادرة تحتفظ بما صدرت به ولا تتغير؛ ومن أُلغيت شهادته تُراجَع أهليته بالقاعدة السارية عند إصدار شهادة جديدة.</p>
    </section>
    <section className="panel" aria-labelledby="rules-saved"><h2 id="rules-saved">القواعد المحفوظة</h2>
      <ul>
        <li><Link href="/admin/certificates/rules">القاعدة الافتراضية</Link>: {overview.default ? `النسخة ${number(overview.default.version)} — ${describeRule(overview.default)}` : `لا قاعدة محفوظة؛ تُطبَّق القاعدة الداخلية (${describeRule(overview.built_in)})`}</li>
        {overview.courses.map((c) => <li key={c.course_id}><Link href={`/admin/certificates/rules?target=course:${c.course_id}`}>{c.title}</Link>: النسخة {number(c.version)} — {describeRule(c)}</li>)}
        {overview.offerings.map((o) => <li key={o.offering_id}><Link href={`/admin/certificates/rules?target=offering:${o.offering_id}`}>{o.title} — {formatMakkahDate(o.starts_at)}</Link>: النسخة {number(o.version)} — {describeRule(o)}</li>)}
      </ul>
      {!overview.courses.length && !overview.offerings.length && <p className="hint">لا توجد دورة أو دفعة بقاعدة خاصة؛ الكل يستعمل القاعدة الافتراضية.</p>}
    </section>
  </>;
}
