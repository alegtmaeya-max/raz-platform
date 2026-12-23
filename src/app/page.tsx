import type { Metadata } from 'next';
import Link from 'next/link';
import { getCourses } from '@/lib/catalog';
import { catalogCategories } from '@/lib/catalog-data';
import { supabaseConfig } from '@/lib/config';
import { coverSrc } from '@/lib/course-covers';
import { loadCourseExtras } from '@/lib/course-extras';
import { loadOrganization } from '@/lib/organization';
import { homeCards, upcomingTickets } from '@/lib/public-home';
import { shareMetadata, siteDescription } from '@/lib/seo';
import '@fontsource/readex-pro/arabic-500.css';
import '@fontsource/readex-pro/arabic-600.css';
import '@fontsource/readex-pro/latin-600.css';
import './home.css';
export const dynamic = 'force-dynamic';

const STEPS = [
  { title: 'اختر دورة وموعدًا', text: 'تعرّف على ما ستتعلمه والمدرب والمواعيد.' },
  { title: 'أنشئ حسابك وأكّد التسجيل', text: 'بريدك الإلكتروني وكلمة مرور فقط.' },
  { title: 'احضر واحصل على شهادتك', text: 'تتابع كل شيء من صفحة «دوراتي».' },
];

export async function generateMetadata(): Promise<Metadata> {
  const { name } = await loadOrganization();
  return shareMetadata({ title: name, description: siteDescription(name), path: '/', siteName: name });
}

