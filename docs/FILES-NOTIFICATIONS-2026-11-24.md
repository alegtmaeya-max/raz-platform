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
