/** Editor tab/focus links keep mounted forms. Other links may discard a draft. */
export function preservesTrainingDraft(currentHref: string, nextHref: string): boolean {
  try {
    const current = new URL(currentHref);
    const next = new URL(nextHref, current);
    if (current.origin !== next.origin || current.pathname !== next.pathname) return false;
    for (const key of ['tab', 'focus']) { current.searchParams.delete(key); next.searchParams.delete(key); }
    current.searchParams.sort(); next.searchParams.sort();
    return current.search === next.search;
  } catch { return false; }
}

/** A dirty editor only stays mounted for tab, focus and anchor changes on the same record. */
export function losesTrainingDraft(currentHref: string, nextHref: string): boolean {
  return !preservesTrainingDraft(currentHref, nextHref);
}
