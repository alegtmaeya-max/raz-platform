import type { Metadata } from 'next';
import Link from 'next/link';
import { Header } from '@/components/header';
import './globals.css';

export const metadata: Metadata = {
  title: { default: 'مركز راز للتدريب', template: '%s | مركز راز للتدريب' },
  description: 'دورات عملية وخطوات واضحة للتعلم والتطبيق من مركز راز للتدريب.',
  // Disable indexing until the release checklist and real course content are complete.
  robots: { index: false, follow: false },
};
export default function RootLayout({ children }: { children: React.ReactNode }) {
  return <html lang="ar" dir="rtl"><body>
    <a href="#main" className="skip-link">تجاوز إلى المحتوى</a><Header />{children}
    <footer className="container site-footer"><strong>مركز راز للتدريب</strong><span>تعلم. جرّب. أنجز.</span><Link href="/staff/access">دخول لوحة التحكم</Link></footer>
  </body></html>;
}
