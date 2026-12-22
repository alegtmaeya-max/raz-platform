'use client';
// Replaces the root layout when the layout itself fails, so it carries its own document and no outside styles.
export default function GlobalError({ reset }: { reset: () => void }) {
  return <html lang="ar" dir="rtl"><body style={{ margin: 0, fontFamily: 'system-ui, sans-serif', background: '#fff', color: '#1a1a1a' }}>
    <main id="main" tabIndex={-1} style={{ maxWidth: 480, margin: '20vh auto', padding: '0 1.25rem', textAlign: 'center' }}>
      <div role="alert"><h1 style={{ fontSize: '1.4rem' }}>تعذر تحميل الصفحة</h1><p>حدث خطأ غير متوقع. حاول مرة أخرى بعد قليل.</p>
        <button onClick={reset} style={{ font: 'inherit', padding: '0.6rem 1.4rem', border: 0, borderRadius: 8, background: '#1a1a1a', color: '#fff', cursor: 'pointer' }}>إعادة المحاولة</button></div>
    </main>
  </body></html>;
}
