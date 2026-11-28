// Safe, minimal formatting for legal texts. The stored text is plain; this turns it into a block list that
// React renders as elements. Raw HTML is never interpreted: angle brackets stay literal text.
//   ## / ### heading   - or * bullet   1. numbered item   **bold**   blank line = new paragraph
export type LegalInline = { text: string; bold: boolean };
export type LegalBlock =
  | { type: 'heading'; level: 2 | 3; content: LegalInline[] }
  | { type: 'paragraph'; lines: LegalInline[][] }
  | { type: 'list'; ordered: boolean; items: LegalInline[][] };

export function parseInline(text: string): LegalInline[] {
  const parts = text.split(/\*\*(.+?)\*\*/g);
  return parts.map((part, i) => ({ text: part, bold: i % 2 === 1 })).filter(part => part.text !== '');
}

export function parseLegalText(source: string): LegalBlock[] {
  const blocks: LegalBlock[] = [];
  let paragraph: string[] = [];
  let list: { ordered: boolean; items: string[] } | null = null;
  const flushParagraph = () => { if (paragraph.length) blocks.push({ type: 'paragraph', lines: paragraph.map(parseInline) }); paragraph = []; };
  const flushList = () => { if (list) blocks.push({ type: 'list', ordered: list.ordered, items: list.items.map(parseInline) }); list = null; };
  for (const raw of source.replace(/\r\n?/g, '\n').split('\n')) {
    const line = raw.trim();
    if (!line) { flushParagraph(); flushList(); continue; }
    const heading = /^(#{1,6})\s+(.+)$/.exec(line);
    if (heading) { flushParagraph(); flushList(); blocks.push({ type: 'heading', level: heading[1].length <= 2 ? 2 : 3, content: parseInline(heading[2]) }); continue; }
    const bullet = /^[-*]\s+(.+)$/.exec(line);
    const numbered = /^\d+[.)]\s+(.+)$/.exec(line);
    if (bullet || numbered) {
      const ordered = Boolean(numbered);
      flushParagraph();
      if (list && list.ordered !== ordered) flushList();
      if (!list) list = { ordered, items: [] };
      list.items.push((bullet ?? numbered)![1]);
      continue;
    }
    flushList(); paragraph.push(line);
  }
  flushParagraph(); flushList();
  return blocks;
}

/** Number of "[" / "]" characters still in the text; publishing is refused while this is not zero. */
export function placeholderCount(text: string): number {
  return (text.match(/[\[\]]/g) ?? []).length;
}
