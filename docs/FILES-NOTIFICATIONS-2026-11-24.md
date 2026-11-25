# الإشعارات بالبريد ورفع الملفات — التصميم المعتمد (٢٤ نوفمبر ٢٠٢٦)

الفرع: `codex/files-notifications-20261124`. ترحيلات للأمام فقط؛ التطبيق على qa فقط، وdev/الإنتاج بموافقة صريحة.

## الإشعارات
1. الجدولة: `pg_cron` كل دقيقة + `pg_net` يستدعي Edge Function للإرسال عبر HTTP API للمزود. لا Vercel Cron. مفتاح المزود في أسرار Edge Function لا في القاعدة. تفعيل pg_cron/pg_net على qa فقط الآن.
2. outbox: `user_id` لا البريد، مفتاح منع تكرار فريد، `FOR UPDATE SKIP LOCKED`، backoff، حالة فشل نهائي ظاهرة للإدارة، تنظيف بعد مدة.
3. القوالب: نص + HTML بسيط `dir="rtl"`، بلا صور ولا تتبع.
4. المحوّل: Resend مبدئيًا خلف واجهة قابلة للاستبدال، حتى يؤكد صاحب المشروع المزود.

## الملفات
1. لا service role في التطبيق إطلاقًا. الصلاحيات بسياسات RLS على `storage.objects` تستدعي الدوال الخاصة الموجودة. الروابط الموقعة بجلسة المستخدم.
2. الرفع مباشر من المتصفح برابط رفع موقّع، لا عبر خادم Next.
3. `file_size_limit` و`allowed_mime_types` على الحاوية + فحص خادمي. منع HTML/SVG/JS. تنزيل `attachment`. اسم التخزين UUID. `upsert=false`. ملف التسليم مرتبط بالمحاولة وغير قابل للتعديل.

## الحالة (٢٤ نوفمبر)
| البند | الحالة |
|---|---|
| ترحيل `20261124120000_notification_outbox` | مطبّق على **qa فقط** (md5 مطابق)؛ لم يُطبَّق على dev/الإنتاج |
| pg_cron / pg_net | مفعّلان على qa فقط؛ **الجدولة لم تُفعَّل بعد** |
| Edge Function `send-notifications` | منشورة على qa (`verify_jwt=false` لأنها تتحقق من سر مشترك بنفسها)؛ تُرجع 401 دون السر و`skipped` دون مفتاح المزود |
| اختبارات | `tests/notification-outbox.test.ts` (٥) و`tests/notification-templates.test.ts` (٤) |
| غير مختبر آليًا بعد | trigger تقييم الواجب (مكتوب، يحتاج حالة اختبار) |

### ما ينتظر إدخالًا يدويًا (لا تمرّ القيم عبر Claude)
1. `NOTIFICATIONS_SECRET` في أسرار Edge Function، ونفس القيمة في Vault باسم `notifications_function_secret`، وعنوان الدالة باسم `notifications_function_url`.
2. `RESEND_API_KEY` و`MAIL_FROM` و`SITE_URL` (بعد تأكيد المزود ونطاق الإرسال).
3. بعدها تُنفَّذ `supabase/ops/notifications-schedule.sql` على qa.

## الملفات — الحالة
| البند | الحالة |
|---|---|
| ترحيل `20261124140000_private_files` | مطبّق على **qa فقط** (md5 مطابق): حاوية `raz-files` خاصة (10 م.ب، 7 أنواع)، جدول `learning_files`، سياستا `storage.objects` للرفع والقراءة |
| الواجهة | `FileAttachments` في بطاقة المادة (مدرب: رفع/إزالة، متدرب: تنزيل) وفي تسليم الواجب (رفع حتى 5 ملفات قبل التسليم، وتثبت مع النسخة) وفي مراجعة المدرب |
| الاختبارات | `tests/private-files.test.ts` (٥) و`tests/file-types.test.ts` (٣)؛ المجموع 308 (305 ناجحة، 3 متخطاة) |
| معرّف التسليم | مشتق ثابتًا من (الواجب، المتدرب، رقم المحاولة) كي لا تضيع الملفات عند تحديث الصفحة |

### حدود معروفة / للمتابعة
- لم يُجرَّب الرفع الفعلي من متصفح حقيقي على qa بعد (الاختبارات تحاكي طبقة التخزين)؛ يلزم اختبار يدوي أو آلي على معاينة qa.
- الملفات المرفوعة غير المؤكدة أو المزالة تبقى كائنات في التخزين؛ تنظيفها المادي يحتاج مهمة مجدولة (لم تُبنَ بعد).
- عند ضبط CSP (المرحلة ٢) يجب السماح بـ `connect-src` لنطاق Supabase Storage.
- لا فحص فيروسات؛ الحماية بقائمة أنواع، وتنزيل `attachment`، وعدم تقديم الملفات من نطاق التطبيق.

