import Link from 'next/link';
import { availableTabs, tabHref, type CourseTab } from '@/lib/learner/course-tabs';

/** Section links of the learner's course page. Links, not scripted tabs: the current one is marked with aria-current. */
export function CourseTabs({ offeringId, current, product }: { offeringId: string; current: CourseTab; product: boolean }) {
  return <nav className="course-tabs" aria-label="أقسام الدورة"><ul>
    {availableTabs(product).map(tab => <li key={tab.key}>
      <Link href={tabHref(offeringId, tab.key)} prefetch={false} aria-current={tab.key === current ? 'page' : undefined}>{tab.label}</Link>
    </li>)}
  </ul></nav>;
}
