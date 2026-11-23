import Link from 'next/link';
import type { JourneyStep } from '@/lib/training/journey';

export function CourseJourney({ steps, newCourse = false }: { steps: JourneyStep[]; newCourse?: boolean }) {
  const done = steps.filter(step => step.state === 'done').length;
  if (done === steps.length) return <p className="training-journey-complete" role="status"><span aria-hidden="true">✓</span> الدورة منشورة وموعدها متاح للتسجيل.</p>;
  const current = steps.find(step => step.state === 'current');
  return <nav className="training-journey" aria-label="خطوات تجهيز الدورة">
    <div className="training-journey-head"><strong>{newCourse ? 'الخطوة الأولى من أربع' : `أنجزت ${done.toLocaleString('ar-SA')} من ${steps.length.toLocaleString('ar-SA')} خطوات`}</strong>{current && !newCourse && <Link className="button" href={current.href}>التالي: {current.label}</Link>}</div>
    <ol>{steps.map((step, index) => <li key={step.id} data-state={step.state} aria-current={step.state === 'current' ? 'step' : undefined}>
      {newCourse ? <span className="training-journey-item"><b aria-hidden="true">{step.state === 'done' ? '✓' : (index + 1).toLocaleString('ar-SA')}</b><span><strong>{step.label}</strong><small>{step.hint}</small></span></span>
        : <Link className="training-journey-item" href={step.href}><b aria-hidden="true">{step.state === 'done' ? '✓' : (index + 1).toLocaleString('ar-SA')}</b><span><strong>{step.label}</strong><small>{step.hint}</small></span></Link>}
    </li>)}</ol>
  </nav>;
}
