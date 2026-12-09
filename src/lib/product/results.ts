import { csvCell } from './report';

/** One numeral format for the platform's reports: Arabic-Indic digits (ar-SA), so a score reads the same in every table, card and file. */
export const numberAr = (value: number | null | undefined, maximumFractionDigits = 2): string =>
  value === null || value === undefined || !Number.isFinite(Number(value)) ? '—' : new Intl.NumberFormat('ar-SA', { maximumFractionDigits }).format(Number(value));
export const percentAr = (value: number | null | undefined) => value === null || value === undefined ? '—' : `${numberAr(value, 1)}٪`;

export type ResultKind = 'assignment' | 'assessment' | 'feedback';
export type ResultCell = { status: string; attempts: number; last_at?: string | null; score?: number | null; full?: number | null; passed?: boolean | null; submission_id?: string };
export type ResultRow = ResultCell & { enrollment_id: string; full_name: string };
export type ActivityResults = {
  kind: ResultKind; id: string; title: string; version: number; enrolled: number; learner_work: boolean;
  full_score?: number; pass_score?: number; pass_bps?: number; question?: string;
  summary: { enrolled: number; submitted?: number; started?: number; awaiting?: number; approved?: number; passed?: number; average?: number | string | null; pass_rate?: number | string | null; responses?: number; distribution?: number[] };
  rows: ResultRow[]; questions?: { index: number; text: string; answered: number; correct_percent: number | string | null }[];
};
export type LearningMatrix = {
  offering_id: string; generated_at: string;
  items: { id: string; kind: 'assignment' | 'assessment'; title: string; full: number }[];
  rows: { enrollment_id: string; full_name: string; attendance_percent: number | string | null; cells: Record<string, ResultCell> }[];
};

export const STATUS_LABELS: Record<string, string> = {
  not_submitted: 'لم يسلّم', awaiting: 'بانتظار التصحيح', needs_revision: 'يحتاج تعديل', approved: 'معتمد',
  not_started: 'لم يبدأ', in_progress: 'جارٍ', passed: 'اجتاز', failed: 'لم يجتز',
};
export const STATUS_FILTERS: Record<ResultKind, string[]> = {
  assignment: ['not_submitted', 'awaiting', 'needs_revision', 'approved'],
  assessment: ['not_started', 'in_progress', 'passed', 'failed'],
  feedback: [],
};
export const SORTS = { name: 'الاسم', status: 'الحالة', score: 'الدرجة', last: 'آخر تسليم' } as const;
export type SortKey = keyof typeof SORTS;
export const passLabel = (passed: boolean | null | undefined) => passed === true ? 'ناجح' : passed === false ? 'لم يجتز' : '—';

/** The table the page shows: filtered by status, then sorted. Names sort with the Arabic collation; unscored rows go last. */
export function arrangeRows(rows: ResultRow[], sort: SortKey = 'name', status = ''): ResultRow[] {
  const collator = new Intl.Collator('ar');
  const kept = status ? rows.filter(row => row.status === status) : [...rows];
  const byName = (a: ResultRow, b: ResultRow) => collator.compare(a.full_name, b.full_name);
  const order = new Map(Object.keys(STATUS_LABELS).map((key, index) => [key, index]));
  return kept.sort((a, b) => {
    if (sort === 'status') return (order.get(a.status) ?? 99) - (order.get(b.status) ?? 99) || byName(a, b);
    if (sort === 'score') return (b.score ?? -1) - (a.score ?? -1) || byName(a, b);
    if (sort === 'last') return Date.parse(b.last_at ?? '') - Date.parse(a.last_at ?? '') || byName(a, b);
    return byName(a, b);
  });
}
export const sortKey = (value: unknown): SortKey => typeof value === 'string' && value in SORTS ? value as SortKey : 'name';
export const statusFilter = (kind: ResultKind, value: unknown): string => typeof value === 'string' && STATUS_FILTERS[kind].includes(value) ? value : '';

const lines = (rows: (string | number | null | undefined)[][]) => '﻿' + rows.map(row => row.map(cell => csvCell(cell ?? '')).join(',')).join('\r\n') + '\r\n';
/** The learner table of one activity as a CSV (opened in Excel: UTF-8 with a mark, every cell quoted, formula prefixes neutralised). */
export function resultsCsv(results: ActivityResults): string {
  if (results.kind === 'feedback') {
    return lines([['التقييم', 'عدد الاستجابات'], ...[1, 2, 3, 4, 5].map((rating, index) => [rating, results.summary.distribution?.[index] ?? 0])]);
  }
  const full = results.kind === 'assignment' ? results.full_score : results.rows.find(row => row.full)?.full ?? results.full_score;
  return lines([
    ['اسم المتدرب', 'الحالة', 'عدد المحاولات', 'آخر تسليم', 'الدرجة', 'الدرجة الكاملة', 'النتيجة'],
    ...results.rows.map(row => [row.full_name, STATUS_LABELS[row.status] ?? row.status, row.attempts, row.last_at ?? '', row.score ?? '', row.full ?? full ?? '', passLabel(row.passed)]),
  ]);
}
export function matrixCsv(matrix: LearningMatrix): string {
  return lines([
    ['اسم المتدرب', 'نسبة الحضور ٪', ...matrix.items.flatMap(item => [`${item.title} — الحالة`, `${item.title} — الدرجة من ${item.full}`])],
    ...matrix.rows.map(row => [row.full_name, row.attendance_percent ?? '', ...matrix.items.flatMap(item => {
      const cell = row.cells[item.id];
      return [STATUS_LABELS[cell?.status ?? ''] ?? '', cell?.score ?? ''];
    })]),
  ]);
}
