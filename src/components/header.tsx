'use client';

import Image from 'next/image';
import Link from 'next/link';
import { usePathname } from 'next/navigation';
import { useRef, useEffect, useState, useSyncExternalStore } from 'react';
import { brandParts, telHref, type Organization } from '@/lib/organization-data';
import './header-navigation.css';
import './public-shell.css';
import './learner-v2.css';

// Staff and trainer workspaces render their own application shell with a sidebar.
export function inWorkspace(pathname: string) {
  return ['/admin', '/trainer'].some(prefix => pathname === prefix || pathname.startsWith(`${prefix}/`));
}

/** A hint only: the session cookie is present. The pages behind the links verify the session themselves, so a stale cookie just leads to the sign-in page. */
const hasSessionCookie = () => typeof document !== 'undefined' && /(?:^|;\s*)sb-[^=;]+-auth-token/.test(document.cookie);
const noSubscription = () => () => {};

function AccountMenu({ pathname, learner }: { pathname: string; learner: boolean }) {
  const menu = useRef<HTMLDetailsElement>(null);
  useEffect(() => { if (menu.current) menu.current.open = false; }, [pathname]);
  return <details className="header-account-menu" ref={menu}>
    <summary className="button header-account-link">حسابي</summary>
    <div className="header-account-list">
      <Link href="/account" aria-current={pathname === '/account' ? 'page' : undefined}>ملفي الشخصي</Link>
      {learner && <Link href="/my-courses" aria-current={pathname === '/my-courses' ? 'page' : undefined}>دوراتي</Link>}
    </div>
  </details>;
}

const LINKS = [
  { href: '/courses', label: 'الدورات' },
  { href: '/my-courses', label: 'دوراتي' },
  { href: '/verify', label: 'التحقق من شهادة' },
];

const ABOUT_LINK = { href: '/about', label: 'تعرّف على راز' };

