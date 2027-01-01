import type { WereadHighlightEntry } from '../types';

export interface WereadImportPayload {
  bookId: string;
  title: string;
  author: string;
  highlights: WereadHighlightEntry[];
}

export interface WereadBookPayload {
  bookId: string;
  title: string;
  author: string;
  readStatus: 1 | 2 | 3 | 4;
  category?: string;
  cover?: string;
}
