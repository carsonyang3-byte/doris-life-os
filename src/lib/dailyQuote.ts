import type { LibraryItem, Quote, WereadSnapshot } from '../types';
import { QUOTES } from './constants.ts';
import { quotesFromWereadSnapshot } from './wereadQuotes.ts';

export const RECENT_QUOTE_LIMIT = 10;
export const RECENT_QUOTE_KEY = 'doris-quote-recent';

export interface QuotePools {
  curated: Quote[];
  highlights: Quote[];
}

const META_KEYWORDS = ['开始时间', '结束时间', '阅读周期', '阅读时长', '个笔记', '<hr', '---'];

export function quoteId(quote: Quote): string {
  return `${quote.book}::${quote.text}`;
}

/** 阅读页里以前手动导入、后来同步留下的划线。 */
export function quotesFromLibrary(libraryItems?: LibraryItem[]): Quote[] {
  if (!libraryItems?.length) return [];
  const quotes: Quote[] = [];
  const seen = new Set<string>();

  for (const item of libraryItems) {
    const author = item.creator || '';
    if (item.wereadHighlights?.length) {
      for (const highlight of item.wereadHighlights) {
        const text = highlight.text?.trim() ?? '';
        if (text.length >= 8 && !seen.has(text)) {
          seen.add(text);
          quotes.push({ text, book: item.title, author });
        }
      }
      continue;
    }
    if (!item.note) continue;
    for (const line of item.note.split('\n')) {
      const trimmed = line.trim();
      if (!trimmed || trimmed === '...' || trimmed.startsWith('http')) continue;
      if (META_KEYWORDS.some((keyword) => trimmed.includes(keyword)) || seen.has(trimmed)) continue;
      if (trimmed.length >= 8 && !/^[\d\s:\-/]+$/.test(trimmed)) {
        seen.add(trimmed);
        quotes.push({ text: trimmed, book: item.title, author });
      }
    }
  }
  return quotes;
}

export function buildQuotePools(
  libraryItems?: LibraryItem[],
  snapshot?: WereadSnapshot | null,
  builtIn: Quote[] = QUOTES,
): QuotePools {
  const highlightSeen = new Set<string>();
  const highlights: Quote[] = [];
  for (const quote of [...quotesFromWereadSnapshot(snapshot), ...quotesFromLibrary(libraryItems)]) {
    if (highlightSeen.has(quote.text)) continue;
    highlightSeen.add(quote.text);
    highlights.push(quote);
  }

  const curated = builtIn.filter((quote) => quote.text.trim().length > 0);
  return { curated, highlights };
}

export function pickDailyQuote(
  pools: QuotePools,
  recentIds: string[],
  random: () => number = Math.random,
): Quote | null {
  const sources = [pools.curated, pools.highlights].filter((pool) => pool.length > 0);
  if (sources.length === 0) return null;

  const recent = new Set(recentIds);
  const order = sources.length === 2 && random() < 0.5 ? [sources[1], sources[0]] : sources;

  for (const pool of order) {
    const fresh = pool.filter((quote) => !recent.has(quoteId(quote)));
    const candidates = fresh.length > 0 ? fresh : pool;
    if (candidates.length === 0) continue;
    return candidates[Math.floor(random() * candidates.length)] ?? candidates[0];
  }
  return null;
}

export function rememberQuote(recentIds: string[], quote: Quote, limit = RECENT_QUOTE_LIMIT): string[] {
  const id = quoteId(quote);
  return [id, ...recentIds.filter((item) => item !== id)].slice(0, limit);
}

export function readRecentQuoteIds(storage: Pick<Storage, 'getItem'> | null): string[] {
  if (!storage) return [];
  try {
    const parsed = JSON.parse(storage.getItem(RECENT_QUOTE_KEY) || '[]');
    return Array.isArray(parsed) ? parsed.filter((item) => typeof item === 'string').slice(0, RECENT_QUOTE_LIMIT) : [];
  } catch {
    return [];
  }
}

export function writeRecentQuoteIds(storage: Pick<Storage, 'setItem'> | null, ids: string[]): void {
  if (!storage) return;
  try {
    storage.setItem(RECENT_QUOTE_KEY, JSON.stringify(ids.slice(0, RECENT_QUOTE_LIMIT)));
  } catch {
    /* 本地记不住也不影响显示 */
  }
}
