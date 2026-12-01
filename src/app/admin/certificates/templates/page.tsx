import Link from 'next/link';
import { notFound } from 'next/navigation';
import { requireStaff } from '@/lib/access/server';
import { formatMakkahDate } from '@/lib/catalog-data';
import { UUID_PATTERN } from '@/lib/training/validation';
import { productModulesEnabled } from '@/lib/product/config';
import { isCertificateFilters } from '@/lib/product/certificate-admin';
import { BUILT_IN_TEMPLATE, isAssetList, isTemplateRead, isTemplatesOverview } from '@/lib/product/certificate-template';
import { CertificateHelp, CertificateTabs } from '@/components/product/certificate-admin-parts';
import { CertificateTemplateEditor } from '@/components/product/certificate-template-editor';
import '@/components/product/certificate.css';
import '@/components/users/user-admin.css';
export const metadata = { title: 'قوالب الشهادات' };
export const dynamic = 'force-dynamic';

const STATUS = { draft: 'مسودة', approved: 'معتمد' } as const;

export default async function CertificateTemplatesPage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  if (!productModulesEnabled()) notFound();
  const { db } = await requireStaff('certificates.issue');
  const raw = (await searchParams).course;
  const course = typeof raw === 'string' && UUID_PATTERN.test(raw) ? raw : '';
  const [read, overview, assets, filters] = await Promise.all([
    db.rpc('certificate_template_read', { target_course: course || null }), db.rpc('certificate_templates_overview'),
    db.rpc('certificate_assets_list'), db.rpc('certificate_filters'),
  ]);
  if (read.error?.code === '22023') notFound();
  if (read.error || !isTemplateRead(read.data) || overview.error || !isTemplatesOverview(overview.data)
    || assets.error || !isAssetList(assets.data) || filters.error || !isCertificateFilters(filters.data)) throw new Error('Templates could not be loaded');
  const template = read.data, summary = overview.data;
  const courseTitle = course ? filters.data.courses.find((c) => c.id === course)?.title ?? null : null;
  const initial = template.latest?.content ?? (course ? template.default_in_force?.content : null) ?? BUILT_IN_TEMPLATE;
  const number = (n: number) => n.toLocaleString('ar-SA');
  const inForce = template.in_force
    ? `النسخة المعتمدة الآن: ${number(template.in_force.version)} (${formatMakkahDate(template.in_force.created_at)})`
    : course ? (template.default_in_force ? `لا قالب خاص بهذه الدورة؛ يُستعمل القالب الافتراضي (النسخة ${number(template.default_in_force.version)}).` : 'لا قالب معتمد؛ تصدر الشهادات بالنموذج الداخلي المؤقت.')
      : 'لا قالب افتراضي معتمد بعد؛ تصدر الشهادات بالنموذج الداخلي المؤقت.';
  const now = new Date(), later = new Date(now.getTime() + 2 * 86_400_000);
  return <>
    <div className="page-heading"><span className="eyebrow">التدريب</span><h1>قوالب الشهادات</h1>
      <p>قالب افتراضي لكل الدورات، ويمكن تخصيص قالب لدورة بعينها. كل حفظ ينشئ نسخة جديدة لا تتغير، وكل شهادة صادرة تحتفظ بالقالب الذي صدرت به.</p></div>
    <CertificateTabs current="templates" />
    <CertificateHelp />
    <form className="panel user-filters" action="/admin/certificates/templates" method="get">
      <div><label htmlFor="tpl-course">القالب الذي تعدّله</label><select id="tpl-course" name="course" defaultValue={course}>
        <option value="">القالب الافتراضي (لكل الدورات)</option>{filters.data.courses.map((c) => <option key={c.id} value={c.id}>{c.title}</option>)}</select></div>
      <button className="button" type="submit">فتح</button>
    </form>
    <p className="panel" role="status"><strong>{courseTitle ? `قالب دورة «${courseTitle}»` : 'القالب الافتراضي'}</strong><br />{inForce}
      {course && !template.latest && template.default_in_force && <><br />الحقول أدناه منقولة من القالب الافتراضي؛ احفظها لتصير قالبًا خاصًا بالدورة.</>}</p>
    <CertificateTemplateEditor key={`${course}:${template.latest?.id ?? 'new'}`} course={course} courseTitle={courseTitle} initial={initial} assets={assets.data}
      startsAt={now.toISOString()} endsAt={later.toISOString()} issuedAt={now.toISOString()} />
    {template.history.length > 0 && <section className="panel" aria-labelledby="tpl-history"><h2 id="tpl-history">نسخ هذا القالب</h2>
      <ol>{template.history.map((h) => <li key={h.id}><strong>النسخة {number(h.version)}</strong> · {STATUS[h.status]} · {formatMakkahDate(h.created_at, true)}
        {h.created_by_name && <> · {h.created_by_name}</>}<br /><small>{h.note}</small></li>)}</ol></section>}
    <section className="panel" aria-labelledby="tpl-courses"><h2 id="tpl-courses">الدورات التي لها قالب خاص</h2>
      {summary.courses.length ? <ul>{summary.courses.map((c) => <li key={c.course_id}><Link href={`/admin/certificates/templates?course=${c.course_id}`}>{c.title}</Link>
        {' '}· النسخة {number(c.version)} ({STATUS[c.status]}){!c.approved && ' · لا نسخة معتمدة بعد'}</li>)}</ul> : <p className="hint">لا توجد دورة بقالب خاص؛ كل الدورات تستعمل القالب الافتراضي.</p>}</section>
  </>;
}
