import { revalidateTag } from 'next/cache';
import { CATALOG_TAG } from '@/lib/catalog-cache';

/** Call after any change a visitor can see on the public catalog or a course page. */
export function revalidateCatalog() { revalidateTag(CATALOG_TAG, { expire: 0 }); }
