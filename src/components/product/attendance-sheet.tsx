'use client';
import { useActionState, useState } from 'react';
import { saveAttendance } from '@/lib/product/actions';
import type { LearningWorkspace, ProductResult } from '@/lib/product/types';
import { AttendanceEditor } from './attendance-editor';

type Row = LearningWorkspace['attendance'][number];
type Session = LearningWorkspace['sessions'][number];
const localTime = (iso: string) => new Date(Date.parse(iso) + 10800000).toISOString().slice(0, 19);
const minutes = (seconds: number) => Math.round(seconds / 60).toLocaleString('ar-SA');

function state(row?: Row): 'none' | 'full' | 'partial' | 'absent' | 'review' {
  if (!row) return 'none';
  if (row.needs_review) return 'review';
  if (row.attended_seconds <= 0) return 'absent';
  return row.attended_seconds >= row.scheduled_seconds ? 'full' : 'partial';
}
const LABELS = { none: 'لم يُسجّل', full: 'حضر كاملًا', partial: 'حضر جزئيًا', absent: 'غاب', review: 'تغيّر موعد الجلسة — راجع الحضور' };

function MarkButton({ offering, enrollment, session, version, kind, current, learner }: {
  offering: string; enrollment: string; session: Session; version: number; kind: 'full' | 'absent'; current: boolean; learner: string;
}) {
  const [result, submit, pending] = useActionState<ProductResult, FormData>(saveAttendance, {});
  const label = kind === 'full' ? 'حضر كاملًا' : 'غاب';
  return <form action={submit} className="attendance-mark">
    <input type="hidden" name="offering_id" value={offering} /><input type="hidden" name="enrollment_id" value={enrollment} />
    <input type="hidden" name="session_id" value={session.id} /><input type="hidden" name="version" value={version} />
    {kind === 'full' ? <><input type="hidden" name="interval_start" value={localTime(session.starts_at)} /><input type="hidden" name="interval_end" value={localTime(session.ends_at)} /></> : <input type="hidden" name="absent" value="on" />}
    <input type="hidden" name="reason" value={kind === 'full' ? 'تسجيل حضور كامل من كشف الحضور' : 'تسجيل غياب من كشف الحضور'} />
    <button type="submit" className={`attendance-choice ${current ? `is-${kind}` : ''}`} aria-pressed={current} disabled={pending} aria-label={`${label}: ${learner}`}>{pending ? 'جارٍ الحفظ…' : label}</button>
    {result.error && <span role="alert" className="attendance-error">{result.error}</span>}
  </form>;
}

export function AttendanceSheet({ offering, workspace }: { offering: string; workspace: LearningWorkspace }) {
  const now = Date.now();
  const sessions = [...workspace.sessions].sort((a, b) => a.starts_at.localeCompare(b.starts_at));
  const defaultSession = [...sessions].reverse().find(s => Date.parse(s.starts_at) <= now) ?? sessions[0];
  const [sessionId, setSessionId] = useState(defaultSession?.id ?? '');
  const session = sessions.find(s => s.id === sessionId);
  if (!workspace.learners.length || !session) return <p className="training-quiet-empty">يظهر كشف الحضور بعد وجود متدربين مسجلين وجلسات.</p>;
  const rows = workspace.learners.map(learner => ({ learner, row: workspace.attendance.find(r => r.enrollment_id === learner.id && r.session_id === session.id) }));
  const recorded = rows.filter(r => r.row).length;
  return <div className="attendance-sheet">
    <div className="attendance-toolbar">
      <label>الجلسة<select value={sessionId} onChange={event => setSessionId(event.target.value)}>{sessions.map((s, i) => <option key={s.id} value={s.id}>{`${(i + 1).toLocaleString('ar-SA')}. ${s.title} — ${new Intl.DateTimeFormat('ar-SA', { timeZone: 'Asia/Riyadh', calendar: 'gregory', dateStyle: 'medium', timeStyle: 'short' }).format(new Date(s.starts_at))}`}</option>)}</select></label>
      <p className="hint" role="status">سُجّل الحضور لـ {recorded.toLocaleString('ar-SA')} من {rows.length.toLocaleString('ar-SA')} متدربًا. يُحفظ كل اختيار فورًا.</p>
    </div>
    <ul className="attendance-list">{rows.map(({ learner, row }) => {
      const current = state(row);
      return <li key={learner.id}>
        <span className="attendance-avatar" aria-hidden="true">{(learner.full_name || 'م').trim().charAt(0)}</span>
        <div className="attendance-person"><strong>{learner.full_name || 'متدرب بلا اسم'}</strong><span className={`attendance-state state-${current}`}>{LABELS[current]}{row && current === 'partial' ? ` · ${minutes(row.attended_seconds)} من ${minutes(row.scheduled_seconds)} دقيقة` : ''}</span></div>
        <div className="attendance-actions" role="group" aria-label={`حضور ${learner.full_name || 'المتدرب'}`}>
          <MarkButton key={`f-${session.id}-${row?.version ?? 0}`} offering={offering} enrollment={learner.id} session={session} version={row?.version ?? 0} kind="full" current={current === 'full'} learner={learner.full_name} />
          <MarkButton key={`a-${session.id}-${row?.version ?? 0}`} offering={offering} enrollment={learner.id} session={session} version={row?.version ?? 0} kind="absent" current={current === 'absent'} learner={learner.full_name} />
        </div>
      </li>;
    })}</ul>
    <details className="attendance-advanced"><summary>حضر جزئيًا أو تأخر؟ سجّل أوقات الدخول والخروج</summary><AttendanceEditor offering={offering} workspace={workspace} /></details>
  </div>;
}
