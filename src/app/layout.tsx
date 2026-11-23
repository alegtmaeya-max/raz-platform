import type { Metadata } from 'next';
import { Footer, Header } from '@/components/header';
import '@fontsource/ibm-plex-sans-arabic/arabic-400.css';
import '@fontsource/ibm-plex-sans-arabic/arabic-500.css';
import '@fontsource/ibm-plex-sans-arabic/arabic-600.css';
import '@fontsource/ibm-plex-sans-arabic/arabic-700.css';
import '@fontsource/ibm-plex-sans-arabic/latin-400.css';
import '@fontsource/ibm-plex-sans-arabic/latin-600.css';
import './globals.css';

export const metadata: Metadata = {
  title: { default: 'مركز راز للتدريب', template: '%s | مركز راز للتدريب' },
  description: 'دورات عملية وخطوات واضحة للتعلم والتطبيق من مركز راز للتدريب.',
  // Disable indexing until the release checklist and real course content are complete.
  robots: { index: false, follow: false },
};
export default function RootLayout({ children }: { children: React.ReactNode }) {
  return <html lang="ar" dir="rtl"><body>
    <a href="#main" className="skip-link">تجاوز إلى المحتوى</a><Header />{children}<Footer />
  </body></html>;
}
