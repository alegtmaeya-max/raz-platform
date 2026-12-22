import Link from 'next/link';
import { formatMakkahDate } from '@/lib/catalog-data';
import { activityRoot, type ActivityPortal } from '@/lib/product/activity-types';
import { arrangeRows, numberAr, passLabel, percentAr, SORTS, STATUS_FILTERS, STATUS_LABELS, type ActivityResults, type LearningMatrix, type SortKey } from '@/lib/product/results';

const Card = ({ label, value, note }: { label: string; value: string; note?: string }) =>
  <div className="product-stat"><dt>{label}</dt><dd>{value}</dd>{note && <dd className="product-stat-note"><small>{note}</small></dd>}</div>;

/** Summary cards, the filter/sort controls (a plain GET form: works without scripts) and the learner table of one activity. */
export function ResultsView({ offering, results, portal, sort, status, extraParams = {} }: {
  offering: string; results: ActivityResults; portal: ActivityPortal; sort: SortKey; status: string; extraParams?: Record<string, string>;
}) {
  const root = activityRoot(offering, portal), s = results.summary, kind = results.kind;
  const exportHref = `${root}/export/${kind}/${results.id}`;
  const rows = arrangeRows(results.rows, sort, status);
  const reviewHref = (id?: string) => kind === 'assignment' && id ? `${root}/assignments/${results.id}?submission=${id}` : '';
  return <section className="panel product-shell" aria-label={`نتائج ${results.title}`}>
    <div className="product-panel-heading"><div><h2>النتائج</h2><p className="hint">أرقام المتدربين المسجلين الآن في الدفعة. تُحدَّث عند فتح الصفحة.</p></div>
      <a className="button secondary" href={exportHref}>تنزيل النتائج (CSV)</a></div>
    {kind === 'feedback' ? <>
      <dl className="product-stats"><Card label="المسجلون" value={numberAr(s.enrolled)} /><Card label="المشاركون" value={numberAr(s.responses ?? 0)} note={s.enrolled ? `نسبة المشاركة ${percentAr(100 * (s.responses ?? 0) / s.enrolled)}` : undefined} /><Card label="المتوسط" value={s.average === null || s.average === undefined ? '—' : `${numberAr(Number(s.average))} من 5`} /></dl>
      <div className="product-table-wrap" tabIndex={0} role="region" aria-label="جدول، مرّر أفقيًا لرؤية بقية الأعمدة"><table className="product-table"><caption className="visually-hidden">توزيع التقييمات من 1 إلى 5 دون أسماء</caption><thead><tr><th scope="col">التقييم</th><th scope="col">عدد الاستجابات</th><th scope="col">النسبة</th></tr></thead>
        <tbody>{[0, 1, 2, 3, 4].map(index => <tr key={index}><th scope="row">{numberAr(index + 1)}</th><td>{numberAr(s.distribution?.[index] ?? 0)}</td><td>{s.responses ? percentAr(100 * (s.distribution?.[index] ?? 0) / s.responses) : '—'}</td></tr>)}</tbody></table></div>
      <p className="hint">التقييم مجهول: لا تُعرض أسماء ولا تُصدَّر.</p>
    </> : <>
      <dl className="product-stats"><Card label="المسجلون" value={numberAr(s.enrolled)} />
        {kind === 'assignment' ? <><Card label="سلّموا" value={numberAr(s.submitted ?? 0)} /><Card label="بانتظار التصحيح" value={numberAr(s.awaiting ?? 0)} /><Card label="معتمدون" value={numberAr(s.approved ?? 0)} /></> : <><Card label="بدأوا" value={numberAr(s.started ?? 0)} /><Card label="أنهوا" value={numberAr(s.submitted ?? 0)} /></>}
        <Card label="اجتازوا" value={numberAr(s.passed ?? 0)} /><Card label="متوسط الدرجة" value={s.average === null || s.average === undefined ? '—' : `${numberAr(Number(s.average))} من ${numberAr(results.full_score)}`} /><Card label="نسبة الاجتياز" value={percentAr(s.pass_rate === undefined || s.pass_rate === null ? null : Number(s.pass_rate))} note={kind === 'assignment' ? 'من الواجبات المعتمدة' : 'ممن أنهوا الاختبار'} /></dl>
      <form method="get" className="product-filter" aria-label="ترتيب الجدول وتصفيته">
        {Object.entries(extraParams).map(([key, value]) => <input key={key} type="hidden" name={key} value={value} />)}
        <label>ترتيب حسب<select name="sort" defaultValue={sort}>{Object.entries(SORTS).map(([key, label]) => <option key={key} value={key}>{label}</option>)}</select></label>
        <label>الحالة<select name="status" defaultValue={status}><option value="">الكل</option>{STATUS_FILTERS[kind].map(key => <option key={key} value={key}>{STATUS_LABELS[key]}</option>)}</select></label>
        <button className="button secondary" type="submit">تطبيق</button>
      </form>
      {rows.length ? <div className="product-table-wrap" tabIndex={0} role="region" aria-label="جدول، مرّر أفقيًا لرؤية بقية الأعمدة"><table className="product-table"><caption className="visually-hidden">نتائج المتدربين في {results.title}</caption>
        <thead><tr><th scope="col">المتدرب</th><th scope="col">الحالة</th><th scope="col">عدد المحاولات</th><th scope="col">آخر تسليم</th><th scope="col">الدرجة</th><th scope="col">النتيجة</th>{kind === 'assignment' && <th scope="col">المراجعة</th>}</tr></thead>
        <tbody>{rows.map(row => <tr key={row.enrollment_id}><th scope="row">{row.full_name || 'متدرب'}</th><td>{STATUS_LABELS[row.status] ?? row.status}</td><td>{numberAr(row.attempts)}</td>
          <td>{row.last_at ? formatMakkahDate(row.last_at, true) : '—'}</td><td>{row.score === null || row.score === undefined ? '—' : `${numberAr(row.score)} من ${numberAr(row.full ?? results.full_score)}`}</td><td>{passLabel(row.passed)}</td>
          {kind === 'assignment' && <td>{reviewHref(row.submission_id) ? <Link href={reviewHref(row.submission_id)}>{row.status === 'awaiting' ? 'مراجعة' : 'فتح'}</Link> : '—'}</td>}</tr>)}</tbody></table></div>
        : <p>لا توجد صفوف بهذه الحالة.</p>}
      {kind === 'assessment' && results.questions && <><h3>نسبة الإجابة الصحيحة لكل سؤال</h3>
        <div className="product-table-wrap" tabIndex={0} role="region" aria-label="جدول، مرّر أفقيًا لرؤية بقية الأعمدة"><table className="product-table"><caption className="visually-hidden">نسبة الإجابات الصحيحة لكل سؤال، بحسب آخر محاولة مسلّمة لكل متدرب</caption><thead><tr><th scope="col">السؤال</th><th scope="col">أجابوا</th><th scope="col">الصحيحة</th></tr></thead>
          <tbody>{results.questions.map(question => <tr key={question.index}><th scope="row">{numberAr(question.index)}. {question.text}</th><td>{numberAr(question.answered)}</td><td>{percentAr(question.correct_percent === null ? null : Number(question.correct_percent))}</td></tr>)}</tbody></table></div></>}
    </>}
  </section>;
}

