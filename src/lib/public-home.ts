import type { Course } from './catalog-data';
import { formatHalalas, formatMakkahDate } from './catalog-data';
import type { CourseExtras } from './course-extras';
import { count } from './format/plural';

/** One upcoming-session ticket in the home hero: only what a visitor needs to pick a date. */
export type HomeTicket = { id: string; href: string; title: string; day: string; month: string; delivery: string; note: string; scarce: boolean };
/** One course card on the home page. */
export type HomeCard = {
  id: string; href: string; title: string; summary: string; categoryName: string; coverUrl: string;
  facts: string; next: string | null; seats: string | null; price: string | null;
};

const deliveryLabel = (mode: 'online' | 'in_person') => (mode === 'online' ? 'عن بُعد' : 'حضوري');
const href = (course: Course) => `/courses/${encodeURIComponent(course.slug)}`;
const priceText = (halalas: number) => (halalas === 0 ? 'مجانية' : formatHalalas(halalas));

/** Day number and month name in Makkah time (Western digits, the platform convention). */
export function dateParts(iso: string): { day: string; month: string } | null {
  const date = new Date(iso);
  if (!Number.isFinite(date.getTime())) return null;
  const options = { timeZone: 'Asia/Riyadh', calendar: 'gregory' } as const;
  return {
    day: new Intl.DateTimeFormat('ar-SA-u-nu-latn', { ...options, day: 'numeric' }).format(date),
    month: new Intl.DateTimeFormat('ar-SA-u-nu-latn', { ...options, month: 'long' }).format(date),
  };
}

/** Only a real figure: a course whose seats were never counted shows no seat text at all. */
function seatsText(extras?: CourseExtras): string | null {
  if (!extras || extras.seats_left === null) return null;
  return extras.seats_left > 0 ? `متبقٍ ${count(extras.seats_left, 'seat')}` : 'اكتملت المقاعد';
}

/** The nearest dated courses first. Courses without an upcoming date never make a ticket. */
export function upcomingTickets(courses: Course[], extras: Record<string, CourseExtras>, limit = 3): HomeTicket[] {
  const dated = courses.filter(course => course.next_offering && dateParts(course.next_offering.starts_at))
    .sort((a, b) => Date.parse(a.next_offering!.starts_at) - Date.parse(b.next_offering!.starts_at)).slice(0, limit);
  return dated.map((course) => {
    const offering = course.next_offering!;
    const parts = dateParts(offering.starts_at)!;
    const seats = seatsText(extras[course.id]);
    return { id: course.id, href: href(course), title: course.title, day: parts.day, month: parts.month, delivery: deliveryLabel(offering.delivery_mode),
      note: seats ?? priceText(offering.price_halalas), scarce: Boolean(seats) };
  });
}

export function homeCards(courses: Course[], extras: Record<string, CourseExtras>, coverUrl: (course: Course) => string, limit = 5): HomeCard[] {
  return courses.slice(0, limit).map((course) => {
    const figures = extras[course.id];
    const duration = figures?.sessions ? `${count(figures.sessions, 'session')}${figures.hours ? `، ${Math.round(figures.hours * 10) / 10} ساعة` : ''}` : '';
    const offering = course.next_offering;
    return {
      id: course.id, href: href(course), title: course.title, summary: course.summary,
      categoryName: course.category?.name ?? 'مركز راز', coverUrl: coverUrl(course),
      facts: [duration, offering ? deliveryLabel(offering.delivery_mode) : ''].filter(Boolean).join('، '),
      next: offering ? formatMakkahDate(offering.starts_at) : null,
      seats: seatsText(figures), price: offering ? priceText(offering.price_halalas) : null,
    };
  });
}
