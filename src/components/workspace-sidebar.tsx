'use client';

import Link from 'next/link';
import { usePathname } from 'next/navigation';
import { useEffect, useRef } from 'react';
import './workspace-navigation.css';

export type WorkspaceNavItem = {
  href: string;
  label: string;
  match?: 'exact' | 'section';
};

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
  );
  const current = links.find(active)?.label ?? title;

  useEffect(() => {
    if (mobileMenu.current) mobileMenu.current.open = false;
  }, [pathname]);

  const navigation = <nav className="workspace-navigation-menu" aria-label={label}>{links.map(item => (
    <Link key={item.href} href={item.href} aria-current={active(item) ? 'page' : undefined}>{item.label}</Link>
  ))}</nav>;

  return <aside className="workspace-sidebar workspace-navigation" aria-label={eyebrow}>
    <div className="workspace-navigation-desktop">
      <span className="eyebrow">{eyebrow}</span><h2>{title}</h2>
      {description && <p className="hint workspace-navigation-description">{description}</p>}
      {navigation}
      <div className="workspace-navigation-account">{children}</div>
    </div>
    <details ref={mobileMenu} className="workspace-navigation-mobile">
      <summary><span><span className="workspace-navigation-caption">{eyebrow}</span><strong>{current}</strong></span><span className="workspace-navigation-toggle"><span className="workspace-navigation-open-label">عرض الأقسام</span><span className="workspace-navigation-close-label">إغلاق الأقسام</span></span></summary>
      <div className="workspace-navigation-mobile-content">
        {description && <p className="hint workspace-navigation-description">{description}</p>}
        {navigation}
        <div className="workspace-navigation-account">{children}</div>
      </div>
    </details>
  </aside>;
}
