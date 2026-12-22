import Link from 'next/link';

/**
 * Tabs for pages that are one section of the workspace (the reports). Each tab is its own page, so these are links, not a tab widget:
 * the current page is marked, and a section with a single page shows no bar.
 */
export function SectionTabs({ label, tabs, current }: { label: string; tabs: Array<{ href: string; label: string }>; current: string }) {
  if (tabs.length < 2) return null;
  return <nav className="ui-section-tabs" aria-label={label}>
    {tabs.map((tab) => <Link key={tab.href} href={tab.href} prefetch={false} aria-current={tab.href === current ? 'page' : undefined}>{tab.label}</Link>)}
  </nav>;
}
