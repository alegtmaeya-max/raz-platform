# تجهيز بيئة الإنتاج — منصة راز

الحزمة 13، ٢١ ديسمبر ٢٠٢٦. هذا دليل تشغيل لإنشاء بيئة الإنتاج أول مرة، ولربط الدومين، وللنسخ الاحتياطي والرجوع. لا يحوي أي سر: كل قيمة سرية تُكتب في لوحة المزوّد مباشرة ولا تُرسل في محادثة ولا تُحفظ في المستودع.

في آخر كل مرحلة يوجد فحص. الفحص النهائي هو:

```bash
SUPABASE_ACCESS_TOKEN=<رمز شخصي من supabase.com/dashboard/account/tokens> \
  node scripts/check-production-config.mjs https://<الدومين>
```

يقرأ السكربت فقط (طلبات GET)، ويفشل إن نقص أي بند. قبل موافقة الفهرسة أضف `--allow-noindex`. بلا رمز Supabase يفشل كذلك، إلا مع `--public-only` فيعرض البنود الخاصة «لم يُتحقق منها».

## الترتيب

1. الدومين، وVercel Pro، وSupabase Pro.
2. مشروع Supabase للإنتاج، ثم الترحيلات من الصفر.
3. إعدادات Auth: الروابط، وتأكيد البريد، وحماية كلمات المرور المسرّبة، وTurnstile، وSMTP عبر Resend.
4. دوال Edge وأسرارها، ثم جدولة البريد.
5. متغيرات Vercel، ثم ربط الدومين.
6. النصوص القانونية وبيانات التواصل، ثم المدير الأول.
7. `check-production-config` ناجح، ثم اختبار القبول على الإنتاج.
8. تفعيل الفهرسة بعد الموافقة.

## ١) Supabase: مشروع الإنتاج

| البند | القيمة |
|---|---|
| الخطة | Pro (لازمة لحماية كلمات المرور المسرّبة، وللنسخ اليومية، ولإزالة إيقاف المشروع الخامل) |
| المنطقة | نفس منطقة dev (`ap-southeast-1`) ما لم يُقرر غيرها؛ الأقرب للمستخدمين أفضل |
| كلمة مرور قاعدة البيانات | تُولّد عشوائيًا وتُحفظ في مدير كلمات مرور المالك فقط |

الترحيلات تُطبّق كلها بالترتيب على المشروع الفارغ، من مجلد `supabase/migrations` (67 ملفًا حتى الحزمة 13):

```bash
supabase link --project-ref <prod-ref>
supabase db push            # يطبّق كل الملفات غير المطبّقة بالترتيب
```

ثبت في CI أن كل الترحيلات تُطبّق من الصفر دون خطأ على PostgreSQL 17 حقيقي (`postgres-qa`) وعلى PGlite (`tests/package-13.test.ts`)، وأن القاعدة بعدها لا تحوي إلا الإعداد: الأدوار والصلاحيات وإعدادات المركز والتسجيل. لا دورة ولا حساب ولا تسجيل ولا شهادة تجريبية. **لا تشغّل** ملفات `supabase/ops/*.sql` على الإنتاج إلا ما ورد اسمه هنا.

## ٢) Supabase Auth

من Authentication في لوحة المشروع:

| الإعداد | القيمة |
|---|---|
| Site URL | `https://<الدومين>` |
| Redirect URLs | `https://<الدومين>/**` فقط. لا `localhost` ولا روابط Vercel المؤقتة في الإنتاج |
| Email provider | مفعّل. **Confirm email: مفعّل** (أُوقف مؤقتًا على dev بقرار ١ ديسمبر حتى ربط Resend والدومين) |
| Allow new users to sign up | مفعّل (إنشاء حساب المتدرب الذاتي، قرار ١ ديسمبر) |
| Phone provider | متوقف (`NEXT_PUBLIC_PHONE_AUTH_ENABLED=false`) |
| Minimum password length | 10، مع اشتراط حروف وأرقام (يطابق `src/lib/password-policy.ts`؛ إن رُفع هنا يجب رفعه هناك أيضًا) |
| **Leaked password protection** | مفعّل (HaveIBeenPwned). يحتاج خطة Pro، **حاجز إطلاق** |
| Secure password change | مفعّل |
| Attack Protection → CAPTCHA | Turnstile، مع **Secret key** من Cloudflare. السر يُكتب هنا فقط |
| SMTP | مخصص عبر Resend (القسم ٤) |
| Rate limits | انظر أدناه |

روابط البريد التي يبنيها التطبيق كلها تحت الدومين، فتغطيها `/**`: تأكيد الحساب `/access?next=…`، واستعادة كلمة المرور `/reset-password?portal=learner|staff`.

