import type { Metadata } from 'next';
import { Footer, Header } from '@/components/header';
import { indexingEnabled } from '@/lib/indexing';
import { publishedLegalLinks } from '@/lib/legal/content';
import '@fontsource/ibm-plex-sans-arabic/arabic-400.css';
import '@fontsource/ibm-plex-sans-arabic/arabic-500.css';
import '@fontsource/ibm-plex-sans-arabic/arabic-600.css';
import '@fontsource/ibm-plex-sans-arabic/arabic-700.css';
import '@fontsource/ibm-plex-sans-arabic/latin-400.css';
import '@fontsource/ibm-plex-sans-arabic/latin-600.css';
import './globals.css';

export function generateMetadata(): Metadata {
  return {
    title: { default: 'مركز راز للتدريب', template: '%s | مركز راز للتدريب' },
    description: 'دورات عملية وخطوات واضحة للتعلم والتطبيق من مركز راز للتدريب.',
  // Indexing stays off until RAZ_INDEXING_ENABLED=true (set after launch approval).
  robots: indexingEnabled() ? { index: true, follow: true } : { index: false, follow: false },
  };
}
export default function RootLayout({ children }: { children: React.ReactNode }) {
  return <html lang="ar" dir="rtl"><body>
    <a href="#main" className="skip-link">تجاوز إلى المحتوى</a><Header />{children}<Footer legalLinks={publishedLegalLinks()} />
  </body></html>;
}
