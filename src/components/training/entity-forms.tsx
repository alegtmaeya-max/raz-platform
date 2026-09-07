'use client';

import { saveTraining, transitionTraining, assignTrainer } from '@/lib/training/actions';
import { toMakkahInput } from '@/lib/training/validation';
import { STATUS_LABELS, type TrainingCategory, type TrainingTrainer, type TrainingCourse, type TrainingOffering, type TrainingSession, type TrainerAccount } from '@/lib/training/types';
import { HiddenField, SelectField, TextField, TrainingForm } from './form';

function EntityIdentity({ entity, item }: { entity: string; item?: { id: string; version: number } }) {
  return <><HiddenField name="entity" value={entity} /><HiddenField name="id" value={item?.id ?? ''} /><HiddenField name="expected_version" value={item?.version ?? 0} /></>;
}
function ActiveField({ label = 'الحالة' }: { label?: string }) {
  return <SelectField name="active" label={label} required><option value="true">مفعّل</option><option value="false">غير مفعّل</option></SelectField>;
}

export function CategoryForm({ item }: { item?: TrainingCategory }) {
  return <TrainingForm key={item ? `${item.id}:${item.version}` : "new-category"} action={saveTraining} defaults={{ name: item?.name ?? '', slug: item?.slug ?? '', description: item?.description ?? '', active: String(item?.active ?? true), reason: '' }} resetOnSuccess={!item} submitLabel={item ? 'حفظ التصنيف' : 'إضافة التصنيف'}>
    <EntityIdentity entity="category" item={item} /><div className="training-form-grid">
      <TextField name="name" label="اسم التصنيف" required minLength={2} maxLength={120} />
      <TextField name="slug" label="الرابط المختصر" required minLength={2} maxLength={120} dir="ltr" pattern="[a-z0-9]+(-[a-z0-9]+)*" hint="أحرف إنجليزية صغيرة وأرقام وشرطات، مثل leadership." />
      <TextField name="description" label="وصف التصنيف" multiline maxLength={2000} wide />
      <ActiveField />
    </div>
  </TrainingForm>;
}

export function TrainerForm({ item, accounts }: { item?: TrainingTrainer; accounts: TrainerAccount[] }) {
  const linkedAccountPresent = !item?.user_id || accounts.some((account) => account.user_id === item.user_id);
  return <TrainingForm key={item ? `${item.id}:${item.version}` : "new-trainer"} action={saveTraining} defaults={{ display_name: item?.display_name ?? '', bio: item?.bio ?? '', specialty: item?.specialty ?? '', user_id: item?.user_id ?? '', active: String(item?.active ?? true), reason: '' }} resetOnSuccess={!item} submitLabel={item ? 'حفظ ملف المدرب' : 'إضافة المدرب'}>
    <EntityIdentity entity="trainer" item={item} /><div className="training-form-grid">
      <TextField name="display_name" label="اسم المدرب للعرض" required minLength={2} maxLength={160} />
      <TextField name="specialty" label="التخصص" maxLength={200} />
      <TextField name="bio" label="نبذة عن المدرب" multiline maxLength={4000} wide hint="تظهر هذه النبذة للزوار عند إسناد المدرب إلى دفعة منشورة." />
      <SelectField name="user_id" label="حساب المدرب" hint="يمكن إنشاء ملف للعرض أولًا. ربط حساب فعّال بدور «المدرب» يتيح له الوصول إلى دفعاته المسندة فقط.">
        <option value="">ملف عرض دون حساب مرتبط</option>
        {!linkedAccountPresent && <option value={item?.user_id ?? ''}>الحساب المرتبط حاليًا غير متاح — اختر حسابًا فعّالًا أو أزل الربط</option>}
        {accounts.map((account) => <option value={account.user_id} key={account.user_id}>{account.full_name || account.email}</option>)}
      </SelectField><ActiveField />
    </div>
  </TrainingForm>;
}

