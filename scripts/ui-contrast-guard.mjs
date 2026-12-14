// WCAG colour-contrast check (axe-core, rule `color-contrast`) for the browser QA runner. Synthetic fixtures only.
// axe reads the real painted background of every text node, so text on cards, badges, tinted panels and table rows is checked,
// not only text on white. Elements axe cannot decide (images, gradients) come back as "incomplete" and are not counted.
import AxeBuilder from '@axe-core/playwright';

/** Pages where a contrast failure fails the run (package 11ب-1). Everywhere else it is reported only; 11ج makes it strict. */
export const CONTRAST_REQUIRED = new Set([
  '10-admin-home', '11-admin-training', '27-learners', '22-users', '21-roles', '28-enrollments', '19b-audit',
]);

const short = value => String(value ?? '').replace(/\s+/g, ' ').slice(0, 90);

/**
 * Returns { problems, checked }: one problem per failing element (selector, measured ratio, required ratio, colours) and the number of
 * elements axe actually evaluated. `checked` guards against a blind run: if axe evaluates nothing on a page full of text (for example
 * because a font failed to load), the caller must not read that as "no violations".
 */
export async function contrastProblems(page) {
  const { violations, passes, incomplete } = await new AxeBuilder({ page }).withRules(['color-contrast']).analyze();
  const count = list => list.reduce((sum, rule) => sum + rule.nodes.length, 0);
  const problems = violations.flatMap(violation => violation.nodes.map(node => {
    const data = node.any?.[0]?.data ?? {};
    return {
      target: short(Array.isArray(node.target) ? node.target.join(' ') : node.target),
      ratio: data.contrastRatio ?? null,
      expected: data.expectedContrastRatio ?? null,
      fg: data.fgColor ?? null,
      bg: data.bgColor ?? null,
    };
  }));
  return { problems, checked: count(violations) + count(passes), undecided: count(incomplete) };
}

export const describeContrast = problem => `${problem.target} ratio=${problem.ratio} need=${problem.expected} fg=${problem.fg} bg=${problem.bg}`;
