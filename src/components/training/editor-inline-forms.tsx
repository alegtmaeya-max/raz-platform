'use client';

import { useRef, useState } from 'react';
import type { TrainerAccount } from '@/lib/training/types';
import { CategoryForm, TrainerForm } from './entity-forms';

export function InlineCategory() {
  const [open, setOpen] = useState(false);
  const summary = useRef<HTMLElement>(null);
  return <details className="training-inline-create" open={open} onToggle={(event) => setOpen(event.currentTarget.open)}><summary ref={summary}>إضافة تصنيف من هنا</summary><div><p className="hint">سيظهر التصنيف الجديد في قائمة التصنيفات دون مغادرة الدورة.</p><CategoryForm onSuccess={() => { setOpen(false); summary.current?.focus(); }} /></div></details>;
}

export function InlineTrainer({ accounts }: { accounts: TrainerAccount[] }) {
  const [open, setOpen] = useState(false);
  const summary = useRef<HTMLElement>(null);
  return <details className="training-inline-create" open={open} onToggle={(event) => setOpen(event.currentTarget.open)}><summary ref={summary}>إضافة مدرب جديد</summary><div><p className="hint">أضف ملف المدرب، ثم اختره من القائمة لإسناده إلى هذه الدفعة.</p><TrainerForm accounts={accounts} onSuccess={() => { setOpen(false); summary.current?.focus(); }} /></div></details>;
}