export function CourseForm({ item, categories }: { item?: TrainingCourse; categories: TrainingCategory[] }) {
  return <TrainingForm key={item ? `${item.id}:${item.version}` : "new-course"} action={saveTraining} defaults={{ title: item?.title ?? '', slug: item?.slug ?? '', summary: item?.summary ?? '', outcomes: item?.outcomes.join('\n') ?? '', audience: item?.audience ?? '', prerequisites: item?.prerequisites ?? '', category_id: item?.category_id ?? '', reason: '' }} resetOnSuccess={!item} createHref={!item ? '/admin/training/courses' : undefined} submitLabel={item ? 'حفظ بيانات الدورة' : 'إنشاء مسودة الدورة'}>
    <EntityIdentity entity="course" item={item} /><div className="training-form-grid">
      <TextField name="title" label="عنوان الدورة" required minLength={3} maxLength={180} wide />
      <TextField name="slug" label="الرابط المختصر" required maxLength={120} dir="ltr" pattern="[a-z0-9]+(-[a-z0-9]+)*" hint="يُستخدم في رابط صفحة الدورة. مثال: leadership-skills." />
      <SelectField name="category_id" label="التصنيف"><option value="">دون تصنيف — مطلوب قبل النشر</option>{categories.map((category) => <option key={category.id} value={category.id}>{category.name}{category.active ? '' : ' (غير مفعّل)'}</option>)}</SelectField>
      <TextField name="summary" label="وصف الدورة" required minLength={10} maxLength={2000} multiline wide />
      <TextField name="outcomes" label="مخرجات التعلّم" maxLength={10000} multiline wide hint="اكتب كل مخرج في سطر مستقل. يلزم مخرج واحد على الأقل قبل النشر." />
      <TextField name="audience" label="الفئة المستهدفة" maxLength={2000} multiline hint="وضّح لمن صُممت هذه الدورة. مطلوب قبل النشر." />
      <TextField name="prerequisites" label="متطلبات الالتحاق" maxLength={2000} multiline hint="اذكر المعرفة أو الخبرة المطلوبة، إن وجدت." />
    </div>
  </TrainingForm>;
}

export function OfferingForm({ item, courseId }: { item?: TrainingOffering; courseId: string }) {
  return <TrainingForm key={item ? `${item.id}:${item.version}` : "new-offering"} action={saveTraining} defaults={{ starts_at: toMakkahInput(item?.starts_at ?? ''), ends_at: toMakkahInput(item?.ends_at ?? ''), registration_opens_at: toMakkahInput(item?.registration_opens_at ?? ''), registration_closes_at: toMakkahInput(item?.registration_closes_at ?? ''), delivery_mode: item?.delivery_mode ?? 'online', location: item?.location ?? '', price_sar: item ? (item.price_halalas / 100).toFixed(2) : '0', capacity: String(item?.capacity ?? 20), attendance_percent: String((item?.attendance_threshold_bps ?? 8000) / 100), completion_requirements: item?.completion_requirements ?? '', reason: '' }} resetOnSuccess={!item} createHref={!item ? '/admin/training/offerings' : undefined} submitLabel={item ? 'حفظ بيانات الدفعة' : 'إنشاء مسودة الدفعة'}>
    <EntityIdentity entity="offering" item={item} /><HiddenField name="course_id" value={courseId} />
    {Boolean(item?.occupied_seats) && <p className="notice">لهذه الدفعة تسجيلات قائمة. السعر والمواعيد ومتطلبات الإكمال محفوظة للمسجلين ولا يمكن تغييرها في هذه المرحلة.</p>}
    <p className="hint training-time-hint">جميع المواعيد أدناه بتوقيت مكة المكرمة (UTC+3).</p><div className="training-form-grid">
      <TextField name="starts_at" label="بداية الدفعة" type="datetime-local" required dir="ltr" />
      <TextField name="ends_at" label="نهاية الدفعة" type="datetime-local" required dir="ltr" />
      <TextField name="registration_opens_at" label="فتح التسجيل" type="datetime-local" required dir="ltr" />
      <TextField name="registration_closes_at" label="إغلاق التسجيل" type="datetime-local" required dir="ltr" hint="يجب أن يسبق بداية الدفعة أو يوافقها، وأن يأتي بعد فتح التسجيل." />
      <SelectField name="delivery_mode" label="طريقة التدريب" required><option value="online">عن بُعد</option><option value="in_person">حضوري</option></SelectField>
      <TextField name="location" label="موقع التدريب للعرض" maxLength={500} hint="اسم المدينة أو المقر. مطلوب للحضوري. لا تضف روابط الاجتماعات أو رموز الدخول." />
      <TextField name="price_sar" label="السعر بالريال السعودي" required inputMode="decimal" dir="ltr" pattern="[0-9٠-٩۰-۹]+([.٫][0-9٠-٩۰-۹]{1,2})?" hint="صفر للدورات المجانية. منزلتان عشريتان كحد أقصى." />
      <TextField name="capacity" label="عدد المقاعد" type="number" required min={Math.max(1, item?.occupied_seats ?? 0)} step={1} dir="ltr" hint={item ? `المقاعد المشغولة حاليًا: ${item.occupied_seats}` : undefined} />
      <TextField name="attendance_percent" label="الحد الأدنى للحضور (%)" type="number" min={0} max={100} step="0.01" required dir="ltr" />
      <TextField name="completion_requirements" label="متطلبات إكمال الدورة" multiline maxLength={4000} wide hint="وضّح شروط الإكمال التي سيطّلع عليها المتدرب، مثل نسبة الحضور والأنشطة المطلوبة. مطلوبة قبل النشر." />
    </div>
  </TrainingForm>;
}