**حدود المعدّل.** الدخول والتسجيل والاستعادة محمية بثلاث طبقات: Turnstile في النماذج الأربعة (دخول المتدرب، دخول الموظف، إنشاء الحساب، نسيت كلمة المرور)، وحدود Supabase Auth لكل عنوان IP، ومهلة إعادة الإرسال في واجهة الاستعادة. القيم المقترحة في Authentication → Rate Limits:

| الحد | المقترح |
|---|---|
| Emails sent (بعد ربط SMTP) | 30 في الساعة |
| Sign-ups and sign-ins | 30 لكل 5 دقائق لكل IP |
| Token verifications | 30 لكل 5 دقائق لكل IP |
| Token refreshes | 150 لكل 5 دقائق لكل IP |

التصدير محدود داخل قاعدة البيانات: كل دالة تصدير تكتب في سجل التدقيق قبل تسليم الملف وترفض (`PT429` ← HTTP 429) بعد 5 تصديرات في 10 دقائق للقوائم الكبيرة، و30 لملفات الدفعة الواحدة (النتائج وكشف المدرب). يثبت ذلك `tests/package-13.test.ts`.

## ٣) Cloudflare Turnstile

أنشئ Widget باسم «RAZ production»، النوع Managed، والدومين `<الدومين>` فقط.

- **Site key** ← متغير Vercel `NEXT_PUBLIC_TURNSTILE_SITE_KEY` (عام بطبيعته).
- **Secret key** ← Supabase Auth → Attack Protection فقط. لا يوضع في Vercel.

يسمح CSP بـ`https://challenges.cloudflare.com` في `script-src` و`frame-src` و`connect-src`. مفاتيح الاختبار (`1x000…`، `2x000…`، `3x000…`) يرفضها سكربت الفحص.

## ٤) البريد: Resend على الدومين

1. أضف الدومين في Resend، وأضف سجلات DNS التي يعطيها (SPF وDKIM، ويُنصح بـDMARC `p=quarantine`). انتظر «Verified».
2. أنشئ مفتاح API بصلاحية الإرسال فقط.
3. Supabase Auth → SMTP: المضيف `smtp.resend.com`، المنفذ 465، المستخدم `resend`، كلمة المرور = المفتاح، المرسل `no-reply@<الدومين>` باسم «مركز راز للتدريب».
4. أرسل رسالة تجريبية (إنشاء حساب متدرب على الإنتاج) وتأكد من وصولها لصندوق الوارد لا الرسائل المزعجة.

## ٥) دوال Edge وجدولة البريد

```bash
supabase functions deploy admin-users          # verify_jwt = true
supabase functions deploy send-notifications --no-verify-jwt   # يتحقق بنفسه من ترويسة سرّية
supabase secrets set RESEND_API_KEY=<…> MAIL_FROM='مركز راز للتدريب <no-reply@<الدومين>>' \
  MAIL_REPLY_TO=<بريد الدعم> SITE_URL=https://<الدومين> NOTIFICATIONS_SECRET=<32 حرفًا عشوائيًا على الأقل>
```

`SUPABASE_URL` و`SUPABASE_ANON_KEY` و`SUPABASE_SERVICE_ROLE_KEY` تضعها Supabase تلقائيًا في الدوال. مفتاح service role لا يغادر الدوال ولا يوضع في Vercel؛ يثبت `scripts/check-client-bundle.mjs` في كل CI أنه ليس في حزمة المتصفح.

جدولة البريد (مرة واحدة، بموافقة المالك، بعد اختبار رسالة):

1. `supabase/ops/notifications-activation.sql` (يُنهي أي طابور قديم).
2. خزّن في Vault: `notifications_function_url` و`notifications_function_secret` (نفس `NOTIFICATIONS_SECRET`).
3. `supabase/ops/notifications-schedule.sql`.

## ٦) Vercel

مشروع جديد للإنتاج (أو مشروع dev نفسه بعد نقله لـPro وفصل بيئاته، والأفضل مشروع مستقل). الفرع `main`، الأمر `npm run build`.

| المتغير | Production | ملاحظات |
|---|---|---|
| `NEXT_PUBLIC_SUPABASE_URL` | `https://<prod-ref>.supabase.co` | يرفض سكربت الفحص مشروع dev |
| `NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY` | `sb_publishable_…` | البناء يفشل إن وُضع مفتاح سري (`next.config.ts`) |
| `NEXT_PUBLIC_TURNSTILE_SITE_KEY` | مفتاح الموقع | |
| `NEXT_PUBLIC_PHONE_AUTH_ENABLED` | `false` | |
| `RAZ_PRODUCT_MODULES_ENABLED` | `true` | يفعّل التعلم والحضور والشهادات والدعم |
| `RAZ_SITE_URL` | `https://<الدومين>` | robots.txt وخريطة الموقع؛ يجب أن يكون https |
| `RAZ_INDEXING_ENABLED` | `false` حتى موافقة الإطلاق، ثم `true` | في Preview يبقى `false` دائمًا |

