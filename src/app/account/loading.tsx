import './account.css';
export default function Loading() {
  return <main id="main" tabIndex={-1} aria-busy="true"><section className="account-hero"><div className="container learner-hero-inner"><div><span className="eyebrow">حسابي</span><h1>ملفي الشخصي</h1></div></div></section>
    <div className="container section account-body" role="status" aria-label="جارٍ تحميل ملفك الشخصي">
      {[0, 1, 2].map((item) => <div className="panel account-panel account-skeleton" key={item}><span /><span /><span /></div>)}
    </div></main>;
}
