import type { Quote, WereadSnapshot } from '../types';

const MIN_QUOTE_LENGTH = 8;

/** 从微信读书快照里取出可展示的划线金句。 */
export function quotesFromWereadSnapshot(snapshot: WereadSnapshot | null | undefined, starredIds: string[] = []): Quote[] {
  if (!snapshot?.shelf?.books?.length) return [];

  const quotes: Quote[] = [];
  const seen = new Set<string>();

  for (const book of snapshot.shelf.books) {
    const title = String(book.title || '').trim() || '未名书';
    const author = String(book.author || '').trim();
    for (const highlight of book.highlights ?? []) {
      const raw = String(highlight.markText ?? '').trim();
      const text = raw.replace(/\s+/g, ' ');
      if (text.length < MIN_QUOTE_LENGTH) continue;
      if (seen.has(text)) continue;
      seen.add(text);
      const quote = { text, book: title, author };
      quotes.push(quote);
      const id = `${book.bookId}::${raw.slice(0, 120)}`;
      if (starredIds.includes(id)) {
        quotes.push(quote, quote);
      }
    }
  }

  return quotes;
}
