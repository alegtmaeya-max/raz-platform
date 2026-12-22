import { count, formatNumber } from '@/lib/format/plural';
import { coverSrc } from '@/lib/course-covers';
import type { CourseExtras } from '@/lib/course-extras';
import './course-cover.css';

/** The course picture: the uploaded cover, or the category's default. The alt text names the course. */
export function CourseCover({ title, extras, categorySlug, supabaseUrl, priority = false }: {
  title: string; extras?: CourseExtras; categorySlug?: string | null; supabaseUrl: string | null; priority?: boolean;
}) {
  // eslint-disable-next-line @next/next/no-img-element -- the cover is a public Supabase object; sizes are fixed by the 16:9 frame
  return <img className="course-cover" src={coverSrc(extras?.cover_path, supabaseUrl, categorySlug)} alt={`صورة دورة ${title}`}
    width={640} height={360} loading={priority ? 'eager' : 'lazy'} decoding="async" />;
}

const hoursLabel = (hours: number) => Number.isInteger(hours) ? count(hours, 'hour') : `${formatNumber(Math.round(hours * 10) / 10)} ساعة`;

/** Duration, scarce seats and rating, only what is known. Rating shows from 5 answers (the database enforces it). */
export function CourseFacts({ extras }: { extras?: CourseExtras }) {
  if (!extras) return null;
  const items: Array<{ key: string; text: string; scarce?: boolean }> = [];
  if (extras.sessions) items.push({ key: 'duration', text: `${count(extras.sessions, 'session')}${extras.hours ? `، ${hoursLabel(extras.hours)}` : ''}` });
  if (extras.seats_left !== null) items.push({ key: 'seats', text: extras.seats_left > 0 ? `متبقٍ ${count(extras.seats_left, 'seat')}` : 'اكتملت المقاعد', scarce: true });
  if (extras.rating) items.push({ key: 'rating', text: `${formatNumber(extras.rating.average)} من 5 (${count(extras.rating.count, 'rating')})` });
  if (!items.length) return null;
  return <ul className="course-facts" aria-label="معلومات الدورة">{items.map(item => <li key={item.key} className={item.scarce ? 'fact-scarce' : undefined}>
    {item.key === 'rating' && <svg viewBox="0 0 16 16" aria-hidden="true" focusable="false"><path d="M8 1.5l1.9 4.1 4.5.5-3.3 3.1.9 4.4L8 11.3 4 13.6l.9-4.4L1.6 6.1l4.5-.5z" fill="currentColor" /></svg>}{item.text}</li>)}</ul>;
}
