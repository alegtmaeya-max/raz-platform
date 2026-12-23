import { RazLoader } from '@/components/raz-loader';

// The placeholder holds a full screen while a dynamic page streams in, so the footer never jumps when the page arrives
// (package 13: Lighthouse measured a layout shift of 0.17–0.20 on the course page and «دوراتي» from this placeholder).
export default function Loading() {
  return <main id="main" tabIndex={-1} className="container section page-loading" aria-busy="true"><RazLoader label="جارٍ تحميل الصفحة" /></main>;
}
