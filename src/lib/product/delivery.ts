import { normalizeDigits } from '@/lib/training/validation';
import { csvCell } from './report';

export type DeliveryStatus = 'not_started' | 'running' | 'ended' | 'ended_early' | 'not_delivered';
export const DELIVERY_LABELS: Record<DeliveryStatus, string> = {
  not_started: 'لم تبدأ', running: 'جارية', ended: 'انتهت في الموعد', ended_early: 'انتهت مبكرًا', not_delivered: 'لم تُقدَّم',
};
export type SessionDelivery = {
  id: string; title: string; starts_at: string; ends_at: string; version: number; status: DeliveryStatus;
  started_at: string | null; ended_at: string | null; ended_early: boolean; end_note: string | null; trainer_name: string | null;
  can_start: boolean; can_end: boolean;
};
export type OfferingDeliveries = { now: string; can_correct: boolean; trainers: Array<{ id: string; name: string }>; sessions: SessionDelivery[] };

export const ENROLLMENT_LABELS: Record<string, string> = { pending: 'بانتظار التأكيد', active: 'نشط', completed: 'أتمّ الدورة', cancelled: 'ملغى', withdrawn: 'منسحب', expired: 'منتهي' };
export type RosterRow = {
  enrollment_id: string; full_name: string; email: string | null; phone: string | null; status: string;
  attendance_percent: number | string | null; assignments_done: number; assessments_done: number;
};
export type Roster = { offering_id: string; generated_at: string; assignments_total: number; assessments_total: number; rows: RosterRow[] };

const fold = (value: string) => normalizeDigits(value).toLocaleLowerCase('ar').replace(/[ً-ٰٟ]/g, '').replace(/[أإآ]/g, 'ا').replace(/\s+/g, ' ').trim();
/** Name / e-mail / phone search (case, diacritics and Arabic-Indic digits do not matter). An empty query keeps everyone. */
export function filterRoster(rows: RosterRow[], query: string): RosterRow[] {
  const needle = fold(query);
  if (!needle) return rows;
  return rows.filter(row => [row.full_name, row.email ?? '', row.phone ?? ''].some(field => fold(field).includes(needle)));
}

/** The whole roster of the offering as a CSV (UTF-8 with a mark for Excel; every cell quoted; formula prefixes neutralised). */
export function rosterCsv(roster: Roster): string {
  const header = ['اسم المتدرب', 'البريد الإلكتروني', 'رقم الجوال', 'حالة التسجيل', 'نسبة الحضور حتى الآن ٪',
    `واجبات منجزة (من ${roster.assignments_total})`, `اختبارات منجزة (من ${roster.assessments_total})`];
  const rows = roster.rows.map(row => [row.full_name, row.email ?? '', row.phone ?? '', ENROLLMENT_LABELS[row.status] ?? row.status,
    row.attendance_percent ?? '', row.assignments_done, row.assessments_done]);
  return '﻿' + [header, ...rows].map(line => line.map(cell => csvCell(cell ?? '')).join(',')).join('\r\n') + '\r\n';
}
