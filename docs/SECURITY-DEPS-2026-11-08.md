# إصلاح ثغرات الاعتماديات — ٨ نوفمبر ٢٠٢٦

الفرع: `codex/security-deps-20261108`، مبني على `codex/product-modules-20261102` @ `54cfecf`.

## السبب

أظهر `npm audit` على الفرع الأحدث وعلى `main` المنشور:

| الحزمة | الإصدار السابق | الخطورة | أبرز الثغرات |
|---|---|---|---|
| `next` | 16.3.4 | حرجة | تنفيذ أوامر عن بُعد دون مصادقة في Image Optimization مع SVG، وفي دوال `use cache`؛ SSRF في Image Optimization؛ تسميم ذاكرة SSG/ISR؛ DoS عبر Server Actions |
| `sharp` (عبر next) | 0.35.4 | عالية | ثغرة في librsvg |
| `source-map-js` (عبر postcss) | 1.2.1 | عالية | DoS عبر إزاحات source map |

## التغيير

- `next` 16.3.4 → 16.4.5 بإصدار مثبت (`--save-exact`) كبقية الاعتماديات.
- `npm audit fix`: `sharp` 0.35.5، `source-map-js` 1.2.2، `semver` 7.8.6، وحزم `@img/*` و`@next/*` التابعة.
- لا تغيير في كود التطبيق أو الترحيلات أو الإعدادات.

## التحقق المحلي (Node 22)

| الفحص | النتيجة |
|---|---|
| `npm ci` نظيف | نجح |
| `npm audit` | 0 ثغرات |
| `npm run typecheck` | نجح |
| `npm test` | 268/268 |
| `npm run build` | نجح |
| `npm run test:http` (unconfigured) | نجح |
| `scripts/check-product-http.mjs` | نجح (19 حالة) |

يبقى CI على Node 22/24 ومعاينة Vercel دليلًا مستقلًا يُسجَّل في طلب المراجعة.

## الإنتاج

`main` المنشور على `raz-platform-dev.vercel.app` ما زال على 16.3.4. نقل الإصلاح إليه يحتاج موافقة صريحة على تحديث الإنتاج.
