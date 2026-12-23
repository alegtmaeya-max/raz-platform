'use client';

import Image from 'next/image';
import Link from 'next/link';
import { usePathname } from 'next/navigation';
import { useEffect, useRef, type MouseEvent } from 'react';
import './workspace-navigation.css';

export type WorkspaceIcon = 'home' | 'courses' | 'calendar' | 'certificate' | 'reports' | 'settings' | 'support' | 'trainer' | 'team' | 'audit' | 'security' | 'learner' | 'site';
export type WorkspaceNavItem = {
  href: string;
  label: string;
  match?: 'exact' | 'section';
  icon?: WorkspaceIcon;
  group?: 'main' | 'account';
  /** Heading the link sits under in the staff sidebar; links without one are listed first, with no heading. */
  section?: 'operations' | 'center';
  /** Other pages that belong under this link (the pages a hub opens), so it stays highlighted while the person is on one of them. */
  also?: Array<{ href: string; match?: 'exact' | 'section' }>;
  /** Pages of this section, listed under the link only while the person is inside the section (so the page itself needs no second menu). */
  children?: Array<{ href: string; label: string; match?: 'exact' | 'section'; also?: Array<{ href: string; match?: 'exact' | 'section' }> }>;
};

const SECTION_TITLES: Record<NonNullable<WorkspaceNavItem['section']>, string> = { operations: 'التدريب', center: 'المركز' };

const PATHS: Record<WorkspaceIcon, string> = {
  home: 'M3 10.5 12 3l9 7.5V20a1 1 0 0 1-1 1h-5v-6H9v6H4a1 1 0 0 1-1-1z',
  calendar: 'M3 6a2 2 0 0 1 2-2h14a2 2 0 0 1 2 2v14a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2zM16 2v4M8 2v4M3 10h18',
  certificate: 'M12 15a6 6 0 1 0 0-12 6 6 0 0 0 0 12zM8.5 14 7 22l5-3 5 3-1.5-8',
  reports: 'M4 20V10M10 20V4M16 20v-7M22 20H2',
  courses: 'M4 5.5A2.5 2.5 0 0 1 6.5 3H20v15H6.5A2.5 2.5 0 0 0 4 20.5zM4 20.5A2.5 2.5 0 0 0 6.5 23H20v-5',
  settings: 'M12 15a3 3 0 1 0 0-6 3 3 0 0 0 0 6zM19.4 15a1.7 1.7 0 0 0 .3 1.8l.1.1a2 2 0 1 1-2.8 2.8l-.1-.1a1.7 1.7 0 0 0-1.8-.3 1.7 1.7 0 0 0-1 1.5V21a2 2 0 1 1-4 0v-.1a1.7 1.7 0 0 0-1.1-1.5 1.7 1.7 0 0 0-1.8.3l-.1.1a2 2 0 1 1-2.8-2.8l.1-.1a1.7 1.7 0 0 0 .3-1.8 1.7 1.7 0 0 0-1.5-1H3a2 2 0 1 1 0-4h.1a1.7 1.7 0 0 0 1.5-1.1 1.7 1.7 0 0 0-.3-1.8l-.1-.1a2 2 0 1 1 2.8-2.8l.1.1a1.7 1.7 0 0 0 1.8.3H9a1.7 1.7 0 0 0 1-1.5V3a2 2 0 1 1 4 0v.1a1.7 1.7 0 0 0 1 1.5 1.7 1.7 0 0 0 1.8-.3l.1-.1a2 2 0 1 1 2.8 2.8l-.1.1a1.7 1.7 0 0 0-.3 1.8V9a1.7 1.7 0 0 0 1.5 1H21a2 2 0 1 1 0 4h-.1a1.7 1.7 0 0 0-1.5 1z',
  support: 'M21 15a2 2 0 0 1-2 2H7l-4 4V5a2 2 0 0 1 2-2h14a2 2 0 0 1 2 2z',
  trainer: 'M2 7l10-4 10 4-10 4zM6 9.5V15c0 1.7 2.7 3 6 3s6-1.3 6-3V9.5',
  team: 'M17 21v-2a4 4 0 0 0-4-4H5a4 4 0 0 0-4 4v2M9 11a4 4 0 1 0 0-8 4 4 0 0 0 0 8zM23 21v-2a4 4 0 0 0-3-3.9M16 3.1a4 4 0 0 1 0 7.8',
  audit: 'M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8zM14 2v6h6M8 13h8M8 17h5',
  security: 'M12 22s8-4 8-10V5l-8-3-8 3v7c0 6 8 10 8 10z',
  learner: 'M20 21v-2a4 4 0 0 0-4-4H8a4 4 0 0 0-4 4v2M12 11a4 4 0 1 0 0-8 4 4 0 0 0 0 8z',
  site: 'M18 13v6a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V8a2 2 0 0 1 2-2h6M15 3h6v6M10 14 21 3',
};

