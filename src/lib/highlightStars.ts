const STAR_KEY = 'doris_highlight_stars';

export function highlightId(bookId: string, text: string): string {
  return `${bookId}::${text.trim().slice(0, 120)}`;
}

export function loadHighlightStars(): string[] {
  try {
    const raw = localStorage.getItem(STAR_KEY);
    const parsed = raw ? JSON.parse(raw) : [];
    return Array.isArray(parsed) ? parsed.filter((x) => typeof x === 'string') : [];
  } catch {
    return [];
  }
}

export function saveHighlightStars(ids: string[]) {
  localStorage.setItem(STAR_KEY, JSON.stringify(ids));
}

export { STAR_KEY };
