/** «صفحة واحدة»، «صفحتان»، «3 صفحات»، «12 صفحة»: Arabic counting for a page count (digits stay 0 to 9 like the rest of the platform). */
export function pagesLabel(count: number): string {
  if (count === 1) return 'صفحة واحدة';
  if (count === 2) return 'صفحتان';
  return count >= 3 && count <= 10 ? `${count} صفحات` : `${count} صفحة`;
}
