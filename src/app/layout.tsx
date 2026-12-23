import type { Metadata } from 'next';
import { Footer, Header } from '@/components/header';
import { indexingEnabled, siteOrigin } from '@/lib/indexing';
import { siteDescription, siteShareDefaults } from '@/lib/seo';
import { contactLinks } from '@/lib/legal/content';
import { loadLegalCurrent } from '@/lib/legal/documents';
import { loadAboutDocuments } from '@/lib/about/documents';
import { loadOrganization } from '@/lib/organization';
import '@fontsource/ibm-plex-sans-arabic/arabic-400.css';
import '@fontsource/ibm-plex-sans-arabic/arabic-500.css';
import '@fontsource/ibm-plex-sans-arabic/arabic-600.css';
import '@fontsource/ibm-plex-sans-arabic/arabic-700.css';
import '@fontsource/ibm-plex-sans-arabic/latin-400.css';
import '@fontsource/ibm-plex-sans-arabic/latin-600.css';
import '@fontsource/readex-pro/arabic-500.css';
import '@fontsource/readex-pro/arabic-600.css';
import '@fontsource/readex-pro/latin-600.css';
import './globals.css';
import '@/components/ui/ui.css';

export async function generateMetadata(): Promise<Metadata> {
  const organization = await loadOrganization();
  const origin = siteOrigin();
  return {
    // Relative share pictures resolve against this; when it is not set, Vercel's production domain is used.
    ...(origin ? { metadataBase: new URL(origin) } : {}),
    title: { default: organization.name, template: `%s | ${organization.name}` },
    description: siteDescription(organization.name),
    ...siteShareDefaults(organization.name),
  // Indexing stays off until RAZ_INDEXING_ENABLED=true (set after launch approval).
  robots: indexingEnabled() ? { index: true, follow: true } : { index: false, follow: false },
  };
}
export default async function RootLayout({ children }: { children: React.ReactNode }) {
  const [organization, legal, about] = await Promise.all([loadOrganization(), loadLegalCurrent(), loadAboutDocuments()]);
  const legalLinks = [...(legal.privacy ? [{ href: '/privacy', label: legal.privacy.title }] : []), ...(legal.terms ? [{ href: '/terms', label: legal.terms.title }] : []), ...contactLinks(organization)];
  return <html lang="ar" dir="rtl"><body>
    <a href="#main" className="skip-link">تجاوز إلى المحتوى</a><Header organization={organization} aboutVisible={about.length > 0} />{children}<Footer organization={organization} legalLinks={legalLinks} aboutVisible={about.length > 0} />
  </body></html>;
}
