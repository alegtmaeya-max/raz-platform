import Link from 'next/link';
import type { Category } from '@/lib/catalog-data';
import { browseHref, DELIVERY_CHOICES, hasActiveFilters, monthLabel, PRICE_CHOICES, SORT_CHOICES, upcomingMonths, type BrowseQuery } from '@/lib/catalog-browse';
import styles from './catalog.module.css';

type Chip = { key: string; label: string; remove: string };

function activeChips(query: BrowseQuery, selectedCategory: Category | null): Chip[] {
  const chips: Chip[] = [];
  if (query.q) chips.push({ key: 'q', label: `بحث: ${query.q}`, remove: browseHref(query, { q: '', page: 1 }) });
  if (query.category) chips.push({ key: 'category', label: selectedCategory?.name ?? 'تصنيف غير متاح', remove: browseHref(query, { category: '', page: 1, categoryCursor: '' }) });
  if (query.delivery) chips.push({ key: 'delivery', label: DELIVERY_CHOICES.find((c) => c.value === query.delivery)?.label ?? '', remove: browseHref(query, { delivery: '', page: 1 }) });
  if (query.month) chips.push({ key: 'month', label: monthLabel(query.month), remove: browseHref(query, { month: '', page: 1 }) });
  if (query.price) chips.push({ key: 'price', label: PRICE_CHOICES.find((c) => c.value === query.price)?.label ?? '', remove: browseHref(query, { price: '', page: 1 }) });
  return chips;
}

export function CourseFilters({ query, categories, selectedCategory, hasMore, nextCursor }: {
  query: BrowseQuery; categories: Category[]; selectedCategory: Category | null; hasMore: boolean; nextCursor: string | null;
}) {
  const choices = selectedCategory && !categories.some((category) => category.slug === selectedCategory.slug)
    ? [selectedCategory, ...categories] : categories;
  const unknownCategory = query.category && !choices.some((category) => category.slug === query.category);
  // A month chosen from an old link stays selectable even when it has left the six-month window.
  const months = [...new Set([...(query.month ? [query.month] : []), ...upcomingMonths()])].sort();
  const chips = activeChips(query, selectedCategory);
  return <div className={styles.filterPanel}><form key={JSON.stringify(query)} action="/courses" method="get" className={styles.filters} role="search" aria-label="البحث في الدورات">
    {query.categoryCursor && <input type="hidden" name="categories_after" value={query.categoryCursor} />}
    <div className={styles.searchField}>
      <label htmlFor="course-search">ابحث عن مهارة أو دورة</label>
      <input id="course-search" name="q" type="search" defaultValue={query.q} maxLength={160} placeholder="مثال: إدارة المشاريع" />
    </div>
    <div className={styles.categoryField}>
      <label htmlFor="course-category">التصنيف</label>
      <select id="course-category" name="category" defaultValue={query.category} aria-describedby={hasMore || query.categoryCursor ? 'category-pages-help' : undefined}>
        <option value="">جميع التصنيفات</option>
        {unknownCategory && <option value={query.category}>تصنيف غير متاح</option>}
        {choices.map((category) => <option key={category.id} value={category.slug}>{category.name}</option>)}
      </select>
    </div>
    <div className={styles.smallField}>
      <label htmlFor="course-delivery">طريقة التقديم</label>
      <select id="course-delivery" name="delivery" defaultValue={query.delivery}>
        <option value="">الكل</option>{DELIVERY_CHOICES.map((choice) => <option key={choice.value} value={choice.value}>{choice.label}</option>)}
      </select>
    </div>
    <div className={styles.smallField}>
      <label htmlFor="course-month">الشهر</label>
      <select id="course-month" name="month" defaultValue={query.month}>
        <option value="">أي شهر</option>{months.map((month) => <option key={month} value={month}>{monthLabel(month)}</option>)}
      </select>
    </div>
    <div className={styles.smallField}>
      <label htmlFor="course-price">السعر</label>
      <select id="course-price" name="price" defaultValue={query.price}>
        <option value="">مجانية ومدفوعة</option>{PRICE_CHOICES.map((choice) => <option key={choice.value} value={choice.value}>{choice.label}</option>)}
      </select>
    </div>
    <div className={styles.smallField}>
      <label htmlFor="course-sort">الترتيب</label>
      <select id="course-sort" name="sort" defaultValue={query.sort}>
        {SORT_CHOICES.map((choice) => <option key={choice.value} value={choice.value}>{choice.label}</option>)}
      </select>
    </div>
    <button className="button" type="submit">عرض النتائج</button>
    {hasActiveFilters(query) && <Link className={styles.clear} href="/courses">مسح البحث</Link>}
  </form>
    {chips.length > 0 && <ul className={styles.chips} aria-label="عوامل التصفية المطبقة">{chips.map((chip) => <li key={chip.key}>
      <span><bdi>{chip.label}</bdi></span><Link href={chip.remove} aria-label={`إزالة: ${chip.label}`}>إزالة</Link></li>)}</ul>}
    {(hasMore || query.categoryCursor) && <div className={styles.categoryPages}>
      <p id="category-pages-help" className="hint">خيارات التصنيف معروضة على صفحات. يمكنك استعراض المزيد مع الاحتفاظ بالتصنيف المحدد.</p>
      <nav className={styles.pagination} aria-label="صفحات خيارات التصنيف">
        {query.categoryCursor && <Link className="button secondary" href={browseHref(query, { categoryCursor: '', page: 1 })}>بداية التصنيفات</Link>}
        {hasMore && nextCursor && <Link className="button secondary" href={browseHref(query, { categoryCursor: nextCursor, page: 1 })}>تصنيفات أخرى</Link>}
      </nav>
    </div>}
  </div>;
}