export function Header({ organization, aboutVisible = false }: { organization: Organization; aboutVisible?: boolean }) {
  const pathname = usePathname();
  const signedIn = useSyncExternalStore(noSubscription, hasSessionCookie, () => false);
  // Same rule as the sidebars and the profile page; shown until the server says a staff account has no enrolment.
  const [learner, setLearner] = useState(true);
  useEffect(() => {
    if (!signedIn) return;
    let current = true;
    fetch('/api/learner-section', { credentials: 'same-origin' }).then((response) => response.ok ? response.json() : null)
      .then((body: { show?: boolean } | null) => { if (current && body && body.show === false) setLearner(false); }).catch(() => undefined);
    return () => { current = false; };
  }, [signedIn]);
  // Glass state once the page has moved: a flag only, the header keeps its height so nothing below it shifts.
  const [scrolled, setScrolled] = useState(false);
  useEffect(() => {
    let frame = 0;
    const update = () => { frame = 0; const y = window.scrollY; setScrolled(previous => previous ? y > 12 : y > 56); };
    const onScroll = () => { if (!frame) frame = requestAnimationFrame(update); };
    update();
    window.addEventListener('scroll', onScroll, { passive: true });
    return () => { window.removeEventListener('scroll', onScroll); if (frame) cancelAnimationFrame(frame); };
  }, [pathname]);
  // Quick search: a magnifier that only exists once the page has moved; it opens a small search panel under the header.
  const [searchOpen, setSearchOpen] = useState(false);
  const searchRoot = useRef<HTMLDivElement>(null);
  const searchInput = useRef<HTMLInputElement>(null);
  useEffect(() => { setSearchOpen(false); }, [pathname]);
  useEffect(() => { if (!scrolled) setSearchOpen(false); }, [scrolled]);
  useEffect(() => {
    if (!searchOpen) return;
    searchInput.current?.focus();
    const onKey = (event: KeyboardEvent) => { if (event.key === 'Escape') setSearchOpen(false); };
    const onPointer = (event: PointerEvent) => { if (searchRoot.current && !searchRoot.current.contains(event.target as Node)) setSearchOpen(false); };
    document.addEventListener('keydown', onKey);
    document.addEventListener('pointerdown', onPointer);
    return () => { document.removeEventListener('keydown', onKey); document.removeEventListener('pointerdown', onPointer); };
  }, [searchOpen]);
  if (inWorkspace(pathname)) return null;
  const inSection = (href: string) => pathname === href || pathname.startsWith(`${href}/`);
  return <header className={`${pathname === '/' ? 'site-header on-hero' : 'site-header'}${scrolled ? ' is-scrolled' : ''}`}><div className="container header-inner" ref={searchRoot}>
    <Link className="brand" href="/" aria-label={`${organization.name}، الرئيسية`}>
      <Image src="/raz-logo.png" alt="" width={52} height={52} priority />
      <span><strong>{brandParts(organization.name).main}</strong>{brandParts(organization.name).sub && <small>{brandParts(organization.name).sub}</small>}</span>
    </Link>
    <nav className="header-navigation" aria-label="القائمة الرئيسية">{(aboutVisible ? [LINKS[0], ABOUT_LINK, ...LINKS.slice(1)] : LINKS).filter(link => learner || link.href !== '/my-courses').map(link => <Link href={link.href} key={link.href} aria-current={inSection(link.href) ? 'page' : undefined}>{link.label}</Link>)}</nav>
    <div className="header-actions">
      <button type="button" className="header-search-toggle" aria-label="بحث عن دورة" aria-expanded={searchOpen} aria-controls="header-search-panel" onClick={() => setSearchOpen(open => !open)}>
        <svg viewBox="0 0 24 24" width="22" height="22" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" aria-hidden="true" focusable="false"><circle cx="11" cy="11" r="6.5" /><path d="m16 16 4.5 4.5" /></svg>
      </button>
      <Link className="header-staff-link" href="/staff/access" aria-current={pathname === '/staff/access' ? 'page' : undefined}>دخول لوحة التحكم</Link>
      {signedIn ? <AccountMenu pathname={pathname} learner={learner} />
        : <Link className="button header-account-link" href="/access" aria-current={pathname === '/access' ? 'page' : undefined}>دخول المتدرب</Link>}
    </div>
    <form className="header-search-panel" id="header-search-panel" action="/courses" method="get" role="search" aria-label="بحث سريع عن دورة" hidden={!searchOpen}>
      <label htmlFor="header-search-input" className="visually-hidden">ابحث عن دورة</label>
      <input id="header-search-input" ref={searchInput} name="q" type="search" maxLength={160} placeholder="ابحث عن دورة" />
      <button type="submit">ابحث</button>
    </form>
  </div></header>;
}

export function Footer({ organization, legalLinks = [], aboutVisible = false }: { organization: Organization; legalLinks?: { href: string; label: string }[]; aboutVisible?: boolean }) {
  const pathname = usePathname();
  if (inWorkspace(pathname)) return null;
  return <footer className={'site-footer'}><div className="container footer-inner">
    <div><strong>{organization.name}</strong>{organization.tagline && <p style={{ color: 'inherit', fontSize: '.9rem' }}>{organization.tagline}</p>}
      {(organization.support_email || organization.phone) && <p style={{ color: 'inherit', fontSize: '.9rem' }}>
        {organization.support_email && <a href={`mailto:${organization.support_email}`} dir="ltr">{organization.support_email}</a>}
        {organization.support_email && organization.phone && '، '}
        {organization.phone && <a href={telHref(organization.phone)} dir="ltr">{organization.phone}</a>}</p>}</div>
    <nav aria-label="روابط التذييل">
      <Link href="/courses">الدورات</Link>
      {aboutVisible && <Link href={ABOUT_LINK.href}>{ABOUT_LINK.label}</Link>}
      <Link href="/verify">التحقق من شهادة</Link>
      <Link href="/help">المساعدة</Link>
      {legalLinks.map(link => <Link href={link.href} key={link.href}>{link.label}</Link>)}
      <Link href="/staff/access">دخول لوحة التحكم</Link>
    </nav>
  </div></footer>;
}
