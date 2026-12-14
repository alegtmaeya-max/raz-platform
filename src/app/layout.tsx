import type { Metadata } from 'next';
import { Footer, Header } from '@/components/header';
import { indexingEnabled } from '@/lib/indexing';
import { contactLinks } from '@/lib/legal/content';
import { loadLegalCurrent } from '@/lib/legal/documents';
import { loadOrganization } from '@/lib/organization';
import '@fontsource/ibm-plex-sans-arabic/arabic-400.css';
import '@fontsource/ibm-plex-sans-arabic/arabic-500.css';
import '@fontsource/ibm-plex-sans-arabic/arabic-600.css';
import '@fontsource/ibm-plex-sans-arabic/arabic-700.css';
import '@fontsource/ibm-plex-sans-arabic/latin-400.css';
import '@fontsource/ibm-plex-sans-arabic/latin-600.css';
import './globals.css';
import '@/components/ui/ui.css';

export async function generateMetadata(): Promise<Metadata> {
  const organization = await loadOrganization();
  return {
    title: { default: organization.name, template: `%s | ${organization.name}` },
    description: `دورات عملية وخطوات واضحة للتعلم والتطبيق من ${organization.name}.`,
  // Indexing stays off until RAZ_INDEXING_ENABLED=true (set after launch approval).
  robots: indexingEnabled() ? { index: true, follow: true } : { index: false, follow: false },
  };
}
export default async function RootLayout({ children }: { children: React.ReactNode }) {
  const [organization, legal] = await Promise.all([loadOrganization(), loadLegalCurrent()]);
  const legalLinks = [...(legal.privacy ? [{ href: '/privacy', label: legal.privacy.title }] : []), ...(legal.terms ? [{ href: '/terms', label: legal.terms.title }] : []), ...contactLinks(organization)];
  return <html lang="ar" dir="rtl"><body>
    <a href="#main" className="skip-link">تجاوز إلى المحتوى</a><Header organization={organization} />{children}<Footer organization={organization} legalLinks={legalLinks} />
  </body></html>;
}
