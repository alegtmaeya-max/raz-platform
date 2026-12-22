'use client';

import { createContext, useCallback, useContext, useEffect, useState } from 'react';
import { canBlockTrainingHistoryNavigation, preservesTrainingDraft } from '@/lib/training/navigation';
import { hasOtherTrainingDraft, trainingDraftAnnouncement } from './form-controls';

const FeedbackContext = createContext<(message: string) => void>(() => {});
const DraftContext = createContext<{
  hasUnsaved: boolean;
  hasUnsavedExcept: (id: string) => boolean;
  setDraftDirty: (id: string, dirty: boolean) => void;
}>({ hasUnsaved: false, hasUnsavedExcept: () => false, setDraftDirty: () => {} });

export function useTrainingFeedback() { return useContext(FeedbackContext); }
export function useTrainingDrafts() { return useContext(DraftContext); }

export function TrainingFrame({ children }: { children: React.ReactNode }) {
  const [message, setMessage] = useState('');
  const [dirtyForms, setDirtyForms] = useState<Record<string, boolean>>({});
  const setDraftDirty = useCallback((id: string, dirty: boolean) => setDirtyForms(previous => {
    if (Boolean(previous[id]) === dirty) return previous;
    const next = { ...previous };
    if (dirty) next[id] = true; else delete next[id];
    return next;
  }), []);
  const hasUnsaved = Object.keys(dirtyForms).length > 0;
  const hasUnsavedExcept = useCallback((id: string) => hasOtherTrainingDraft(dirtyForms, id), [dirtyForms]);
  useEffect(() => {
    if (!hasUnsaved) return;
    const warning = 'لديك تعديلات غير محفوظة. هل تريد مغادرة الصفحة وفقد هذه التعديلات؟';
    const beforeUnload = (event: BeforeUnloadEvent) => { event.preventDefault(); event.returnValue = ''; };
    const beforeNavigate = (event: MouseEvent) => {
      if (event.defaultPrevented || event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
      const link = event.target instanceof Element ? event.target.closest('a[href]') : null;
      if (!(link instanceof HTMLAnchorElement) || link.target === '_blank' || link.hasAttribute('download')) return;
      if (preservesTrainingDraft(window.location.href, link.href)) return;
      if (!window.confirm(warning)) { event.preventDefault(); event.stopPropagation(); }
    };
    type NavigationEventLike = Event & { destination: { url: string }; navigationType: string };
    type NavigationLike = { addEventListener: (type: 'navigate', listener: (event: NavigationEventLike) => void) => void; removeEventListener: (type: 'navigate', listener: (event: NavigationEventLike) => void) => void };
    const navigation = (window as Window & { navigation?: NavigationLike }).navigation;
    const beforeHistoryNavigate = (event: NavigationEventLike) => {
      if (!canBlockTrainingHistoryNavigation(window.location.href, {
        navigationType: event.navigationType,
        cancelable: event.cancelable,
        destinationUrl: event.destination.url,
      })) return;
      if (!window.confirm(warning)) event.preventDefault();
    };
    window.addEventListener('beforeunload', beforeUnload);
    document.addEventListener('click', beforeNavigate, true);
    navigation?.addEventListener('navigate', beforeHistoryNavigate);
    return () => {
      window.removeEventListener('beforeunload', beforeUnload);
      document.removeEventListener('click', beforeNavigate, true);
      navigation?.removeEventListener('navigate', beforeHistoryNavigate);
    };
  }, [hasUnsaved]);
  const returnToDraft = () => {
    const form = document.querySelector<HTMLFormElement>('form[data-training-dirty="true"]');
    if (!form) return;
    const panel = form.closest<HTMLElement>('[role="tabpanel"]');
    if (panel?.hidden) document.getElementById(panel.getAttribute('aria-labelledby') ?? '')?.click();
    window.requestAnimationFrame(() => {
      if (!form.isConnected) return;
      const field = form.querySelector<HTMLElement>('fieldset input:not([type="hidden"]):not(:disabled):not([readonly]),fieldset textarea:not(:disabled):not([readonly]),fieldset select:not(:disabled)')
        ?? form.querySelector<HTMLElement>('button[type="submit"]:not(:disabled)');
      let parent = field?.parentElement ?? form.parentElement;
      while (parent) { if (parent instanceof HTMLDetailsElement) parent.open = true; parent = parent.parentElement; }
      (field ?? form).scrollIntoView({ block: 'center', behavior: 'auto' });
      field?.focus({ preventScroll: true });
    });
  };
  return <FeedbackContext.Provider value={setMessage}><DraftContext.Provider value={{ hasUnsaved, hasUnsavedExcept, setDraftDirty }}>
    <div className="training-workspace">
    <div className="training-sr-only" role="status" aria-live="polite" aria-atomic="true">{trainingDraftAnnouncement(hasUnsaved)}</div>
    <div className={message ? 'training-feedback' : undefined}><p className={message ? undefined : 'training-sr-only'} role="status" aria-live="polite" aria-atomic="true">{message}</p>{message && <button type="button" className="text-button" onClick={() => setMessage('')}>إخفاء الرسالة</button>}</div>
    {hasUnsaved && <div className="training-unsaved-banner"><div><strong>تعديلات غير محفوظة</strong><p>احفظ كل نموذج عدّلته أو تراجع عن تعديلاته قبل تنفيذ إجراءات النشر والحالة والإسناد.</p></div><button type="button" className="text-button" onClick={returnToDraft}>متابعة التعديل</button></div>}
    {children}</div>
  </DraftContext.Provider></FeedbackContext.Provider>;
}
