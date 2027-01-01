import { getItem, listKeys, setItem } from './storage';
import { formatDate, getWeekKey } from './utils';

export const DAILY_PROMPT = '今天和平时，有哪一点点不一样？';
export const DAILY_PLACEHOLDER = '一句话就够。';

export interface SmallDifference {
  date: string;
  text: string;
  photo?: string;
  updatedAt: string;
}

export interface WeekReview {
  weekKey: string;
  quote: string;
  difference: string;
  keep: string;
  updatedAt: string;
}

export interface HistoryItem {
  id: string;
  date: string;
  kind: string;
  text: string;
}

const DAILY_PREFIX = 'life-os-xiaobutong-';
const WEEK_PREFIX = 'life-os-week-review-';
const DISMISS_PREFIX = 'life-os-week-review-dismiss-';

export function loadSmallDifference(date: string): SmallDifference | null {
  try {
    const raw = getItem(DAILY_PREFIX + date);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as SmallDifference;
    if (!parsed || typeof parsed.text !== 'string') return null;
    return parsed;
  } catch {
    return null;
  }
}

export function saveSmallDifference(entry: SmallDifference) {
  setItem(DAILY_PREFIX + entry.date, JSON.stringify(entry));
}

export function listSmallDifferences(monthPrefix?: string): SmallDifference[] {
  return listKeys(DAILY_PREFIX)
    .map((key) => loadSmallDifference(key.slice(DAILY_PREFIX.length)))
    .filter((item): item is SmallDifference => !!item && (!monthPrefix || item.date.startsWith(monthPrefix)))
    .sort((a, b) => a.date.localeCompare(b.date));
}

export function loadWeekReview(weekKey: string): WeekReview | null {
  try {
    const raw = getItem(WEEK_PREFIX + weekKey);
    if (!raw) return null;
    return JSON.parse(raw) as WeekReview;
  } catch {
    return null;
  }
}

export function saveWeekReview(review: WeekReview) {
  setItem(WEEK_PREFIX + review.weekKey, JSON.stringify(review));
}

export function weekReviewWritten(weekKey: string): boolean {
  const review = loadWeekReview(weekKey);
  return !!(review && (review.quote.trim() || review.difference.trim() || review.keep.trim()));
}

export function dismissWeekReview(weekKey: string) {
  setItem(DISMISS_PREFIX + weekKey, '1');
}

export function weekReviewDismissed(weekKey: string): boolean {
  return getItem(DISMISS_PREFIX + weekKey) === '1';
}

export function isWeekend(date = new Date()): boolean {
  const day = date.getDay();
  return day === 0 || day === 6;
}

export function weekDates(date = new Date()): string[] {
  const day = date.getDay() || 7;
  const monday = new Date(date);
  monday.setDate(date.getDate() - day + 1);
  return Array.from({ length: 7 }, (_, i) => {
    const d = new Date(monday);
    d.setDate(monday.getDate() + i);
    return formatDate(d);
  });
}

export function currentWeekKey(date = new Date()): string {
  return getWeekKey(date);
}

function answersText(raw: string | null): string {
  if (!raw) return '';
  try {
    const parsed = JSON.parse(raw) as Record<string, string>;
    return Object.entries(parsed)
      .filter(([, value]) => String(value || '').trim())
      .map(([question, value]) => `${question}\n${value}`)
      .join('\n\n');
  } catch {
    return raw;
  }
}

/** 旧的每日/每周反思和觉察，只读展示，不改原记录。 */
export function listReflectionHistory(): HistoryItem[] {
  const items: HistoryItem[] = [];
  for (const key of listKeys('life-os-reflect-daily-')) {
    const date = key.replace('life-os-reflect-daily-', '');
    const text = answersText(getItem(key));
    if (text) items.push({ id: key, date, kind: '以前的每日反思', text });
  }
  for (const key of listKeys('life-os-reflect-weekly-')) {
    const date = key.replace('life-os-reflect-weekly-', '');
    const text = answersText(getItem(key));
    if (text) items.push({ id: key, date, kind: '以前的每周反思', text });
  }
  for (const key of listKeys('life-os-today-')) {
    const date = key.replace('life-os-today-', '');
    try {
      const parsed = JSON.parse(getItem(key) || 'null') as { awareness?: string } | null;
      const text = parsed?.awareness?.trim();
      if (text) items.push({ id: key, date, kind: '以前的觉察', text });
    } catch {
      /* ignore */
    }
  }
  return items.sort((a, b) => b.date.localeCompare(a.date));
}

export async function compressReflectionPhoto(file: File): Promise<string> {
  const dataUrl = await new Promise<string>((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result || ''));
    reader.onerror = () => reject(new Error('read failed'));
    reader.readAsDataURL(file);
  });
  const image = await new Promise<HTMLImageElement>((resolve, reject) => {
    const img = new Image();
    img.onload = () => resolve(img);
    img.onerror = () => reject(new Error('image failed'));
    img.src = dataUrl;
  });
  const maxWidth = 800;
  const scale = image.width > maxWidth ? maxWidth / image.width : 1;
  const canvas = document.createElement('canvas');
  canvas.width = Math.round(image.width * scale);
  canvas.height = Math.round(image.height * scale);
  const ctx = canvas.getContext('2d');
  if (!ctx) throw new Error('canvas failed');
  ctx.drawImage(image, 0, 0, canvas.width, canvas.height);
  const compressed = canvas.toDataURL('image/jpeg', 0.62);
  if (compressed.length > 220000) throw new Error('too large');
  return compressed;
}