## نشر دالة الإرسال
الدالة تتحقق من السر المشترك `x-notifications-secret` بنفسها لأن `pg_net` لا يرسل JWT، لذلك تُنشر **دون تحقق JWT**:

```
supabase functions deploy send-notifications --no-verify-jwt --project-ref <ref>
```

- `tests/integration/supabase/config.toml` يحمل `[functions.send-notifications] verify_jwt = false` للمكدس المحلي.
- بدون `--no-verify-jwt` تُرفض مكالمات `pg_net` بـ 401 من البوابة قبل وصولها للدالة.
- على qa نُشرت عبر أداة Supabase بـ `verify_jwt=false`؛ يُعاد النشر بالواجهة المعتمدة (CLI) عند إعداد الإنتاج.

## اختبارات CI المرتبطة
- `scripts/check-postgres.mjs`: مخطط `storage` بنيوي قبل تطبيق الترحيلات (نفس شكل `tests/helpers/database.ts`).
- `tests/integration/supabase/config.toml`: `[storage] enabled = true` (الترحيل ينشئ الحاوية والسياسات عند بدء المكدس).
- `scripts/check-auth-integration.mjs` الحالة `private-storage-policies-block-other-users-through-real-storage-api`: عبر خدمة Storage الحقيقية، متدرب غير مرتبط وزائر مجهول لا يحصلان على رابط رفع ولا يرفعان مباشرة ولا يقرآن ولا يحصلان على رابط تنزيل؛ لا استبدال ولا حذف حتى من الرافع؛ الحاوية خاصة وبلا HTML/SVG/JS.

## المتبقي (مضاف)
1. **تنظيف الملفات المعلقة والمزالة:** مهمة مجدولة تحذف فيزيائيًا كائنات التخزين لملفات `pending` الأقدم من 24 ساعة (رفع لم يُؤكَّد) وملفات المواد `removed` بعد مدة احتفاظ، ثم تنظف صفوف `learning_files` المقابلة. تُنفَّذ من Edge Function لأن حذف الكائنات يحتاج واجهة Storage. ملفات التسليم المرتبطة بمحاولة لا تُحذف.
2. **حذف بيانات صاحب الطلب:** إجراء مُدار لحذف/إخفاء هوية بيانات متدرب بناءً على طلبه (حسابه، تسجيلاته، ملفاته، إشعاراته) مع الإبقاء على ما يوجبه النظام (سجل التدقيق والشهادات المصدرة وفق السياسة). **لا يُبنى قبل اعتماد نص سياسة الخصوصية** لأن مدد الاحتفاظ والاستثناءات تأتي منه.

## Addendum 25 Nov 2026: stale notifications and enrolled-learner storage test

Migration `20261125100000_notification_staleness.sql` (forward only; not yet applied to any database):
- New status `expired`. Before each claim, queued rows are expired and never sent when they are
  session reminders whose session has already started, or any row older than 72 hours (non-reminder kinds).
  A backlog built up before sending is enabled is handled separately by the one-time activation step (see revised rules below).
- The 72-hour limit is a constant inside `private.notification_expire_stale()`; change it in a new migration if needed.
- Expired rows are kept 30 days then removed by the nightly cleanup; `notification_health()` reports an `expired` count.
- Tests: `tests/notification-staleness.test.ts` (PGlite).

Real-Storage integration (`scripts/check-auth-integration.mjs`): the storage case now also covers an enrolled learner
(fixture enrollment inserted by SQL): signed URL and download succeed with the right size; overwrite and delete are
refused; after the enrollment is cancelled, signed URL and download are denied. This case runs only in CI (local Supabase stack).

### Revised expiry rules (25 Nov 2026, owner decision)
- `session_reminder`: expires when the session starts.
- All other kinds: expire after **72 hours** (not 6), so a provider outage shorter than three days does not silently drop certificate or support notices.
- Backlog before sending is first enabled: handled by a one-time step, `supabase/ops/notifications-activation.sql`, which marks everything still queued as `expired`.
  Activation procedure per environment: (1) migrations applied, (2) secrets entered, (3) run `notifications-activation.sql`, (4) run `notifications-schedule.sql`, (5) end-to-end send test.
- `notification_health()` now returns `recent_expired` (id, kind, attempts, reason, created_at; no addresses or content) next to `recent_failures`.
