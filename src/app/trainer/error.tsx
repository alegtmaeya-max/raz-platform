'use client';
export default function TrainerError({ reset }: { reset: () => void }) { return <section className="empty" role="alert"><h1>تعذر تحميل بيانات التدريب</h1><p>حاول مجددًا، أو راجع إدارة التدريب إذا استمرت المشكلة.</p><button className="button" type="button" onClick={reset}>إعادة المحاولة</button></section>; }
