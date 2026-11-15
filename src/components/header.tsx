'use client';

import Image from 'next/image';
import Link from 'next/link';
import { usePathname } from 'next/navigation';
import './header-navigation.css';

export function Header() {
  const pathname = usePathname();
  const inSection = (href: string) => pathname === href || pathname.startsWith(`${href}/`);
  const trainer = inSection('/trainer');
  const workspace = trainer || inSection('/admin');
  const links = workspace ? [
    { href: trainer ? '/trainer' : '/admin', label: trainer ? 'مساحة المدرب' : 'مساحة العمل' },
    { href: '/courses', label: 'الدورات المتاحة' },
  ] : [{ href: '/courses', label: 'الدورات' }, { href: '/my-courses', label: 'دوراتي' }, { href: '/staff/access', label: 'دخول لوحة التحكم' }];
  const action = workspace ? { href: '/admin/security', label: 'أمان الحساب' } : { href: '/access', label: 'دخول المتدرب' };
  return <header className="site-header"><div className="container header-inner">
    <Link className="brand" href="/" aria-label="مركز راز للتدريب، الرئيسية">
      <Image src="/raz-logo.png" alt="" width={62} height={62} priority />
      <span><strong>مركز راز</strong><small>للتدريب</small></span>
    </Link>
    <nav className="header-navigation" aria-label={workspace ? 'التنقل بين مساحة العمل والدورات' : 'القائمة الرئيسية'}>{links.map(link => <Link href={link.href} key={link.href} aria-current={inSection(link.href) ? 'page' : undefined}>{link.label}</Link>)}</nav>
    <Link className="button secondary header-account-link" href={action.href} aria-current={pathname === action.href ? 'page' : undefined}>{action.label}</Link>
  </div></header>;
}
