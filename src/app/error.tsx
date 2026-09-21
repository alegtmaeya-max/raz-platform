'use client';
export default function ErrorPage({ reset }: { reset: () => void }) {
  return <main id="main" tabIndex={-1} className="container section"><div className="empty" role="alert"><h1>تعذر إكمال الطلب</h1><p>حاول مرة أخرى بعد قليل.</p><button className="button" onClick={reset}>إعادة المحاولة</button></div></main>;
}
