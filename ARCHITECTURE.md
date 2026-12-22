# بنية منصة راز

لمن يعمل على الكود. للتشغيل والفحوص راجع [README.md](README.md).

## الصورة العامة

```mermaid
flowchart LR
  B[المتصفح] --> V[Next.js على Vercel]
  V -->|RPC بجلسة المستخدم| DB[(Postgres في Supabase)]
  V -->|إدارة الحسابات| E[دالة admin-users]
  E --> A[Supabase Auth]
  E --> DB
  B -->|الدخول وكلمة المرور| A
  B -->|رفع المرفقات وتنزيلها| S[Storage]
  DB -.-> N[دالة send-notifications غير مفعلة] -.-> R[Resend]
```

## القاعدة الأساسية

**قاعدة البيانات هي التي تقرر من يستطيع ماذا.** الواجهة تخفي ما لا يملكه المستخدم فقط، وكل عملية تُفحص صلاحيتها داخل دالة القاعدة. تطبيق الويب لا يملك مفتاح إدارة.

## تنظيم الكود

```text
src/app/          المسارات: العامة، ثم المتدرب (/access /account /my-courses /enroll /help)،
                  ثم المدرب (/trainer)، ثم الإدارة (/admin ومعها /staff/access)
src/components/   مكونات الواجهة
src/lib/          منطق العمل:
  access/         الهوية والصلاحيات والأدوار وسجل الإجراءات
  training/       الدورات والدفعات والجلسات والمدربون
  enrollments/    التسجيل وكشوفه
  learner/        صفحات المتدرب
  product/        التعلّم والشهادات والملفات والتقارير وPDF (خلف RAZ_PRODUCT_MODULES_ENABLED)
  admin-users/    إدارة الحسابات
  supabase/       عملاء Supabase
supabase/         migrations وfunctions وops (خطوات تُنفذ يدويًا)
tests/            اختبارات القواعد وقاعدة البيانات
scripts/          الفحوص المستخدمة محليًا وفي CI
reference/        النموذج المرجعي الأصلي، للمراجعة فقط
```

## مسار الطلب

1. **`src/proxy.ts`** يجدد جلسة الدخول على المسارات الخاصة فقط. لا يقرر صلاحية.
2. **الصفحة** تستدعي `requireStaff(permission)` أو `requireLearner()` من `src/lib/access/server.ts`.
3. **`readAccess()`** يتحقق من المستخدم ثم يقرأ `access_context` من القاعدة. النتيجة محفوظة داخل الطلب الواحد بـ`cache()`، ولا تبقى بين الطلبات أو المستخدمين.
4. **القراءة** بدوال RPC تحمل جلسة المستخدم.
5. **الكتابة** بإجراءات خادم (`'use server'`): تتحقق من المدخلات والجلسة والصلاحية، ثم تستدعي دالة RPC، ثم تعيد بناء الصفحات المتأثرة.
6. **التصدير وملفات PDF** في `route.ts`.

**تجديد الجلسة في الوسيط وحده.** عملاء الخادم يرفضون التجديد (`src/lib/supabase/refresh-guard.ts`)، لأن مكون الخادم لا يضمن حفظ الكعكة الجديدة فتنتهي جلسة المستخدم. المسار الخاص الجديد الذي يقرأ الجلسة يُضاف إلى `matcher` في `src/proxy.ts`.

## قاعدة البيانات

- **`public`:** أربعة جداول (`profiles` و`courses` و`offerings` و`enrollments`) ودوال RPC.
- **`private`:** بقية الجداول، وعليها RLS مفعل ومفروض دون سياسات، فلا يُوصل إليها إلا عبر الدوال.

النمط المتبع للدوال:

```sql
create function private.do_thing(...) returns jsonb
language plpgsql security definer set search_path='' as $$
  -- فحص الصلاحية، ثم العمل، ثم private.write_audit(...)
$$;

create function public.do_thing(...) returns jsonb
language sql security invoker set search_path='' as $$ select private.do_thing(...) $$;

revoke all on function private.do_thing(...), public.do_thing(...) from public, anon, authenticated, service_role;
grant execute on function private.do_thing(...), public.do_thing(...) to authenticated;
```

الزائر غير المسجل لا ينفذ إلا دوال الكتالوج والتحقق من الشهادة والنصوص القانونية وبيانات الجهة.

التعديلات على السجلات المشتركة ترسل رقم الإصدار (`version`)، ويُرفض التعديل إن تغير السجل منذ قراءته.

أسماء ملفات الترحيل تطابق سجل الترحيلات في Supabase. راجع قواعد العمل في README.

## الهوية والصلاحيات

- قائمة الصلاحيات في `src/lib/access/permissions.ts`، وتطابقها `private.permission_catalog` (يقارنهما اختبار).
- الأدوار تُنشأ من `/admin/roles`، و`system_admin` يملك كل الصلاحيات.
- الدخول بالبريد وكلمة المرور. الاسمان `aal` و`mfa_recent` بقايا عقد أقدم، ولا يعنيان وجود تحقق ثنائي.
- إنشاء الحسابات وتغيير البريد وكلمة المرور المؤقتة والتعطيل عبر دالة `admin-users`. مفتاح `service_role` داخلها فقط، وتستدعيها المنصة بجلسة المدير.

## الملفات

- `course-covers`: أغلفة الدورات، عام. الرفع بإجراء خادم يتحقق من نوع الملف من محتواه.
- `raz-files`: المرفقات، خاص. الرفع والتنزيل من المتصفح بروابط موقعة مؤقتة، وقواعد القراءة في القاعدة.

## الكتالوج العام والتخزين المؤقت

`src/lib/catalog-cache.ts` يخزن الصفحة الأولى من الكتالوج والصفحة الافتراضية لكل دورة فقط، لمدة 60 ثانية. البحث والتصفية لا يُخزنان. أي تعديل يراه الزائر يجب أن يستدعي `revalidateCatalog()`.

## الإشعارات

تُكتب الرسائل في `private.notification_outbox`. إرسالها يحتاج Resend ونشر `send-notifications` ثم `supabase/ops/notifications-activation.sql` ثم `notifications-schedule.sql`. لم تُفعّل بعد.

## حمايات في البناء والمتصفح

- رؤوس الأمان وCSP في `src/lib/security-headers.ts`. بقاء `unsafe-inline` للسكربتات مقصود لتبقى الصفحات العامة قابلة للتخزين المؤقت.
- `next.config.ts` يوقف البناء إن وُضع مفتاح سري في المتغير العام.
- `src/lib/deployment-target.ts` يمنع فرعين محددين للاختبار من البناء على غير قاعدة الاختبار. لا تغيّر أسماءهما دون اختباراتهما.

## الاختبارات وCI

- `tests/*.test.ts` بمشغّل Node. `tests/helpers/database.ts` يطبق كل الترحيلات على PGlite مع بدائل مبسطة لـAuth وStorage.
- بعض الاختبارات تقرأ نص الملفات المصدرية، فتغيير عنوان أو اسم في الواجهة قد يتطلب تحديث اختباره.

| الملف | ما يفحصه |
|---|---|
| `.github/workflows/ci.yml` | على Node 22 و24: الأنواع والاختبارات والبناء وحجم ملفات المتصفح (230kB للصفحة) وHTTP |
| `.github/workflows/auth-integration-qa.yml` | Supabase محلي مؤقت: المصادقة والأمان، وفحص المتصفح لكل دور |
| `.github/workflows/postgres-qa.yml` | PostgreSQL 17 حقيقي: التزامن والاستعادة |
