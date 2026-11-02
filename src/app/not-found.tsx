import Link from 'next/link';
export default function NotFound() {
  return <main id="main" tabIndex={-1} className="container section"><div className="empty"><span className="eyebrow">404</span><h1>الصفحة غير موجودة</h1><p>قد يكون الرابط قد تغير أو أن الدورة لم تعد متاحة.</p><Link className="button" href="/courses">استعرض الدورات</Link></div></main>;
}
