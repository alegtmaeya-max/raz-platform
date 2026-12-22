// The learner's course page is one page with four tabs (package 12a-2). The tab is a search parameter, so every tab is a plain link:
// it works without scripts, can be bookmarked, and the old «مساحة التعلم» addresses can redirect to the right one.
export const COURSE_TABS = [
  { key: 'sessions', label: 'الجلسات', product: false },
  { key: 'content', label: 'المحتوى', product: true },
  { key: 'activities', label: 'الأنشطة', product: true },
  { key: 'certificate', label: 'الشهادة', product: true },
] as const;
export type CourseTab = typeof COURSE_TABS[number]['key'];

/** Tabs a learner can open: the learning ones exist only while the product modules are on. */
export const availableTabs = (productEnabled: boolean) => COURSE_TABS.filter(tab => productEnabled || !tab.product);

/** Anything unknown, repeated or not available falls back to «الجلسات», never to an error page. */
export function parseTab(value: string | string[] | undefined, productEnabled: boolean): CourseTab {
  const raw = Array.isArray(value) ? value[0] : value;
  return availableTabs(productEnabled).find(tab => tab.key === raw)?.key ?? 'sessions';
}

export const tabHref = (offeringId: string, tab: CourseTab) => tab === 'sessions' ? `/my-courses/${offeringId}` : `/my-courses/${offeringId}?tab=${tab}`;
