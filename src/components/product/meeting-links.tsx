import { ActionForm } from './action-form';
import { saveMeetingLink } from '@/lib/product/actions';
import { isSessionMeeting, type SessionMeeting } from '@/lib/product/meeting-links';
import type { LearningWorkspace } from '@/lib/product/types';
import { serverSupabase } from '@/lib/supabase/server';
import { formatDateTime } from '@/lib/format/locale';

const weekday = new Intl.DateTimeFormat('ar-SA-u-ca-gregory-nu-latn', { weekday: 'long', timeZone: 'Asia/Riyadh' });
const when = { format: (date: Date) => `${weekday.format(date)} ${formatDateTime(date)}` };

// Online sessions: staff manage the link per session; learners get a join button only
// during the window the database allows (30 minutes before the start until the end).
export async function MeetingLinksPanel({ offering, workspace }: { offering: string; workspace: LearningWorkspace }) {
  if (!workspace.sessions.length) return null;
  const db = await serverSupabase();
  const { data } = db ? await db.rpc('session_meeting_links', { target_offering: offering }) : { data: [] };
  const rows = new Map<string, SessionMeeting>((Array.isArray(data) ? data : []).filter(isSessionMeeting).map(row => [row.session_id, row]));
  if (!workspace.can_edit && ![...rows.values()].some(row => row.has_link)) return null;
  return <section className="panel"><h2>روابط اللقاءات المباشرة</h2>
    {workspace.can_edit && <p className="hint">يظهر الرابط للمتدربين المسجلين قبل بداية الجلسة بنصف ساعة حتى نهايتها. المسموح: Zoom وMicrosoft Teams وGoogle Meet عبر https.</p>}
    {workspace.sessions.map(session => {
      const row = rows.get(session.id);
      return <article className="product-card" key={session.id}><h3>{session.title}</h3>
        <p className="hint">{when.format(new Date(session.starts_at))}</p>
        {workspace.can_edit
          ? <ActionForm action={saveMeetingLink} label="حفظ الرابط">
              <input type="hidden" name="offering_id" value={offering}/><input type="hidden" name="session_id" value={session.id}/>
              <label>رابط اللقاء (اتركه فارغًا لإزالته)<input name="link" type="url" inputMode="url" maxLength={500} dir="ltr" defaultValue={row?.url ?? ''} key={row?.url ?? 'empty'}/></label>
            </ActionForm>
          : row?.url
            ? <a className="button" href={row.url} target="_blank" rel="noopener noreferrer">انضم إلى اللقاء</a>
            : row?.has_link ? <p>يظهر رابط الانضمام قبل بداية الجلسة بنصف ساعة.</p> : <p>لم يُضف رابط لهذه الجلسة.</p>}
      </article>;
    })}
  </section>;
}