export function SessionForm({ item, offering }: { item?: TrainingSession; offering: TrainingOffering }) {
  const scheduleLocked = offering.occupied_seats > 0;
  return <TrainingForm key={item ? `${item.id}:${item.version}` : "new-session"} action={saveTraining} defaults={{ title: item?.title ?? '', starts_at: toMakkahInput(item?.starts_at ?? ''), ends_at: toMakkahInput(item?.ends_at ?? ''), active: String(item?.active ?? true), reason: '' }} resetOnSuccess={!item} submitLabel={item ? 'حفظ الجلسة' : 'إضافة الجلسة'}>
    <EntityIdentity entity="session" item={item} /><HiddenField name="offering_id" value={offering.id} /><div className="training-form-grid">
      <TextField name="title" label="عنوان الجلسة" required minLength={3} maxLength={180} wide />
      <TextField name="starts_at" label="بداية الجلسة — مكة" type="datetime-local" required min={toMakkahInput(offering.starts_at)} max={toMakkahInput(offering.ends_at)} dir="ltr" readOnly={scheduleLocked} />
      <TextField name="ends_at" label="نهاية الجلسة — مكة" type="datetime-local" required min={toMakkahInput(offering.starts_at)} max={toMakkahInput(offering.ends_at)} dir="ltr" readOnly={scheduleLocked} />
      <SelectField name="active" label="حالة الجلسة" required disabled={scheduleLocked}><option value="true">جلسة قائمة</option><option value="false">ملغاة</option></SelectField>
    </div><p className="hint">{scheduleLocked ? 'للدفعة تسجيلات قائمة، لذلك تبقى مواعيد الجلسة وحالتها محفوظة. يمكنك تعديل عنوانها.' : 'يجب أن تكون الجلسة داخل مواعيد الدفعة، وألا تتداخل مع جلسة أخرى. تبقى الجلسات الملغاة محفوظة في السجل.'}</p>
  </TrainingForm>;
}

export function TrainerAssignmentForm({ offering, trainers }: { offering: TrainingOffering; trainers: TrainingTrainer[] }) {
  return <TrainingForm key={`${offering.id}:${offering.version}`} action={assignTrainer} defaults={{ trainer_id: '', enabled: 'true', reason: '' }} resetOnSuccess submitLabel="حفظ إسناد المدرب">
    <HiddenField name="offering_id" value={offering.id} /><HiddenField name="expected_version" value={offering.version} /><div className="training-form-grid">
      <SelectField name="trainer_id" label="المدرب" required><option value="">اختر المدرب</option>{trainers.map((trainer) => <option value={trainer.id} key={trainer.id}>{trainer.display_name}{trainer.active ? '' : ' (غير مفعّل)'}</option>)}</SelectField>
      <SelectField name="enabled" label="الإجراء" required><option value="true">إسناد إلى الدفعة</option><option value="false">إلغاء الإسناد</option></SelectField>
    </div><p className="hint">يمكن إسناد أكثر من مدرب. تُفحص تعارضات الجلسات عند نشر الدفعة وعند تعديل جدول دفعة منشورة.</p>
  </TrainingForm>;
}

export function TransitionForm({ entity, item }: { entity: 'course' | 'offering'; item: { id: string; version: number; status: string; occupied_seats?: number } }) {
  if (entity === 'offering' && item.status === 'archived' && (item.occupied_seats ?? 0) > 0) return <p className="notice">تحتوي هذه الدفعة المؤرشفة على تسجيلات قائمة؛ لا يمكن إعادتها إلى مسودة. تبقى بياناتها متاحة للمسجلين.</p>;
  const allowed = entity === 'course'
    ? item.status === 'draft' ? ['published', 'archived'] : item.status === 'published' ? ['archived'] : ['draft']
    : item.status === 'draft' ? ['published', 'archived'] : item.status === 'published' ? ['closed', 'archived'] : item.status === 'closed' ? ['published', 'archived'] : ['draft'];
  return <TrainingForm key={`${item.id}:${item.version}`} action={transitionTraining} defaults={{ new_status: '', reason: '' }} submitLabel="تطبيق تغيير الحالة">
    <HiddenField name="entity" value={entity} /><HiddenField name="entity_id" value={item.id} /><HiddenField name="expected_version" value={item.version} />
    <SelectField name="new_status" label="الحالة الجديدة" required><option value="">اختر الحالة</option>{allowed.map((status) => <option key={status} value={status}>{STATUS_LABELS[status as keyof typeof STATUS_LABELS]}</option>)}</SelectField>
    <p className="hint">{entity === 'course' ? 'أرشفة الدورة تخفيها ودفعاتها من الكتالوج، مع استمرار وصول المتدربين المسجلين إلى تفاصيل دفعاتهم.' : 'إغلاق الدفعة أو أرشفتها يخفيها من الكتالوج ويحافظ على وصول المسجلين إليها. تُحفظ جميع التغييرات في السجل.'}</p>
  </TrainingForm>;
}
