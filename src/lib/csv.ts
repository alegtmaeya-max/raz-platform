// A spreadsheet runs a cell that starts with = + - @ as a formula, also after spaces or control characters, and a leading tab or
// carriage return can do the same. Every CSV export applies this one rule; each writer keeps its own quoting.
export function neutralizeFormula(text: string): string {
  return /^[\s\u0001-\u001f]*[=+\-@]|^[\t\r]/.test(text) ? `'${text}` : text;
}
