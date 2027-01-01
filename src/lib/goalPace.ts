import type { JournalEntry, TravelPlan, WereadSnapshot, WereadSnapshotBook } from '../types';
import type { GarminHealthData } from '../hooks/useGarminHealth';

export type PaceState = '超前' | '正常' | '落后';

export interface PacePart {
  label: string;
  actual: string;
  expected: string;
  state: PaceState;
}

export interface GoalPace {
  id: string;
  title: string;
  desc: string;
  color: string;
  state: PaceState;
  parts: PacePart[];
  /** 0-100，只表示相对全年目标的完成比例，给需要数字的地方用 */
  ratio: number;
}

export interface BookTagMap {
  [bookId: string]: 'count' | 'skip';
}

export interface StrengthLog {
  weeks: Record<string, number>;
  manual: string[];
}

export interface BodyMetric {
  date: string;
  waist?: number;
  bodyFat?: number;
}

const PHILOSOPHY_CATEGORY = /哲学|宗教|佛学|佛教/;
const PHILOSOPHY_TITLE = /哲学|佛学|佛教|禅|金刚经|坛经|道德经|心经|论语|庄子|老子|传习录|坛经/;

export function yearFraction(year: number, today = new Date()): number {
  const start = new Date(year, 0, 1);
  const end = new Date(year + 1, 0, 1);
  if (today < start) return 0;
  if (today >= end) return 1;
  return (today.getTime() - start.getTime()) / (end.getTime() - start.getTime());
}

export function paceState(actual: number, expected: number, grace = 0.15): PaceState {
  if (expected <= 0) return actual > 0 ? '超前' : '正常';
  if (actual >= expected * (1 + grace)) return '超前';
  if (actual + 1e-6 < expected * (1 - grace)) return '落后';
  return '正常';
}

function annualPace(actual: number, expected: number, today: Date, year: number): PaceState {
  const start = new Date(year, 0, 1);
  const days = Math.floor((today.getTime() - start.getTime()) / 86400000) + 1;
  if (today.getFullYear() === year && days <= 7) {
    if (actual <= 0) return '正常';
    return paceState(actual, expected, 0.5);
  }
  return paceState(actual, expected);
}

export function worstState(states: PaceState[]): PaceState {
  if (states.includes('落后')) return '落后';
  if (states.every((s) => s === '超前')) return '超前';
  return '正常';
}

export function mondayOf(dateStr: string): string {
  const d = new Date(`${dateStr}T00:00:00`);
  const day = d.getDay();
  const diff = day === 0 ? -6 : 1 - day;
  d.setDate(d.getDate() + diff);
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, '0');
  const dayNum = String(d.getDate()).padStart(2, '0');
  return `${y}-${m}-${dayNum}`;
}

export function classifyBook(book: { category?: string; title?: string }, tag?: 'count' | 'skip'): 'yes' | 'no' | 'unsure' {
  if (tag === 'count') return 'yes';
  if (tag === 'skip') return 'no';
  const category = book.category || '';
  const title = book.title || '';
  if (PHILOSOPHY_CATEGORY.test(category) || PHILOSOPHY_TITLE.test(title) || /人生哲学/.test(category)) return 'yes';
  if (!category) return 'unsure';
  return 'no';
}

export function finishedInYear(book: WereadSnapshotBook, year: number): boolean {
  const finish = book.progress?.finishDate || '';
  const done = !!(book.progress?.finished || book.progress?.progress === 100 || book.finishReading === 1);
  return done && String(finish).startsWith(String(year));
}

export function readingSecondsInYear(snapshot: WereadSnapshot | null, year: number): number {
  if (!snapshot) return 0;
  const history = snapshot.stats?.annuallyHistory;
  if (Array.isArray(history)) {
    for (const row of history) {
      if (!row || typeof row !== 'object') continue;
      const item = row as { baseTime?: number; totalReadTime?: number };
      if (!item.baseTime) continue;
      const y = new Date(item.baseTime * 1000).getFullYear();
      if (y === year && typeof item.totalReadTime === 'number') return item.totalReadTime;
    }
  }
  if (year === new Date().getFullYear()) {
    const current = snapshot.stats?.current as { annually?: { totalReadTime?: number } } | undefined;
    return current?.annually?.totalReadTime ?? 0;
  }
  return 0;
}

function monthsElapsedBeforeCurrent(year: number, today: Date): number {
  if (today.getFullYear() > year) return 12;
  if (today.getFullYear() < year) return 0;
  return today.getMonth();
}

