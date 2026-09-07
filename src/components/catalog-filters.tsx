import Link from 'next/link';
import type { CatalogFilters, Category } from '@/lib/catalog-data';
import styles from './catalog.module.css';

export function CourseFilters({ filters, categories }: { filters: CatalogFilters; categories: Category[] }) {
  const unknownCategory = filters.category && !categories.some((category) => category.slug === filters.category);
  return <form key={JSON.stringify(filters)} action="/courses" method="get" className={styles.filters} role="search" aria-label="البحث في الدورات">
    <div className={styles.searchField}>
      <label htmlFor="course-search">ابحث عن مهارة أو دورة</label>
      <input id="course-search" name="q" type="search" defaultValue={filters.q} maxLength={160} placeholder="مثال: إدارة المشاريع" />
    </div>
    <div className={styles.categoryField}>
      <label htmlFor="course-category">التصنيف</label>
      <select id="course-category" name="category" defaultValue={filters.category}>
        <option value="">جميع التصنيفات</option>
        {unknownCategory && <option value={filters.category}>تصنيف غير متاح</option>}
        {categories.map((category) => <option key={category.id} value={category.slug}>{category.name}</option>)}
      </select>
    </div>
    <button className="button" type="submit">عرض النتائج</button>
    {(filters.q || filters.category) && <Link className={styles.clear} href="/courses">مسح البحث</Link>}
  </form>;
}