لا يوضع في Vercel أي مفتاح غير `NEXT_PUBLIC_` سوى المفاتيح أعلاه. Preview يشير إلى مشروع dev أو qa، لا إلى الإنتاج.

بعد النشر الأول يجب أن تحمل كل صفحة: `Content-Security-Policy` (مفروض، بلا nonce، قرار ٢١ ديسمبر)، و`Strict-Transport-Security: max-age=31536000` (سنة، دون `includeSubDomains` ولا `preload`؛ راجع البند ٥ في القسم ٧)، و`X-Frame-Options: DENY`، و`Referrer-Policy: strict-origin-when-cross-origin`، و`X-Content-Type-Options: nosniff`. الصفحات الخاصة تحمل `Cache-Control: private, no-store`.

## ٧) ربط الدومين

1. Vercel → Project → Domains: أضف `<الدومين>` و`www.<الدومين>`، واجعل أحدهما رئيسيًا والآخر يحوّل إليه (308).
2. DNS عند المسجّل: سجل `A` للجذر إلى عنوان Vercel، و`CNAME` لـ`www` إلى `cname.vercel-dns.com` (أو ما تعرضه Vercel وقتها).
3. انتظر إصدار الشهادة، ثم تأكد أن `http://` يحوّل إلى `https://` (يفحصه السكربت).
4. حدّث Site URL وRedirect URLs في Supabase، و`RAZ_SITE_URL` و`SITE_URL` في الدوال، ودومين Turnstile، إن تغيّر الدومين الرئيسي.
5. HSTS في الإنتاج بمدة سنة دون `includeSubDomains` ولا `preload` (قرار مدمج في `src/lib/security-headers.ts` عمدًا، لأن الدومين النهائي لم يُحسم). بعد تثبيت الدومين وشهر من الاستقرار يقرر المالك إضافتهما والتسجيل في hstspreload.org، وهو صعب الرجوع عنه.

## ٨) قبل الإعلان

- النصوص القانونية (الخصوصية والشروط) تُنشر من «النصوص القانونية» في لوحة التحكم بعد اعتمادها. `supabase/ops/legal-drafts-seed.sql` للمسودات فقط.
- بيانات التواصل من «بيانات المركز» (البريد والجوال والعنوان وساعات العمل). القاعدة الجديدة تبدأ فارغة عمدًا.
- المدير الأول عبر `private.bootstrap_first_admin` كما في [STAFF-SETUP.md](STAFF-SETUP.md)، ثم حسابات الفريق من لوحة التحكم.
- `node scripts/check-production-config.mjs https://<الدومين>` بلا فشل.
- اختبار القبول على الإنتاج: رحلة كل دور (كما في `scripts/check-role-journeys.mjs`) بحسابات حقيقية للفريق ودورة أولى حقيقية.

## ٩) النسخ الاحتياطي والاستعادة والرجوع

**قاعدة البيانات.** خطة Pro تأخذ نسخة يومية تُحفظ 7 أيام. يُنصح بإضافة PITR (استعادة لنقطة زمنية) بعد أول دفعات مدفوعة. الاستعادة من Database → Backups تستبدل القاعدة كلها، فتُجرّب أولًا على مشروع جديد عبر «Restore to new project» ثم يُقرّر.

نسخة يدوية قبل أي ترحيل على الإنتاج:

```bash
supabase db dump --linked -f backup-$(date +%Y%m%d-%H%M).sql          # المخطط
supabase db dump --linked --data-only -f data-$(date +%Y%m%d-%H%M).sql # البيانات
```

تُحفظ خارج المستودع، في تخزين المالك.

**الملفات المرفوعة** (Storage) ليست في نسخ قاعدة البيانات. يُنسخ الحاوي دوريًا بأداة S3 المتوافقة مع Supabase Storage، أو يُقبل ذلك كمخاطرة موثقة في الأسابيع الأولى.

**الرجوع عن إصدار التطبيق.** Vercel → Deployments → النشر السابق → «Instant Rollback». فوري ولا يمس قاعدة البيانات.

**الرجوع عن ترحيل.** الترحيلات للأمام فقط. الرجوع يكون بترحيل جديد يعكس التغيير، يُكتب ويُختبر في CI قبل تطبيقه. الحذف المدمّر لا يُصلح إلا بالاستعادة، لذلك تُؤخذ النسخة اليدوية أعلاه قبل كل ترحيل.

**ترتيب النشر الآمن.** ترحيل متوافق مع الإصدارين أولًا، ثم نشر التطبيق. إن فشل التطبيق: Rollback في Vercel، والقاعدة تبقى صالحة للإصدار السابق.
