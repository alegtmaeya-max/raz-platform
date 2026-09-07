'use client';
export default function TrainerError({ reset }: { reset: () => void }) { return <section className="empty"><h1>تعذر تحميل بيانات التدريب</h1><p>حاول مجددًا، أو راجع إدارة التدريب إذا استمرت المشكلة.</p><button className="button" onClick={reset}>إعادة المحاولة</button></section>; }
