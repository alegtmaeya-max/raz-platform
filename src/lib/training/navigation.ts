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
