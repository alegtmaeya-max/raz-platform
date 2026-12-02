import Link from 'next/link';
import '@/components/users/user-admin.css';

export function CertificateTabs({ current }: { current: 'all' | 'offerings' | 'templates' | 'rules' }) {
  return <nav className="user-tabs" aria-label="أقسام الشهادات">
    <Link href="/admin/certificates" aria-current={current === 'all' ? 'page' : undefined}>كل الشهادات</Link>
    <Link href="/admin/certificates/offerings" aria-current={current === 'offerings' ? 'page' : undefined}>الدفعات والمؤهلون</Link>
    <Link href="/admin/certificates/templates" aria-current={current === 'templates' ? 'page' : undefined}>قوالب الشهادات</Link>
    <Link href="/admin/certificates/rules" aria-current={current === 'rules' ? 'page' : undefined}>قواعد الأهلية</Link>
  </nav>;
}

export function CertificateHelp() {
  return <details className="panel">
    <summary>كيف تعمل الشهادات؟</summary>
    <ol>
      <li>بعد انتهاء الدفعة يحسب النظام حضور كل متدرب من مدد الحضور المسجلة، ويقارنه بالأشد من حدّين: ما وافق عليه المتدرب عند التسجيل، وأقل نسبة في «قواعد الأهلية». ويمكن للقاعدة أن تشترط أيضًا اجتياز الاختبارات واعتماد التكاليف.</li>
      <li>المتدرب المؤهل تظهر له حالة «مستوفٍ»، وغير المؤهل يظهر سبب عدم أهليته بجانب اسمه.</li>
      <li>أنت من يصدر الشهادة: إما لمتدرب واحد، أو لكل المؤهلين دفعة واحدة. اكتب سببًا يُحفظ في سجل الإجراءات.</li>
      <li>كل شهادة تحتفظ بنسخة مما كان مكتوبًا لحظة الإصدار (الاسم، الدورة، التواريخ)، فلا تتغير إن تغيّر اسم الدورة بعد ذلك.</li>
      <li>يتحقق أي شخص من الشهادة بالرمز القصير أو برمز QR من صفحة التحقق العامة.</li>
      <li>الإلغاء يحتاج سببًا، وتبقى الشهادة ظاهرة «ملغاة» عند التحقق ولا تُحذف. يمكن إصدار شهادة جديدة بعدها بعد المراجعة.</li>
    </ol>
    <p className="hint">شكل الشهادة (العنوان والنص والموقّعون والشعار) يُضبط من «قوالب الشهادات»؛ القالب المعتمد وقت الإصدار يُحفظ مع الشهادة.</p>
    <p className="hint">قواعد الأهلية تُضبط افتراضيًا أو لكل دورة أو لكل دفعة، وتُطبَّق على من لم تصدر شهادته بعد؛ الشهادة الصادرة لا يغيّرها تعديل القاعدة.</p>
    <p className="hint">المدرب لا يرى هذا القسم ولا يصدر شهادات؛ الإصدار والإلغاء لمن يملك صلاحية «الشهادات».</p>
  </details>;
}

export function Pager({ page, pageSize, total, href }: { page: number; pageSize: number; total: number; href: (page: number) => string }) {
  const last = Math.max(1, Math.ceil(total / pageSize));
  if (last <= 1) return null;
  const number = (n: number) => n.toLocaleString('ar-SA');
  return <nav className="actions" aria-label="الصفحات">
    {page > 1 && <Link className="button secondary" href={href(page - 1)}>السابق</Link>}
    <span className="hint">صفحة {number(page)} من {number(last)}</span>
    {page < last && <Link className="button secondary" href={href(page + 1)}>التالي</Link>}
  </nav>;
}
