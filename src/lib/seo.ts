// Search and share metadata for the public pages. Nothing here turns indexing on: that stays with RAZ_INDEXING_ENABLED.
import type { Metadata } from 'next';
import { siteOrigin } from './indexing';

type Env = Record<string, string | undefined>;
const SHARE_IMAGE = '/og.png';
const shareImage = (siteName: string) => ({ url: SHARE_IMAGE, width: 1200, height: 630, alt: siteName });
const pageUrl = (origin: string, path: string) => `${origin}${path === '/' ? '' : path}`;

/** One line of plain text for search results and share cards, cut at a word. */
export function metaDescription(text: string, max = 160): string {
  const line = text.replace(/\s+/g, ' ').trim();
  if (line.length <= max) return line;
  const cut = line.slice(0, max - 1);
  const space = cut.lastIndexOf(' ');
  return `${(space > 0 ? cut.slice(0, space) : cut).trimEnd()}…`;
}

export const siteDescription = (siteName: string) => `دورات عملية وخطوات واضحة للتعلم والتطبيق من ${siteName}.`;

/** For the root layout. Every page inherits this, so it names no title and no address. */
export function siteShareDefaults(siteName: string): Pick<Metadata, 'openGraph' | 'twitter'> {
  return {
    openGraph: { type: 'website', locale: 'ar_SA', siteName, images: [shareImage(siteName)] },
    twitter: { card: 'summary_large_image', images: [SHARE_IMAGE] },
  };
}

/** For one public page. The canonical address is added only when the site's public https origin is configured. */
export function shareMetadata(page: { title: string; description: string; path: string; siteName: string; image?: string }, env: Env = process.env): Metadata {
  const { title, description, path, siteName, image } = page;
  const origin = siteOrigin(env);
  const url = origin ? pageUrl(origin, path) : null;
  return {
    description,
    ...(url ? { alternates: { canonical: url } } : {}),
    openGraph: { type: 'website', locale: 'ar_SA', siteName, title, description, images: [image ? { url: image, alt: title } : shareImage(siteName)], ...(url ? { url } : {}) },
    twitter: { card: 'summary_large_image', title, description, images: [image ?? SHARE_IMAGE] },
  };
}

/** schema.org description of a course, using only what the public course page already shows. */
export function courseJsonLd(course: { slug: string; title: string; summary: string }, centerName: string, env: Env = process.env) {
  const origin = siteOrigin(env);
  return {
    '@context': 'https://schema.org',
    '@type': 'Course',
    name: course.title,
    description: metaDescription(course.summary, 500) || course.title,
    inLanguage: 'ar',
    provider: { '@type': 'Organization', name: centerName, ...(origin ? { url: origin } : {}) },
    ...(origin ? { url: pageUrl(origin, `/courses/${course.slug}`) } : {}),
  };
}

/** Course text is typed by staff: escaping "<" keeps it from closing the script tag it is printed in. */
export const jsonLdScript = (data: object) => JSON.stringify(data).replace(/</g, '\\u003c');
