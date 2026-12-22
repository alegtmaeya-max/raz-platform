'use client';

import Link from 'next/link';
import { usePathname } from 'next/navigation';
import { SETTINGS_PAGES } from '@/lib/access/navigation';

/** On a settings page a link leads back to the «الإعدادات» hub, since the sidebar has one entry for all of them. */
export function SettingsBackLink() {
  const pathname = usePathname();
  const inside = SETTINGS_PAGES.some((page) => pathname === page.href || (page.match === 'section' && pathname.startsWith(`${page.href}/`)));
  if (!inside) return null;
  return <p className="ui-back-link"><Link href="/admin/settings" prefetch={false}>الإعدادات</Link><span aria-hidden="true"> ←</span></p>;
}
