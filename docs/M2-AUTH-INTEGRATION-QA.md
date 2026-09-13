# فحص تكامل Auth المحلي لمرحلة M2

> تحديث ١٣ سبتمبر ٢٠٢٦: التقرير أدناه سجل تاريخي لنسخة ٨ سبتمبر. أضيف لاحقًا فحص حصة سجل الإجراءات، ثم [حالات التحدي الجديد والمنتهي وحذف آخر عامل](QA-MFA-EDGE-CASES.md). يميز الفحص الجديد قياس قبول إعادة الرمز من إثبات منعها، ويعرض القيود المعروفة منفصلة. راجع [طلب المراجعة #2](https://github.com/alegtmaeya-max/raz-platform/pull/2) لنتيجة الرأس الحالي؛ لا يُعد عدد ١١ أدناه عدد الحالات الحالية.

تاريخ المراجعة: ٨ سبتمبر ٢٠٢٦. هذا فحص API لخدمات Supabase Auth وPostgREST وقاعدة PostgreSQL أصلية تعمل داخل Docker مؤقت في GitHub Actions. لا يستخدم حساب المستخدم أو قاعدة Supabase السحابية، ولا متصفحًا أو صورًا.

## مرجع النسخة وحالة التنفيذ

| البند | الدليل |
|---|---|
| آخر مرجع منفذ | [`472fc44f9e1c9f57dc3308315e6463e76b7758bc`](https://github.com/alegtmaeya-max/raz-platform/commit/472fc44f9e1c9f57dc3308315e6463e76b7758bc) |
| آخر تشغيل مكتمل | [Local Auth integration QA — 34262296022](https://github.com/alegtmaeya-max/raz-platform/actions/runs/34262296022)، الوظيفة [102182997634](https://github.com/alegtmaeya-max/raz-platform/actions/runs/34262296022/job/102182997634) |
| النتيجة الفعلية | **نجاح مجموعات الحالات الإحدى عشرة، مؤكد بقراءة سجل الوظيفة وعدّ ١١ سطر PASS، إضافة إلى `PASS local-auth-integration-summary cases=11`.** انتهت الوظيفة بنجاح في `2026-09-08T18:22:00Z` |
| تصحيح عقد TOTP | نجح الفحص بعد تصحيح توقع إعادة التحدي إلى HTTP 422 و`mfa_ip_address_mismatch` وفق مصدر GoTrue المثبت، مع بقاء شرط عدم إصدار token ومنع الطلب الإداري برمز AAL1 الأصلي |
| الأداة المثبتة | Supabase CLI `2.117.0`، مُثبتة بإصدار محدد داخل الوظيفة؛ Node 24 واعتماديات التطبيق من `package-lock.json` |
| بيئة المزود | القالب الرسمي لهذا الإصدار يحدد GoTrue `v2.196.0` وPostgREST `v16.2` وصورة PostgreSQL `17.6.1.167`. لم تُقرأ أو تُعدّل إعدادات المشروع السحابي |
| ملفات الفحص | [الوظيفة](../.github/workflows/auth-integration-qa.yml)، [السكربت](../scripts/check-auth-integration.mjs)، [تهيئة الاختبار](../tests/integration/supabase/config.toml) |

المصدر المباشر لإصدارات صور الخدمات هو [قالب CLI المثبت](https://github.com/supabase/cli/blob/v2.117.0/apps/cli-go/pkg/config/templates/Dockerfile). النسخة المثبتة متاحة في [إصدار Supabase CLI الرسمي](https://github.com/supabase/cli/releases/tag/v2.117.0).

## أحدث نجاح مثبت من سجل CI

بدأت خطوة التكامل في `2026-09-08T18:20:21Z` وانتهت بنجاح في `2026-09-08T18:21:54Z` على المرجع `472fc44f9e1c9f57dc3308315e6463e76b7758bc`. هذه أسطر النتائج المقروءة من [سجل الوظيفة 102182997634](https://github.com/alegtmaeya-max/raz-platform/actions/runs/34262296022/job/102182997634)، دون بيانات التجهيز أو أسراره:

```text
PASS fresh-local-stack-and-provider-created-fixtures
PASS signed-jwt-tampering-rejected-by-postgrest
PASS aal1-invalid-totp-and-consumed-challenge-replay-are-rejected
PASS provider-metadata-cannot-grant-roles-and-role-matrix-is-enforced
PASS trainer-assignment-is-scoped-through-real-postgrest
PASS role-revocation-denies-retained-provider-signed-token
PASS session-revocation-denies-retained-token-and-allows-new-sign-in
PASS account-disable-and-reenable-never-revive-retained-session
PASS refresh-rotation-and-signout-invalidate-old-private-access
PASS factor-deletion-denies-retained-session-with-another-factor-present
PASS provider-issued-access-token-expires-without-client-auto-refresh
PASS local-auth-integration-summary cases=11
```

نجح أيضًا إعداد الخدمات وتطبيق الترحيلات، ثم إيقاف البيئة وإزالة بياناتها المؤقتة. يثبت هذا التشغيل رفض إعادة challenge TOTP الناجح نفسه، وعدم إحياء الجلسة القديمة عند إعادة تفعيل الحساب، ورفض JWT المنتهي بـHTTP 401 بعد سماحية PostgREST؛ تبقى حدود الدلالة المبينة أدناه قائمة. نجاح هذه النسخة لا يغيّر نتيجة المحاولات السابقة أو ينسب إليها حالات لم تصل إلى تنفيذها.

## الحالات المقاسة

هذه أسماء مجموعات سيناريوهات، وليست عدد جميع assertions داخل السكربت. نجحت جميع المجموعات أدناه في التشغيل `34262296022` على المرجع المحدد أعلاه.

| المجموعة | ما يقيسه الفحص |
|---|---|
| ١. البيئة والحسابات الاصطناعية | قاعدة Auth فارغة، إنشاء ستة حسابات عبر Auth Admin المحلي، دخول بكلمات مرور مولدة، وإنشاء ملفات المنصة بمحفز Auth الحقيقي؛ تهيئة المدير الأول محليًا بصلاحية PostgreSQL |
| ٢. توقيع JWT | قبول رمز أصدره GoTrue، ثم رفض PostgREST برمز HTTP 401 عند تعديل مطالباته دون إعادة توقيعه؛ ورفض الزائر على بحث الحسابات |
| ٣. MFA السلبي والتحدي المستهلك | رفض الدخول الإداري عند AAL1، ورفض رمز TOTP خاطئ ورمز مولد قبل نحو عشر دقائق، ثم نجاح رمز صحيح مع AAL2 وAMR حديث. بعد النجاح، إعادة إرسال **نفس challenge ونفس الرمز** باستخدام رمز AAL1 الأصلي يجب أن تفشل دون إصدار token جديد |
| ٤. سلطة metadata ومصفوفة الأدوار | تحديث metadata لدى Auth ثم تجديد الرمز لا يمنح أدوارًا؛ إدارة التدريب والحسابات تقبل الدور المختص وتمنع الأدوار الأخرى عبر PostgREST |
| ٥. عزل إسناد المدرب | المدرب المسند يقرأ دفعته، والمدرب غير المسند والمتدرب ومدير النظام دون دور التدريب يُمنعون؛ تبقى المسودات خاصة ولا تكشف بيانات العرض هوية حساب المدرب |
| ٦. سحب الدور | سحب دور المدرب يمنع طلبًا بالرمز الموقع المحتفظ به، وإعادة الدور تظهر أثرها في طلب جديد بالرمز نفسه دون الاعتماد على claims قديمة للأدوار |
| ٧. سحب الجلسة | سحب جلسات المدرب من RPC الإداري يمنع الرمز المحتفظ به، ثم يسمح دخول جديد مع MFA بجلسة جديدة وفق حالة الحساب الحالية |
| ٨. تعطيل الحساب وإعادة تفعيله | التعطيل يمنع الدور والقراءة بالرمز المحتفظ به. إعادة التفعيل لا تُحيي الجلسة المسحوبة؛ يستعيد الحساب الوصول عبر دخول جديد وMFA |
| ٩. تجديد الرمز والخروج | refresh يبدّل refresh token مع بقاء هوية الجلسة؛ سحب جلسة التطبيق ثم signOut لدى Auth يمنع القراءة الخاصة وتجديد الرمز القديم ويزيل الجلسة من `auth.sessions` |
| ١٠. حذف عامل مع بقاء عامل آخر | ربط الجلسة بعامل ثانٍ ثم حذفه عبر Auth Admin المحلي يمنع الرمز المحتفظ به، رغم بقاء العامل الأول موثقًا؛ يمكن الدخول بجلسة جديدة باستخدام العامل الأول |
| ١١. انتهاء JWT الفعلي | رمز GoTrue قصير العمر داخل الاختبار فقط يبقى دون auto-refresh؛ يُرسل بعد انتهاء `exp` وسماحية الساعة الموثقة ويجب أن يُرفض بـ401، ثم ينجح تجديده باستخدام refresh token صالح |

## دقة الدلالة الأمنية

اختبار التحدي المستهلك يستهدف منع إعادة **challenge ناجح بعينه**. في مسار TOTP يضع GoTrue علامة `verified_at` بعد النجاح، ثم ترفض `validateChallenge` التحدي الذي يحمل هذه العلامة بـHTTP 422 ورمز `mfa_ip_address_mismatch`. الاسم نفسه يُستخدم أيضًا لاختلاف عنوان IP؛ لذا لا يُفسّر هنا كدليل على اختلاف IP. مصدر السلوك هو [`verifyTOTPFactor` و`validateChallenge` في GoTrue v2.196.0](https://github.com/supabase/auth/blob/v2.196.0/internal/api/mfa.go)، و[`Challenge.Verify`](https://github.com/supabase/auth/blob/v2.196.0/internal/models/challenge.go)، و[تعريف رمز الخطأ](https://github.com/supabase/auth/blob/v2.196.0/internal/api/apierrors/errorcode.go).

مسار TOTP لا يحذف التحدي فور نجاحه؛ الحذف المباشر الذي ورد في التفسير السابق يخص مسار WebAuthn. لا يختبر هذا السيناريو رفض نفس قيمة TOTP مع challenge جديد خلال النافذة الزمنية نفسها؛ ذلك سيناريو مختلف لم يُنفذ.

حذف عامل موثق عبر Auth Admin يؤدي لدى GoTrue إلى إبطال الجلسات الفعالة. ولذلك فالحالة العاشرة تثبت النتيجة المتكاملة لحذف العامل مع بقاء عامل آخر، ولا تعزل وحدها فرع دالة SQL الخاص بربط `factor_id`. اختبار ذلك الفرع مستقلًا موجود في `tests/access-control.test.ts`. انظر [عقد حذف العامل الرسمي](https://supabase.com/docs/reference/javascript/auth-admin-deletefactor).

لا تمثل الحالة العاشرة استعادة حساب فقد **جميع** عوامل MFA؛ لا توجد في هذا الفحص عملية استعادة إدارية أو تعطيل لحماية MFA بغرض الدخول.

سحب الجلسة من التطبيق يستخدم سجل الإبطال الخاص بالمنصة. لا يُفسر نجاحه على أنه حذف جلسة Auth السحابية. حالة الخروج المنفصلة تتحقق من إزالة جلسة المزود المحلي فعليًا، بما يوافق [عقد جلسات Supabase](https://supabase.com/docs/guides/auth/sessions).

## العزل ومنع تسرب البيانات

يعمل السكربت فقط داخل GitHub Actions ومع مجلد `raz-auth-qa` تحت `RUNNER_TEMP`. يرفض أي API خارج `localhost/127.0.0.1:54321` وأي قاعدة خارج منفذ PostgreSQL المحلي المحدد. تُمنع إعادة التوجيه الشبكية إلى وجهة أخرى، ويُشترط أن تكون قاعدة Auth فارغة قبل إنشاء أي تجهيز.

المفاتيح يصدرها CLI للبيئة المحلية، وتُقرأ من ملف مؤقت بصلاحية `0600`. كلمات المرور وTOTP وJWT تبقى في ذاكرة العملية؛ لا تُطبع payloads أو stack traces ولا تُرفع ملفات مفاتيح أو صور أو سجلات مزود كاملة. الحسابات تحت `example.test`، ويحتجز SMTP المحلي أي إشعار داخل الحاويات. تنتهي الوظيفة بإيقاف البيئة وإزالة مفاتيحها وسجلاتها المؤقتة.

لا يضيف الفحص اعتماديات تطبيق، ولا يعدل ملفات الترحيل أو إعدادات Auth السحابية أو صلاحيات حسابات حقيقية. الترحيلات الستة تُنسخ إلى بيئة الاختبار وتُطبق على PostgreSQL أصلي دون محاكاة جداول Auth أو حقن مطالبات JWT داخل SQL.

## محاولات التحقق السابقة

في [الوظيفة 102178083891 على `458ae1e`](https://github.com/alegtmaeya-max/raz-platform/actions/runs/34260339244/job/102178083891) انتهى الفحص بالفشل في `2026-09-08T18:05:45Z`: نجحت مجموعتان، وفشلت الثالثة، ولم تُنفذ المجموعات ٤–١١. سجّل التشغيل:

```text
PASS fresh-local-stack-and-provider-created-fixtures
PASS signed-jwt-tampering-rejected-by-postgrest
FAIL aal1-invalid-totp-and-consumed-challenge-replay-are-rejected consumed-challenge-replay-must-fail
```

نجح إعداد البيئة وتطبيق الترحيلات وتشغيل الخدمات، ونجحت خطوة التنظيف بعد الفشل. يقع خلل مؤكد في **توقع الفحص**: كان يطلب `mfa_factor_not_found` رغم أن مصدر TOTP المثبت يرفض التحدي الذي استُخدم بنجاح برمز `mfa_ip_address_mismatch`. لا يطبع سجل تلك المحاولة HTTP أو رمز خطأ الرد الفعلي، ولذلك لا يثبت وحده ما أعاده المزود ولا نجاح منع الإعادة. حافظ التصحيح على HTTP 422، وعدم إصدار access token جديد، ومنع طلب إداري برمز AAL1 الأصلي؛ وأضاف إلى رسالة الإخفاق فقط HTTP ورمز مزود محدودًا إلى ٨٠ محرفًا من الحروف والأرقام والشرطة السفلية، دون بيانات الطلب أو الرموز أو معرفات التحديات. لا يُعد تصحيح التوقع أو نجاح فحص صياغة JavaScript نتيجة تكامل ناجحة.

على [`c7625134`](https://github.com/alegtmaeya-max/raz-platform/commit/c762513420166ee9b4ef1c3a24493d67878d991b) نجحت **٩ من ١٠** مجموعات سابقة في [التشغيل 34258209398](https://github.com/alegtmaeya-max/raz-platform/actions/runs/34258209398). الفشل المتبقي كان توقع رفض JWT بعد `exp + 1.5` ثانية؛ صحح الاختبار الانتظار إلى ما بعد سماحية PostgREST الموثقة البالغة ٣٠ ثانية، مع بقاء شرط HTTP 401 وعدم تغيير التطبيق. انظر [التحقق من المطالبات الزمنية](https://docs.postgrest.org/en/stable/references/auth.html#time-based-claims-validation).

إضافة منع إعادة التحدي المستهلك وحالة تعطيل الحساب في المرجع الحالي لم تكن ضمن النتائج التسع السابقة، فلا يُنسب نجاحهما إلى ذلك التشغيل. التشغيل الوسيط [34259161134](https://github.com/alegtmaeya-max/raz-platform/actions/runs/34259161134) على `e7c0314` انتهى `cancelled` في `2026-09-08T18:04:13Z`، ولا يُحسب نجاحًا أو عيبًا في المنتج.

## ما يبقى خارج هذا الدليل

إعدادات Supabase السحابية وGoTrue المنشور فعليًا على المشروع، وضبط مفاتيح التكامل والنطاقات والبريد والحماية من المحاولات، ليست مثبتة بهذا الفحص المحلي. كذلك لا يختبر Next.js SSR أو cookies أو proxy أو حفظ جلسة المتصفح أو إعادة الدخول من صفحة المنتج أو التحقق البصري والوصولية.

إعادة استخدام رمز TOTP مع **تحدٍّ جديد**، وانتهاء challenge نفسه، واستعادة حساب فقد جميع العوامل، وسلوك حدود المعدل تحت الضغط، تظل حالات مستقلة. رمز TOTP القديم في المجموعة الثالثة لا يساوي اختبار انتهاء challenge.

هذا الدليل لا يغلق وحده بوابة اعتماد M2 الشاملة، ولا يعني جاهزية الإطلاق. يُجمع مع فحص الواجهة والصلاحيات في بيئة النشر وبوابات التشغيل المحددة في [تقرير الجاهزية](CURRENT-READINESS-QA.md) و[فحص PostgreSQL الأصلي](M2-POSTGRES-QA.md).
