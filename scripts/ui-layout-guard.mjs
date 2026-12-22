// Layout guard shared by the browser QA runner and the local probe.
// Fails on (1) horizontal scrolling and (2) overlapping interactive elements, including a
// focus ring that would paint over a neighbouring control. Synthetic fixtures only.
export const GUARD_WIDTHS = [360, 768, 1280];

/** Runs inside the page. `errors` fail the run; `warnings` (controls under 44px) are reported only. */
export function measureLayout() {
  const problems = [], warnings = [];
  const root = document.documentElement;
  const overflow = Math.max(root.scrollWidth, document.body.scrollWidth) - root.clientWidth;
  if (overflow > 1) {
    // Name the elements that make the page scroll: an element clipped by a scrolling ancestor (a table in its wrapper) does not.
    const clipped = el => { for (let node = el.parentElement; node && node !== document.body; node = node.parentElement) {
      if (getComputedStyle(node).overflowX !== 'visible') return true; } return false; };
    const wide = [...document.body.querySelectorAll('*')].filter(el => {
      const r = el.getBoundingClientRect();
      return r.width > 0 && (r.right > root.clientWidth + 1 || r.left < -1) && getComputedStyle(el).position !== 'fixed' && !clipped(el);
    }).slice(0, 3).map(el => describe(el));
    problems.push(`horizontal-scroll:${overflow}px:${wide.join('|')}`);
  }
  const selector = 'a[href],button,input:not([type=hidden]),select,textarea,summary,[role=button],[role=tab],[role=link]';
  const visible = [...document.querySelectorAll(selector)].filter(el => {
    if (el.closest('.skip-link') || el.matches('.skip-link,[aria-hidden=true],[inert]') || el.closest('[aria-hidden=true],[inert]')) return false;
    const style = getComputedStyle(el), rect = el.getBoundingClientRect();
    if (style.visibility === 'hidden' || style.display === 'none' || Number(style.opacity) === 0) return false;
    if (rect.width < 3 || rect.height < 3) return false; // visually hidden helpers
    // Anything inside a closed <details> (at any depth) is not painted; only its own <summary> is.
    for (let node = el.parentElement; node; node = node.parentElement) {
      if (node.tagName === 'DETAILS' && !node.open && !(el.tagName === 'SUMMARY' && el.parentElement === node)) return false;
    }
    if (typeof el.checkVisibility === 'function' && !el.checkVisibility({ checkOpacity: true, checkVisibilityCSS: true })) return false;
    return true;
  });
  const boxes = visible.map(el => ({ el, rect: el.getBoundingClientRect(), fixed: isFixedOrSticky(el) }));
  for (let i = 0; i < boxes.length; i++) {
    for (let j = i + 1; j < boxes.length; j++) {
      const a = boxes[i], b = boxes[j];
      if (a.el.contains(b.el) || b.el.contains(a.el)) continue;
      if (a.fixed !== b.fixed) continue; // a sticky bar legitimately floats over scrolling content
      const x = Math.min(a.rect.right, b.rect.right) - Math.max(a.rect.left, b.rect.left);
      const y = Math.min(a.rect.bottom, b.rect.bottom) - Math.max(a.rect.top, b.rect.top);
      if (x > 1 && y > 1) { problems.push(`overlap:${describe(a.el)}<>${describe(b.el)}`); continue; }
      // Controls in one form that nearly touch: the 3px focus ring (plus offset) would paint over the neighbour.
      const form = a.el.closest('form');
      if (form && form === b.el.closest('form')) {
        const gap = x > 1 ? -y : y > 1 ? -x : Infinity;
        if (gap >= 0 && gap < 3) problems.push(`touching:${describe(a.el)}<>${describe(b.el)}:${Math.round(gap)}px`);
      }
    }
  }
  // Touch targets: controls must be at least 44px tall (text links inside paragraphs are exempt).
  for (const { el, rect } of boxes) {
    if (el.matches('input[type=checkbox],input[type=radio]') || el.closest('p,li,dd,label,summary,nav.breadcrumb')) continue;
    if (el.tagName === 'A' && getComputedStyle(el).display === 'inline') continue;
    if (rect.height < 44 && !el.closest('.skip-link')) warnings.push(`small-target:${describe(el)}:${Math.round(rect.height)}px`);
  }
  return { errors: [...new Set(problems)], warnings: [...new Set(warnings)] };

  function isFixedOrSticky(el) {
    for (let node = el; node && node !== document.body; node = node.parentElement) {
      const position = getComputedStyle(node).position;
      if (position === 'fixed' || position === 'sticky') return true;
    }
    return false;
  }
  function describe(el) {
    const id = el.id ? `#${el.id}` : '';
    const cls = typeof el.className === 'string' && el.className ? `.${el.className.trim().split(/\s+/).slice(0, 2).join('.')}` : '';
    const text = (el.getAttribute('aria-label') || el.textContent || el.getAttribute('name') || '').trim().replace(/\s+/g, ' ').slice(0, 24);
    return `${el.tagName.toLowerCase()}${id}${cls}${text ? `[${text}]` : ''}`;
  }
}

/** Measures the page at its current viewport. */
export async function layoutProblems(page) {
  await page.evaluate(() => document.fonts?.ready);
  return page.evaluate(measureLayout);
}
