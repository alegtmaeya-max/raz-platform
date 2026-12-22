import { NUMBER_LOCALE } from './locale';
// One Arabic count formatter for every page ("جلسة واحدة / جلستان / 3 جلسات / 11 جلسة"). Digits follow the
// platform convention (Western 0–9, see locale.ts). Intl.PluralRules('ar') picks the category; each noun supplies its forms.
export type CountForms = { one: string; two: string; few: string; many: string; zero?: string };

const rules = new Intl.PluralRules('ar');
const digits = (n: number) => n.toLocaleString(NUMBER_LOCALE);

export function countLabel(n: number, forms: CountForms): string {
  const category = rules.select(n);
  if (category === 'zero') return forms.zero ?? `لا ${forms.few}`;
  if (category === 'one') return forms.one;
  if (category === 'two') return forms.two;
  if (category === 'few') return `${digits(n)} ${forms.few}`;
  return `${digits(n)} ${forms.many}`; // many (11–99) and other (100, 101, 102, fractions)
}

const noun = (one: string, two: string, few: string, many: string): CountForms => ({ one, two, few, many });

export const NOUNS = {
  session: noun('جلسة واحدة', 'جلستان', 'جلسات', 'جلسة'),
  offering: noun('دفعة واحدة', 'دفعتان', 'دفعات', 'دفعة'),
  course: noun('دورة واحدة', 'دورتان', 'دورات', 'دورة'),
  trainer: noun('مدرب واحد', 'مدربان', 'مدربين', 'مدربًا'),
  learner: noun('متدرب واحد', 'متدربان', 'متدربين', 'متدربًا'),
  seat: noun('مقعد واحد', 'مقعدان', 'مقاعد', 'مقعدًا'),
  enrollment: noun('تسجيل واحد', 'تسجيلان', 'تسجيلات', 'تسجيلًا'),
  certificate: noun('شهادة واحدة', 'شهادتان', 'شهادات', 'شهادة'),
  result: noun('نتيجة واحدة', 'نتيجتان', 'نتائج', 'نتيجة'),
  user: noun('مستخدم واحد', 'مستخدمان', 'مستخدمين', 'مستخدمًا'),
  member: noun('عضو واحد', 'عضوان', 'أعضاء', 'عضوًا'),
  event: noun('إجراء واحد', 'إجراءان', 'إجراءات', 'إجراءً'),
  ticket: noun('رسالة واحدة', 'رسالتان', 'رسائل', 'رسالة'),
  rating: noun('تقييم واحد', 'تقييمان', 'تقييمات', 'تقييمًا'),
  hour: noun('ساعة واحدة', 'ساعتان', 'ساعات', 'ساعة'),
} as const;

export const count = (n: number, kind: keyof typeof NOUNS) => countLabel(n, NOUNS[kind]);
export const formatNumber = digits;
