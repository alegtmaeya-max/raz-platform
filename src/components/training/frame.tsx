'use client';

import Link from 'next/link';
import { usePathname } from 'next/navigation';
import { createContext, useContext, useState } from 'react';

const FeedbackContext = createContext<(message: string) => void>(() => {});
const sections = [
  { href: '/admin/training', label: 'نظرة عامة' },
  { href: '/admin/training/courses', label: 'الدورات' },
  { href: '/admin/training/trainers', label: 'المدربون' },
  { href: '/admin/training/categories', label: 'التصنيفات' },
];

export function useTrainingFeedback() { return useContext(FeedbackContext); }

export function TrainingFrame({ children }: { children: React.ReactNode }) {
  const path = usePathname();
  const [message, setMessage] = useState('');
  return <FeedbackContext.Provider value={setMessage}>
    <div className="training-workspace"><nav className="training-nav" aria-label="أقسام إدارة التدريب">{sections.map((section) => {
      const active = section.href === '/admin/training' ? path === section.href : path.startsWith(section.href) || (section.href.endsWith('/courses') && path.startsWith('/admin/training/offerings/'));
      return <Link key={section.href} href={section.href} aria-current={active ? 'page' : undefined}>{section.label}</Link>;
    })}</nav>
    <div role="status" aria-live="polite" aria-atomic="true">{message && <div className="training-feedback"><p>{message}</p><button type="button" className="text-button" onClick={() => setMessage('')}>إخفاء الرسالة</button></div>}</div>
    {children}</div>
  </FeedbackContext.Provider>;
}
