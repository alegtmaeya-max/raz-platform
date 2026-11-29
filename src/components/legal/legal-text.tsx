import { Fragment } from 'react';
import { parseLegalText, type LegalInline } from '@/lib/legal/format';

const inline = (parts: LegalInline[]) => parts.map((part, i) => part.bold ? <strong key={i}>{part.text}</strong> : part.text);

/** Renders stored legal text as elements. Nothing is injected as HTML. */
export function LegalText({ body }: { body: string }) {
  return <>{parseLegalText(body).map((block, i) => {
    if (block.type === 'heading') return block.level === 2 ? <h2 key={i}>{inline(block.content)}</h2> : <h3 key={i}>{inline(block.content)}</h3>;
    if (block.type === 'list') {
      const items = block.items.map((item, j) => <li key={j}>{inline(item)}</li>);
      return block.ordered ? <ol key={i}>{items}</ol> : <ul key={i}>{items}</ul>;
    }
    return <p key={i}>{block.lines.map((line, j) => <Fragment key={j}>{j > 0 && <br />}{inline(line)}</Fragment>)}</p>;
  })}</>;
}