/** «تقرير التعلم»: every learner against every assignment and quiz, with the attendance rate. */
export function LearningMatrixView({ offering, matrix, portal }: { offering: string; matrix: LearningMatrix; portal: ActivityPortal }) {
  const exportHref = `${activityRoot(offering, portal)}/export/matrix/${offering}`;
  return <section className="panel product-shell" aria-label="تقرير التعلم"><div className="product-panel-heading"><div><h2>تقرير التعلم</h2><p className="hint">حالة كل متدرب ودرجته في كل واجب واختبار، مع نسبة الحضور. التقييمات الاختيارية مجهولة ولا تظهر هنا.</p></div><a className="button secondary" href={exportHref}>تنزيل التقرير (CSV)</a></div>
    {!matrix.rows.length ? <p>لا يوجد متدربون مسجلون بعد.</p> : <div className="product-table-wrap" tabIndex={0} role="region" aria-label="جدول، مرّر أفقيًا لرؤية بقية الأعمدة"><table className="product-table"><caption className="visually-hidden">تقرير التعلم لمتدربي الدفعة</caption>
      <thead><tr><th scope="col">المتدرب</th><th scope="col">الحضور</th>{matrix.items.map(item => <th scope="col" key={item.id}>{item.title}<small> ({item.kind === 'assignment' ? 'واجب' : 'اختبار'}، من {numberAr(item.full)})</small></th>)}</tr></thead>
      <tbody>{matrix.rows.map(row => <tr key={row.enrollment_id}><th scope="row">{row.full_name || 'متدرب'}</th><td>{row.attendance_percent === null ? '—' : percentAr(Number(row.attendance_percent))}</td>
        {matrix.items.map(item => { const cell = row.cells[item.id]; return <td key={item.id}>{STATUS_LABELS[cell?.status ?? ''] ?? '—'}{cell?.score !== null && cell?.score !== undefined ? `، ${numberAr(cell.score)}` : ''}</td>; })}</tr>)}</tbody></table></div>}
  </section>;
}