function quartersElapsedBeforeCurrent(year: number, today: Date): number {
  if (today.getFullYear() > year) return 4;
  if (today.getFullYear() < year) return 0;
  return Math.floor(today.getMonth() / 3);
}

function journalMatches(entry: JournalEntry, year: number, month: number, kind: 'reading' | 'ordinary'): boolean {
  if (!entry.date?.startsWith(`${year}-${String(month).padStart(2, '0')}`)) return false;
  const tags = entry.tags || [];
  const text = `${entry.title || ''} ${entry.content || ''}`;
  if (kind === 'reading') {
    return tags.includes('阅读觉察') || /读|书|哲学|佛|觉察|笔记/.test(text);
  }
  return tags.includes('平常日子') || /平常|普通的一天|平凡|日常/.test(text);
}

function countMonths(entries: JournalEntry[], year: number, kind: 'reading' | 'ordinary', today: Date): { done: number; expected: number } {
  const lastMonth = today.getFullYear() > year ? 12 : today.getFullYear() < year ? 0 : today.getMonth() + 1;
  let done = 0;
  for (let month = 1; month <= lastMonth; month++) {
    if (entries.some((e) => journalMatches(e, year, month, kind))) done += 1;
  }
  return { done, expected: monthsElapsedBeforeCurrent(year, today) };
}

export function weeksInYearUntil(year: number, today: Date): string[] {
  const weeks: string[] = [];
  const cursor = new Date(year, 0, 1);
  const end = today.getFullYear() > year ? new Date(year, 11, 31) : today;
  const seen = new Set<string>();
  while (cursor <= end) {
    const key = mondayOf(`${cursor.getFullYear()}-${String(cursor.getMonth() + 1).padStart(2, '0')}-${String(cursor.getDate()).padStart(2, '0')}`);
    if (!seen.has(key)) {
      seen.add(key);
      weeks.push(key);
    }
    cursor.setDate(cursor.getDate() + 1);
  }
  return weeks;
}

