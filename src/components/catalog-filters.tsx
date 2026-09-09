import Link from 'next/link';
import type { Category } from '@/lib/catalog-data';
import { catalogPageHref, type CatalogPageQuery } from '@/lib/catalog-pages';
import styles from './catalog.module.css';

export function CourseFilters({ query, categories, selectedCategory, hasMore, nextCursor }: {
  query: CatalogPageQuery; categories: Category[]; selectedCategory: Category | null; hasMore: boolean; nextCursor: string | null;
}) {
  const choices = selectedCategory && !categories.some((category) => category.slug === selectedCategory.slug)
    ? [selectedCategory, ...categories] : categories;
  const unknownCategory = query.category && !choices.some((category) => category.slug === query.category);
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
    <button className="button" type="submit">عرض النتائج</button>
    {(query.q || query.category) && <Link className={styles.clear} href="/courses">مسح البحث</Link>}
  </form>
    {(hasMore || query.categoryCursor) && <div className={styles.categoryPages}>
      <p id="category-pages-help" className="hint">خيارات التصنيف معروضة على صفحات. يمكنك استعراض المزيد مع الاحتفاظ بالتصنيف المحدد.</p>
      <nav className={styles.pagination} aria-label="صفحات خيارات التصنيف">
        {query.categoryCursor && <Link className="button secondary" href={catalogPageHref(query, { categoryCursor: '' })}>بداية التصنيفات</Link>}
        {hasMore && nextCursor && <Link className="button secondary" href={catalogPageHref(query, { categoryCursor: nextCursor })}>تصنيفات أخرى</Link>}
      </nav>
    </div>}
  </div>;
}
