import { test } from 'node:test';
import assert from 'node:assert/strict';
import { BUILT_IN_TEMPLATE, TEMPLATE_VARIABLES, bodyLines, parseTemplateForm, templateValueMap } from '../src/lib/product/certificate-template';

const ID = '00000000-0000-4000-8000-000000000001';
const form = (fields: Record<string, string>) => { const f = new FormData(); for (const [k, v] of Object.entries(fields)) f.set(k, v); return f; };
const base = { title: 'شهادة إتمام', body: 'يشهد {اسم_الدورة} بأن {اسم_المتدرب} أتمّ الدورة', institution_name: 'مركز راز للتدريب', orientation: 'landscape' };

test('the editor form becomes template content; empty signatory rows are skipped', () => {
  const parsed = parseTemplateForm(form({ ...base, license_number: ' TVTC-1 ', logo_asset_id: ID, signatory_name_0: 'علي', signatory_title_0: 'مدير التدريب', signatory_asset_0: ID, orientation: 'portrait' }));
  assert.ok('value' in parsed);
  if ('value' in parsed) {
    assert.equal(parsed.value.license_number, 'TVTC-1'); assert.equal(parsed.value.orientation, 'portrait'); assert.equal(parsed.value.logo_asset_id, ID);
    assert.deepEqual(parsed.value.signatories, [{ name: 'علي', title: 'مدير التدريب', asset_id: ID }]);
  }
  const plain = parseTemplateForm(form(base));
  assert.ok('value' in plain && plain.value.license_number === null && plain.value.signatories.length === 0 && plain.value.logo_asset_id === null);
});

test('unknown variables, stray braces, short text and half-filled signatories are refused with a clear message', () => {
  const error = (fields: Record<string, string>) => { const r = parseTemplateForm(form({ ...base, ...fields })); assert.ok('error' in r, JSON.stringify(fields)); return 'error' in r ? r.error : ''; };
  assert.match(error({ body: 'يشهد {اسم_خاطئ} بذلك تمامًا' }), /غير معروف/);
  assert.match(error({ body: 'نص فيه قوس { مفتوح وطويل كفاية' }), /قوس/);
  assert.match(error({ body: 'قصير' }), /نص الشهادة/);
  assert.match(error({ title: 'ع' }), /عنوان/);
  assert.match(error({ institution_name: '' }), /اسم الجهة/);
  assert.match(error({ license_number: 'x'.repeat(61) }), /الترخيص/);
  assert.match(error({ logo_asset_id: 'nope' }), /الشعار/);
  assert.match(error({ signatory_name_1: 'علي' }), /الموقّع 2/);
  assert.match(error({ signatory_name_0: 'علي', signatory_title_0: 'مدير', signatory_asset_0: 'nope' }), /صورة توقيع/);
});

test('variables are replaced by plain text, line by line, and unknown braces stay literal', () => {
  const values = templateValueMap({ learnerName: '<b>سارة</b>', courseTitle: 'الإسعافات', hours: 2.5, startsAt: '2026-01-05T08:00:00Z', endsAt: '2026-01-06T08:00:00Z', number: 'RAZ-2026-00007' });
  assert.equal(Object.keys(values).length, TEMPLATE_VARIABLES.length);
  const lines = bodyLines('يشهد بأن\n  {اسم_المتدرب}  \n\nأتمّ {عدد_الساعات} ساعة {رقم_الشهادة} {غير_معروف}', values);
  assert.equal(lines.length, 3);
  assert.deepEqual(lines[1], [{ text: '<b>سارة</b>', variable: '{اسم_المتدرب}' }]); // plain text: React escapes it, nothing is parsed as markup
  const joined = lines[2].map((s) => s.text).join('');
  assert.ok(joined.includes('RAZ-2026-00007') && joined.includes('{غير_معروف}'));
  assert.equal(templateValueMap({ learnerName: 'a', courseTitle: 'b', hours: 0, startsAt: '2026-01-05T08:00:00Z', endsAt: '2026-01-06T08:00:00Z', number: null })['{عدد_الساعات}'], '—');
  assert.equal(templateValueMap({ learnerName: 'a', courseTitle: 'b', hours: undefined, startsAt: '2026-01-05T08:00:00Z', endsAt: '2026-01-06T08:00:00Z', number: null })['{رقم_الشهادة}'], '—');
});

test('the built-in starting text passes the same form rules the editor enforces', () => {
  const b = BUILT_IN_TEMPLATE;
  const parsed = parseTemplateForm(form({ title: b.title, body: b.body, institution_name: b.institution_name, orientation: b.orientation }));
  assert.ok('value' in parsed);
});