function Icon({ name }: { name?: WorkspaceIcon }) {
  if (!name) return <span className="workspace-nav-icon" aria-hidden="true" />;
  return <svg className="workspace-nav-icon" aria-hidden="true" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round"><path d={PATHS[name]} /></svg>;
}

export function WorkspaceSidebar({ title, eyebrow, description, label, links, children }: {
  title: string;
  eyebrow: string;
  description?: string;
  label: string;
  links: WorkspaceNavItem[];
  children: React.ReactNode;
}) {
  const pathname = usePathname();
  const mobileMenu = useRef<HTMLDetailsElement>(null);
  const active = (item: WorkspaceNavItem) => !item.href.includes('#') && (
    pathname === item.href || (item.match === 'section' && pathname.startsWith(`${item.href}/`))
    || Boolean(item.also?.some(page => pathname === page.href || (page.match === 'section' && pathname.startsWith(`${page.href}/`))))
  );
  const current = links.find(active)?.label ?? title;
  const main = links.filter(item => item.group !== 'account');
  const account = links.filter(item => item.group === 'account');

  useEffect(() => {
    if (mobileMenu.current) mobileMenu.current.open = false;
  }, [pathname]);

  // Workspace pages are dynamic and read the staff session; background prefetches
  // would run those reads (and token refreshes) for every visible menu item.
  const list = (items: WorkspaceNavItem[]) => items.map(item => {
    const open = Boolean(item.children?.length) && active(item);
    const link = <Link key={item.href} href={item.href} prefetch={false} aria-current={active(item) && !open ? 'page' : undefined} aria-expanded={item.children?.length ? open : undefined}><Icon name={item.icon} /><span>{item.label}</span></Link>;
    if (!open || !item.children) return link;
    return <div key={item.href} className="workspace-navigation-branch">{link}
      <div className="workspace-navigation-children" role="group" aria-label={item.label}>{item.children.map(child => <Link key={child.href} href={child.href} prefetch={false} aria-current={active(child) ? 'page' : undefined}><span>{child.label}</span></Link>)}</div></div>;
  });
  const ungrouped = main.filter(item => !item.section);
  const sections = (Object.keys(SECTION_TITLES) as Array<keyof typeof SECTION_TITLES>).map(key => ({ key, items: main.filter(item => item.section === key) })).filter(group => group.items.length > 0);
  const body = <>
    <nav className="workspace-navigation-menu" aria-label={label}>
      {list(ungrouped)}
      {sections.map(({ key, items }) => <div key={key} className="workspace-navigation-group" role="group" aria-label={SECTION_TITLES[key]}><p className="workspace-navigation-heading">{SECTION_TITLES[key]}</p>{list(items)}</div>)}
    </nav>
    <div className="workspace-navigation-account">
      {account.length > 0 && <nav className="workspace-navigation-menu workspace-navigation-secondary" aria-label="الحساب">{list(account)}</nav>}
      {children}
    </div>
  </>;
  // Desktop: the visible name is the link's name (a hidden suffix says where it goes). Phone: only the logo shows, so it carries a label.
  // The logo reloads the page the person is on (the public site has its own «عرض الموقع» link in the account group).
  const reload = (event: MouseEvent<HTMLAnchorElement>) => {
    if (event.metaKey || event.ctrlKey || event.shiftKey || event.altKey || event.button !== 0) return;
    event.preventDefault();
    window.location.reload();
  };
  const brand = <a className="workspace-brand" href={pathname} onClick={reload}>
    <Image src="/raz-logo.png" alt="" width={40} height={40} />
    <span><strong>{title}</strong><small>{eyebrow}</small></span><span className="visually-hidden">، تحديث الصفحة</span>
  </a>;
  const mobileBrand = <a className="workspace-brand workspace-brand-mobile" href={pathname} onClick={reload} aria-label="مركز راز للتدريب، تحديث الصفحة">
    <Image src="/raz-logo.png" alt="" width={40} height={40} />
  </a>;

  return <aside className="workspace-sidebar workspace-navigation" aria-label={eyebrow}>
    <div className="workspace-navigation-desktop">
      {brand}
      {description && <p className="workspace-navigation-description">{description}</p>}
      {body}
    </div>
    {/* The home link sits beside the menu toggle, not inside it: a link inside <summary> is a control within a control. */}
    <div className="workspace-navigation-mobile-bar">{mobileBrand}
    <details ref={mobileMenu} className="workspace-navigation-mobile">
      <summary><span className="workspace-navigation-current"><span className="workspace-navigation-caption">{eyebrow}</span><strong>{current}</strong></span><span className="workspace-navigation-toggle"><span className="workspace-navigation-open-label">القائمة</span><span className="workspace-navigation-close-label">إغلاق</span></span></summary>
      <div className="workspace-navigation-mobile-content">
        {description && <p className="workspace-navigation-description">{description}</p>}
        {body}
      </div>
    </details></div>
  </aside>;
}
