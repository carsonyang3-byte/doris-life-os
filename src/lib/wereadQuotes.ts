import type { Quote, WereadSnapshot } from '../types';

const MIN_QUOTE_LENGTH = 8;

/** 从微信读书快照里取出可展示的划线金句。 */
export function quotesFromWereadSnapshot(snapshot: WereadSnapshot | null | undefined): Quote[] {
  if (!snapshot?.shelf?.books?.length) return [];

  const quotes: Quote[] = [];
  const seen = new Set<string>();

  for (const book of snapshot.shelf.books) {
    const title = String(book.title || '').trim() || '未名书';
    const author = String(book.author || '').trim();
    for (const highlight of book.highlights ?? []) {
      const text = String(highlight.markText ?? '').replace(/\s+/g, ' ').trim();
      if (text.length < MIN_QUOTE_LENGTH) continue;
      if (seen.has(text)) continue;
      seen.add(text);
      quotes.push({ text, book: title, author });
    }
  }

  return quotes;
}
