import Image from 'next/image';
import Link from 'next/link';
export function Header() {
  return <header className="site-header"><div className="container header-inner">
    <Link className="brand" href="/" aria-label="مركز راز للتدريب، الرئيسية">
      <Image src="/raz-logo.png" alt="" width={62} height={62} priority />
      <span><strong>مركز راز</strong><small>للتدريب</small></span>
    </Link>
    <nav aria-label="القائمة الرئيسية"><Link href="/courses">الدورات</Link><Link href="/my-courses">دوراتي</Link></nav>
    <Link className="button secondary" href="/access">دخول الدورة</Link>
  </div></header>;
}
