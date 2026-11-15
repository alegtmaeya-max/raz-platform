'use client';
export default function WorkspaceError({ reset }: { reset: () => void }) {
  return <section className="empty" role="alert"><h1>تعذر تحميل مساحة العمل</h1><p>لم نتمكن من التحقق من البيانات أو إكمال العملية. حاول مجددًا، وتواصل مع مسؤول المركز إذا استمرت المشكلة.</p><button className="button" type="button" onClick={reset}>إعادة المحاولة</button></section>;
}
