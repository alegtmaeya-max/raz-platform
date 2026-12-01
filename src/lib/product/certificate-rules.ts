import { UUID_PATTERN } from '@/lib/training/validation';

/** Who a rule applies to. The most specific saved rule wins: offering, then course, then default, then the built-in one. */
export type RuleScope = 'default' | 'course' | 'offering';
export const BUILT_IN_RULE = { min_attendance_bps: 7500, require_assessments: false, require_assignments: false } as const;
export const MIN_ATTENDANCE_BPS = 5000;
export const MAX_ATTENDANCE_BPS = 10000;

export type RuleInForce = { scope: RuleScope | 'built_in'; version: number; min_attendance_bps: number; require_assessments: boolean; require_assignments: boolean };
type RuleBody = { version: number; min_attendance_bps: number; require_assessments: boolean; require_assignments: boolean; note: string; created_at: string };
export type RulesOverview = {
  built_in: RuleInForce;
  default: RuleBody | null;
  courses: Array<RuleBody & { course_id: string; title: string }>;
  offerings: Array<RuleBody & { offering_id: string; title: string; starts_at: string; ends_at: string }>;
};

const isRecord = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);
const isBody = (v: unknown): v is RuleBody => isRecord(v) && typeof v.version === 'number' && typeof v.min_attendance_bps === 'number'
  && typeof v.require_assessments === 'boolean' && typeof v.require_assignments === 'boolean';
export const isRuleInForce = (v: unknown): v is RuleInForce => isRecord(v) && typeof v.scope === 'string' && typeof v.version === 'number'
  && typeof v.min_attendance_bps === 'number' && typeof v.require_assessments === 'boolean' && typeof v.require_assignments === 'boolean';
export const isRulesOverview = (v: unknown): v is RulesOverview => isRecord(v) && isRuleInForce(v.built_in) && (v.default === null || isBody(v.default))
  && Array.isArray(v.courses) && v.courses.every((c) => isBody(c) && typeof (c as { course_id?: unknown }).course_id === 'string')
  && Array.isArray(v.offerings) && v.offerings.every((o) => isBody(o) && typeof (o as { offering_id?: unknown }).offering_id === 'string');

export type RuleTarget = { scope: RuleScope; id: string };
/** The select value is "default", "course:<uuid>" or "offering:<uuid>". Anything else is rejected. */
export function parseRuleTarget(value: unknown): RuleTarget | null {
  if (value === 'default') return { scope: 'default', id: '' };
  if (typeof value !== 'string') return null;
  const [scope, id, ...rest] = value.split(':');
  if (rest.length || (scope !== 'course' && scope !== 'offering') || !id || !UUID_PATTERN.test(id)) return null;
  return { scope, id };
}
export const ruleTargetValue = (t: RuleTarget) => t.scope === 'default' ? 'default' : `${t.scope}:${t.id}`;

/** "80" or "87.5" (up to two decimals) as basis points. Returns null when it is not a number in the allowed range. */
export function percentToBps(value: unknown): number | null {
  if (typeof value !== 'string') return null;
  const clean = value.trim().replace(/٫/g, '.');
  if (!/^\d{1,3}(\.\d{1,2})?$/.test(clean)) return null;
  const bps = Math.round(Number(clean) * 100);
  return bps >= MIN_ATTENDANCE_BPS && bps <= MAX_ATTENDANCE_BPS ? bps : null;
}
export const bpsToPercent = (bps: number) => String(bps / 100);

export type RuleInput = { target: RuleTarget; min_attendance_bps: number; require_assessments: boolean; require_assignments: boolean; reason: string };
export function parseRuleForm(form: FormData): RuleInput | { error: string } {
  const target = parseRuleTarget(form.get('target'));
  if (!target) return { error: 'اختر القاعدة التي تحفظها من القائمة.' };
  const min = percentToBps(form.get('min_attendance'));
  if (min === null) return { error: 'اكتب نسبة الحضور رقمًا بين 50 و100.' };
  const reasonValue = form.get('reason');
  const reason = typeof reasonValue === 'string' ? reasonValue.trim() : '';
  if (reason.length < 3 || reason.length > 500) return { error: 'اكتب سبب التعديل من 3 إلى 500 حرف.' };
  return { target, min_attendance_bps: min, require_assessments: form.get('require_assessments') === 'on', require_assignments: form.get('require_assignments') === 'on', reason };
}

const percentText = (bps: number) => `${(bps / 100).toLocaleString('ar-SA')}٪`;
/** One line that says what a rule asks for, used on the rules page and on the offering page. */
export function describeRule(rule: { min_attendance_bps: number; require_assessments: boolean; require_assignments: boolean }): string {
  const extra = [rule.require_assessments && 'اجتياز كل الاختبارات', rule.require_assignments && 'اعتماد كل التكاليف'].filter(Boolean);
  return `حضور لا يقل عن ${percentText(rule.min_attendance_bps)}${extra.length ? ` + ${extra.join(' + ')}` : ''}`;
}
export const RULE_SCOPE_LABEL: Record<RuleInForce['scope'], string> = { offering: 'قاعدة هذه الدفعة', course: 'قاعدة الدورة', default: 'القاعدة الافتراضية', built_in: 'القاعدة الداخلية' };