export function build2027Paces(input: {
  year: number;
  today?: Date;
  snapshot: WereadSnapshot | null;
  garmin: GarminHealthData | null;
  journals: JournalEntry[];
  trips: TravelPlan[];
  bookTags: BookTagMap;
  strength: StrengthLog;
}): GoalPace[] {
  const year = input.year;
  const today = input.today ?? new Date();
  const books = input.snapshot?.shelf.books ?? [];
  const finished = books.filter((b) => finishedInYear(b, year));
  const counted = finished.filter((b) => classifyBook(b, input.bookTags[b.bookId]) === 'yes');
  const bookExpected = 6 * yearFraction(year, today);
  const readingNotes = countMonths(input.journals, year, 'reading', today);
  const ordinary = countMonths(input.journals, year, 'ordinary', today);

  const yearDays = (input.garmin?.days ?? []).filter((d) => d.date.startsWith(String(year)) && typeof d.steps === 'number');
  const avgSteps = yearDays.length ? yearDays.reduce((s, d) => s + (d.steps || 0), 0) / yearDays.length : 0;

  const weeks = weeksInYearUntil(year, today);
  const currentWeek = mondayOf(`${today.getFullYear()}-${String(today.getMonth() + 1).padStart(2, '0')}-${String(today.getDate()).padStart(2, '0')}`);
  let weeksMet = 0;
  let weeksJudged = 0;
  for (const week of weeks) {
    const garminCount = input.strength.weeks[week] ?? 0;
    const manualCount = input.strength.manual.filter((d) => mondayOf(d) === week).length;
    const met = garminCount + manualCount >= 2;
    const weekEnded = week !== currentWeek || today.getDay() === 0;
    if (met) {
      weeksMet += 1;
      weeksJudged += 1;
    } else if (weekEnded) {
      weeksJudged += 1;
    }
  }
  const missed = Math.max(0, weeksJudged - weeksMet);
  const strengthState: PaceState = missed >= 3 ? '落后' : weeksJudged > 0 && weeksMet >= weeksJudged ? '超前' : '正常';

  const readSeconds = readingSecondsInYear(input.snapshot, year);
  const readHours = readSeconds / 3600;
  const readExpected = 250 * yearFraction(year, today);

  const trips = input.trips.filter((t) => (t.startDate || '').startsWith(String(year)));
  const quartersDone = new Set(trips.map((t) => Math.floor((Number((t.startDate || '').slice(5, 7)) - 1) / 3))).size;
  const quarterExpected = quartersElapsedBeforeCurrent(year, today);

  const philosophy: GoalPace = {
    id: 'philosophy',
    title: '深入哲学和佛学',
    desc: '2027 年读完 6 本哲学、佛学或相近的书，每月一篇阅读或觉察笔记',
    color: '#5B9BD5',
    state: worstState([
      annualPace(counted.length, Math.max(bookExpected, 0.01), today, year),
      paceState(readingNotes.done, readingNotes.expected),
    ]),
    ratio: Math.round(((counted.length / 6) * 0.7 + (readingNotes.done / 12) * 0.3) * 100),
    parts: [
      { label: '读完的书', actual: `${counted.length} 本`, expected: `到今天约 ${bookExpected.toFixed(1)} 本，全年 6 本`, state: annualPace(counted.length, Math.max(bookExpected, 0.01), today, year) },
      { label: '阅读或觉察笔记', actual: `${readingNotes.done} 个月`, expected: `已结束的月份 ${readingNotes.expected} 个，全年 12 个`, state: paceState(readingNotes.done, readingNotes.expected) },
    ],
  };

  const health: GoalPace = {
    id: 'health',
    title: '身体健康',
    desc: '每周力量训练 2 次，日均 8000 步以上。腰围和体脂每季记一次，只看趋势',
    color: '#5BAD6F',
    state: worstState([
      strengthState,
      yearDays.length === 0 ? '正常' : avgSteps >= 8800 ? '超前' : avgSteps >= 8000 ? '正常' : '落后',
    ]),
    ratio: Math.round((((weeks.length ? weeksMet / Math.max(weeksJudged, 1) : 0) + Math.min(avgSteps / 8000, 1.2) / 1.2) / 2) * 100),
    parts: [
      { label: '力量训练', actual: `${weeksMet} / ${weeksJudged} 周达到每周 2 次`, expected: '漏掉一两周仍算正常，全年按做到的周数计', state: strengthState },
      { label: '日均步数', actual: yearDays.length ? `${Math.round(avgSteps)} 步` : '还没有今年的步数', expected: '8000 步', state: yearDays.length === 0 ? '正常' : avgSteps >= 8800 ? '超前' : avgSteps >= 8000 ? '正常' : '落后' },
    ],
  };

  const reading: GoalPace = {
    id: 'reading',
    title: '阅读和好奇',
    desc: '2027 年阅读约 250 小时',
    color: '#C9A96E',
    state: annualPace(readHours, Math.max(readExpected, 0.2), today, year),
    ratio: Math.min(100, Math.round((readHours / 250) * 100)),
    parts: [
      { label: '今年阅读', actual: `${readHours.toFixed(1)} 小时`, expected: `到今天约 ${readExpected.toFixed(1)} 小时，全年 250 小时`, state: annualPace(readHours, Math.max(readExpected, 0.2), today, year) },
    ],
  };

  const present: GoalPace = {
    id: 'present',
    title: '活在当下',
    desc: '每月一篇值得记住的平常日子，每季一次短途出行',
    color: '#E8963F',
    state: worstState([
      paceState(ordinary.done, ordinary.expected),
      paceState(quartersDone, quarterExpected),
    ]),
    ratio: Math.round(((ordinary.done / 12) * 0.6 + (quartersDone / 4) * 0.4) * 100),
    parts: [
      { label: '平常日子', actual: `${ordinary.done} 个月`, expected: `已结束的月份 ${ordinary.expected} 个`, state: paceState(ordinary.done, ordinary.expected) },
      { label: '短途出行', actual: `${quartersDone} 个季度`, expected: `已结束的季度 ${quarterExpected} 个，全年 4 次`, state: paceState(quartersDone, quarterExpected) },
    ],
  };

  return [philosophy, health, reading, present];
}

export function visionFromPaces(paces: GoalPace[]): Record<string, { value: number; note: string } | null> {
  const byId = Object.fromEntries(paces.map((p) => [p.id, p]));
  const from = (id: string) => {
    const pace = byId[id];
    if (!pace) return null;
    return { value: Math.max(0, Math.min(100, pace.ratio)), note: `${pace.title}：${pace.parts.map((p) => `${p.label} ${p.actual}`).join('，')}` };
  };
  return {
    身体健康: from('health'),
    内在稳定: from('philosophy'),
    个人成长: from('reading'),
    生活品质: from('present'),
    家庭关系: null,
    财务自由: null,
  };
}