export default async function Home() {
  const result = await getCourses();
  const extras = await loadCourseExtras(result.courses.map(course => course.id));
  const supabaseUrl = supabaseConfig()?.url ?? null;
  const tickets = upcomingTickets(result.courses, extras);
  const cards = homeCards(result.courses, extras, course => coverSrc(extras[course.id]?.cover_path, supabaseUrl, course.category?.slug));
  const categories = result.categories.length ? result.categories : catalogCategories(result.courses);
  return <main id="main" tabIndex={-1} className="home-v2">
    <section className="home-hero" aria-labelledby="home-title">
      <svg className="home-hero-art" viewBox="0 0 1360 640" preserveAspectRatio="xMidYMid slice" aria-hidden="true" focusable="false">
        <g fill="none" stroke="#6fc3dc" strokeOpacity=".16"><circle cx="1180" cy="120" r="150" /><circle cx="1180" cy="120" r="250" /><circle cx="1180" cy="120" r="350" /><circle cx="120" cy="560" r="130" /><circle cx="120" cy="560" r="230" /></g>
        <path d="M-40 470 C 260 330, 520 560, 820 400" fill="none" stroke="#e8b64a" strokeOpacity=".5" strokeWidth="2" />
      </svg>
      <div className="home-wrap home-hero-inner">
        <span className="home-badge">دورات عملية بشهادة إتمام من المركز</span>
        <h1 id="home-title">طوّر مهارتك في عملك<br /><span>بخطوات واضحة.</span></h1>
        <svg className="home-squiggle" viewBox="0 0 320 24" aria-hidden="true" focusable="false"><path d="M4 14 C 40 2, 70 24, 110 12 S 180 2, 220 14 S 290 22, 316 8" pathLength={1} /></svg>
        <p className="home-lead">اختر الدورة، سجّل في دقائق، وتابع حضورك وواجباتك وشهادتك من مكان واحد.</p>
        {tickets.length > 0 && <ul className="home-tickets" aria-label="أقرب مواعيد الدورات">
          {tickets.map((ticket, index) => <li key={ticket.id} className={`home-ticket t${index + 1}`}>
            <Link href={ticket.href}>
              <span className="home-ticket-date" aria-hidden="true"><b>{ticket.day}</b><i>{ticket.month}</i></span>
              <span className="home-ticket-body">
                <strong>{ticket.title}</strong>
                <span>{`يبدأ ${ticket.day} ${ticket.month}`}، {ticket.delivery}</span>
                <span className={ticket.scarce ? 'home-ticket-note scarce' : 'home-ticket-note'}>{ticket.note}</span>
              </span>
            </Link>
          </li>)}
        </ul>}
      </div>
    </section>

    <div className="home-wrap home-search-wrap">
      <form className="home-search" action="/courses" method="get" role="search" aria-label="البحث عن دورة">
        <label htmlFor="home-search" className="visually-hidden">ابحث عن دورة</label>
        <input id="home-search" name="q" type="search" maxLength={160} placeholder="ابحث عن دورة" />
        <button type="submit">ابحث</button>
      </form>
      <div className="home-quick"><Link href="/courses">تصفح كل الدورات</Link><Link href="/my-courses">لدي تسجيل سابق</Link></div>
    </div>

    <section className="home-wrap home-path" id="how" aria-labelledby="path-title">
      <h2 id="path-title">طريقك من الاختيار إلى الشهادة</h2>
      <div className="home-path-track">
        <svg className="home-path-line" viewBox="0 0 1000 120" preserveAspectRatio="none" aria-hidden="true" focusable="false"><path d="M0 60 C 160 -10, 340 130, 500 60 S 840 -10, 1000 60" /></svg>
        <ol>{STEPS.map((step, i) => <li key={step.title}><span className="home-node" aria-hidden="true">{i + 1}</span><h3>{step.title}</h3><p>{step.text}</p></li>)}</ol>
      </div>
    </section>

    <section className="home-wrap home-courses" aria-labelledby="courses-heading">
      <div className="home-courses-head">
        <div><h2 id="courses-heading">الدورات المتاحة</h2><p>اختر دورة لتعرف تفاصيلها ومواعيدها وتسجّل فيها.</p></div>
        {categories.length > 0 && <nav className="home-chips" aria-label="تصنيفات الدورات"><Link href="/courses">الكل</Link>{categories.slice(0, 6).map(category => <Link key={category.id} href={`/courses?category=${encodeURIComponent(category.slug)}`}>{category.name}</Link>)}</nav>}
      </div>
      {result.state === 'unconfigured' && <div className="empty" role="status"><h2>الدورات غير متاحة للعرض حاليًا</h2><p>خدمة عرض الدورات لم تُفعّل بعد. يرجى العودة لاحقًا.</p><a className="button secondary" href="/">إعادة المحاولة</a></div>}
      {result.state === 'error' && <div className="empty" role="status"><h2>تعذر تحميل الدورات</h2><p>لم نتمكن من جلب الدورات الآن. يرجى المحاولة مرة أخرى بعد قليل.</p><a className="button secondary" href="/">إعادة المحاولة</a></div>}
      {result.state === 'ready' && cards.length === 0 && <div className="empty"><h2>نجهز فرصتك القادمة للتعلم</h2><p>ستظهر هنا الدورات بعد اعتمادها وإعلان تفاصيلها.</p></div>}
      {cards.length > 0 && <ul className="home-cards">{cards.map((card, index) => <li key={card.id} className={`home-card${index === 0 ? ' first' : ''}`}>
        <div className="home-card-cover">
          {/* eslint-disable-next-line @next/next/no-img-element -- public Supabase cover or a default svg; the 16:9 frame fixes the size */}
          <img src={card.coverUrl} alt="" width={640} height={360} loading={index === 0 ? 'eager' : 'lazy'} decoding="async" />
          <span className="home-card-cat">{card.categoryName}</span>
        </div>
        <div className="home-card-body">
          <h3><Link href={card.href}>{card.title}</Link></h3>
          <p>{card.summary}</p>
          {card.facts && <p className="home-card-facts">{card.facts}</p>}
        </div>
        <div className="home-card-foot">
          <span className="home-card-when">{card.next ? <>أقرب موعد: <strong>{card.next}</strong></> : 'لا يوجد موعد قادم حاليًا'}</span>
          <span className="home-card-meta">{[card.seats, card.price].filter(Boolean).join('، ')}</span>
          <span className="home-card-go" aria-hidden="true">{card.next ? 'التسجيل' : 'التفاصيل'}</span>
        </div>
      </li>)}</ul>}
      {cards.length > 0 && <div className="home-more"><Link href="/courses">استعرض جميع الدورات</Link></div>}
    </section>

    <section className="home-wrap home-verify" aria-labelledby="verify-title">
      <div>
        <h2 id="verify-title">لديك شهادة من راز؟ تحقق منها الآن</h2>
        <p>أدخل رمز التحقق المطبوع على الشهادة لتعرف صحتها في ثوانٍ.</p>
        <form action="/verify" method="get" aria-label="التحقق من شهادة">
          <label htmlFor="home-code" className="visually-hidden">رمز التحقق</label>
          <input id="home-code" name="code" dir="ltr" inputMode="text" autoComplete="off" spellCheck={false} maxLength={80} required placeholder="XXXX-XXXX-XXXX" />
          <button type="submit">تحقق</button>
        </form>
        <p className="home-verify-links"><Link href="/my-courses">سجّلت من قبل؟ ادخل إلى «دوراتي»</Link><Link href="/help">تحتاج مساعدة؟ تواصل معنا</Link></p>
      </div>
      <div className="home-certificate" aria-hidden="true"><span /><span /><span /><i /></div>
    </section>
  </main>;
}
