import assert from 'node:assert/strict';
import test from 'node:test';
import { renderNotification } from '../supabase/functions/_shared/notification-templates';
import { resendProvider } from '../supabase/functions/_shared/email-provider';
import { dispatch } from '../supabase/functions/_shared/dispatch';

const id = '11111111-1111-4111-8111-111111111111';
const site = 'https://raz.example.sa/';

test('every kind renders RTL html, text and a same-site link, with no images or tracking', () => {
  const payloads: Record<string, Record<string, unknown>> = {
    enrollment_confirmed: { offering_id: id, course_title: 'دورة', starts_at: '2099-01-10T09:00:00Z' },
    session_reminder: { offering_id: id, course_title: 'دورة', session_title: 'الجلسة الأولى', starts_at: '2099-01-10T09:00:00Z' },
    submission_reviewed: { offering_id: id, assignment_title: 'واجب', decision: 'graded' },
    certificate_issued: { offering_id: id, course_title: 'دورة' },
    support_replied: { ticket_id: id },
  };
  for (const [kind, payload] of Object.entries(payloads)) {
    const mail = renderNotification(kind, payload, 'سارة', site)!;
    assert.ok(mail.subject.length > 3, kind);
    assert.match(mail.html, /dir="rtl"/); assert.doesNotMatch(mail.html, /<img|<script|<style|<link/i);
    assert.match(mail.text, /https:\/\/raz\.example\.sa\/(my-courses|help)/);
    assert.doesNotMatch(mail.text, /\/\/raz\.example\.sa\/\//);
  }
  assert.equal(renderNotification('nope', {}, null, site), null);
});

test('payload text is escaped and cannot inject markup or headers', () => {
  const mail = renderNotification('certificate_issued', { course_title: '<b>x</b>\r\nBcc: a@b.c' }, '"><script>1</script>', site)!;
  assert.doesNotMatch(mail.html, /<b>x|<script/);
  assert.doesNotMatch(mail.subject, /[\r\n]/);
});

test('resend adapter separates transient from permanent failures and sends an idempotency key', async () => {
  const calls: any[] = [];
  const make = (status: number) => resendProvider('k', 'راز <no-reply@raz.example.sa>', undefined, (async (_url: any, init: any) => { calls.push(init); return new Response('{}', { status }); }) as any);
  const mail = { to: 'a@b.sa', subject: 's', text: 't', html: 'h', idempotencyKey: id };
  assert.deepEqual(await make(200).send(mail), { ok: true });
  assert.deepEqual(await make(422).send(mail), { ok: false, permanent: true, error: 'provider status 422' });
  assert.deepEqual(await make(429).send(mail), { ok: false, permanent: false, error: 'provider status 429' });
  assert.deepEqual(await make(503).send(mail), { ok: false, permanent: false, error: 'provider status 503' });
  assert.equal(calls[0].headers['idempotency-key'], id);
  assert.equal(JSON.parse(calls[0].body).to[0], 'a@b.sa');
});

test('dispatch skips rows without a confirmed email and never throws on unknown kinds', async () => {
  const sent: string[] = [];
  const provider = { async send(m: any) { sent.push(m.to); return { ok: true as const }; } };
  const out = await dispatch([
    { id: 'a', kind: 'certificate_issued', payload: { course_title: 'x' }, attempts: 1, email: 'a@b.sa', name: null },
    { id: 'b', kind: 'certificate_issued', payload: {}, attempts: 1, email: null, name: null },
    { id: 'c', kind: 'unknown', payload: {}, attempts: 1, email: 'c@d.sa', name: null },
  ], provider, site);
  assert.deepEqual(sent, ['a@b.sa']);
  assert.deepEqual(out.map(o => [o.id, o.delivered, o.permanent]), [['a', true, false], ['b', false, false], ['c', false, true]]);
});

test('the organization name replaces the default signature and is escaped', () => {
  const mail = renderNotification('certificate_issued', { course_title: 'x' }, null, 'https://example.test', 'جهة <تجريبية>')!;
  assert.ok(mail.text.trimEnd().endsWith('جهة <تجريبية>'));
  assert.ok(mail.html.includes('جهة &lt;تجريبية&gt;') && !mail.html.includes('<تجريبية>'));
  assert.ok(renderNotification('certificate_issued', { course_title: 'x' }, null, 'https://example.test')!.text.includes('مركز راز للتدريب'));
});
