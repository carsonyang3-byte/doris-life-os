import { useState, useCallback, useEffect, useMemo, useRef } from 'react';
import type { TodayRecord, Quote, LibraryItem, WereadSnapshot } from '../types';
import { QUOTES, DAILY_QUESTION_SETS, DAILY_SET_KEYS } from '../lib/constants';
import {
  buildQuotePools,
  pickDailyQuote,
  quoteId,
  readRecentQuoteIds,
  rememberQuote,
  writeRecentQuoteIds,
} from '../lib/dailyQuote';
import { formatDate, getGreeting, formatDateCN } from '../lib/utils';
import { getItem, setItem } from '../lib/storage';

const TODAY_PREFIX = 'life-os-today-';
const AWARENESS_PREFIX = 'life-os-awareness-';

// ── 自动轮换：按 dayOfYear 决定当天用哪套 daily set ──
function getAutoDailySet(dateStr: string): string {
  const d = new Date(dateStr + 'T00:00:00');
  const dayOfYear = Math.floor((d.getTime() - new Date(d.getFullYear(), 0, 0).getTime()) / 86400000);
  return DAILY_SET_KEYS[dayOfYear % DAILY_SET_KEYS.length];
}

export function useToday() {
  const [date] = useState(new Date());
  const todayStr = formatDate(date);
  const greeting = getGreeting(date.getHours());
  const dateCN = formatDateCN(todayStr);

  // 从自动轮换的 set 中取今天的每日一题
  const todayQ = useMemo(() => {
    const autoSetKey = getAutoDailySet(todayStr);
    const questions = DAILY_QUESTION_SETS[autoSetKey as keyof typeof DAILY_QUESTION_SETS];
    if (!questions || questions.length === 0) return { q: '今天有什么值得记录的？', framework: 'Daily' };
    const dayOfYear = Math.floor((date.getTime() - new Date(date.getFullYear(), 0, 0).getTime()) / 86400000);
    return questions[dayOfYear % questions.length];
  }, [todayStr, date]);

  const quoteIndex = Math.floor(
    (date.getTime() - new Date(date.getFullYear(), 0, 0).getTime()) / 86400000
  ) % QUOTES.length;

  return { date, todayStr, greeting, dateCN, todayQ, quoteIndex };
}

export function useTodayData() {
  const todayStr = formatDate(new Date());

  const [tasks, setTasks] = useState<string[]>(['', '', '']);
  const [happy, setHappy] = useState('');
  const [awareness, setAwareness] = useState('');
  const [saved, setSaved] = useState(false);

  useEffect(() => {
    try {
      const data: TodayRecord | null = JSON.parse(getItem(TODAY_PREFIX + todayStr) || 'null');
      if (data) {
        setTasks(data.tasks.length >= 3 ? data.tasks : [...data.tasks, ...Array(3 - data.tasks.length).fill('')]);
        setHappy(data.happy);
        setAwareness(data.awareness);
      }
    } catch { /* ignore */ }
  }, [todayStr]);

  const save = useCallback(() => {
    const data: TodayRecord = {
      date: todayStr,
      tasks: tasks.filter((t) => t.trim()),
      happy,
      awareness,
    };
    setItem(TODAY_PREFIX + todayStr, JSON.stringify(data));
    if (awareness) setItem(AWARENESS_PREFIX + todayStr, '1');
    setSaved(true);
    setTimeout(() => setSaved(false), 1500);
  }, [todayStr, tasks, happy, awareness]);

  return { tasks, setTasks, happy, setHappy, awareness, setAwareness, save, saved };
}

function localStore(): Storage | null {
  try {
    return typeof localStorage === 'undefined' ? null : localStorage;
  } catch {
    return null;
  }
}

export function useQuotes(libraryItems?: LibraryItem[], _todayStr?: string, snapshot?: WereadSnapshot | null) {
  const pools = useMemo(() => buildQuotePools(libraryItems, snapshot), [libraryItems, snapshot]);
  const poolsRef = useRef(pools);
  poolsRef.current = pools;

  const [current, setCurrent] = useState<Quote>(() => {
    const storage = localStore();
    const recent = readRecentQuoteIds(storage);
    const picked = pickDailyQuote(buildQuotePools(libraryItems, snapshot), recent) ?? QUOTES[0];
    writeRecentQuoteIds(storage, rememberQuote(recent, picked));
    return picked;
  });

  const highlightCount = pools.highlights.length;
  const seenHighlights = useRef(highlightCount);

  useEffect(() => {
    if (seenHighlights.current === 0 && highlightCount > 0) {
      const storage = localStore();
      const recent = readRecentQuoteIds(storage);
      const picked = pickDailyQuote(poolsRef.current, recent);
      if (picked) {
        writeRecentQuoteIds(storage, rememberQuote(recent, picked));
        setCurrent(picked);
      }
    }
    seenHighlights.current = highlightCount;
  }, [highlightCount]);

  const next = () => {
    const storage = localStore();
    const recent = readRecentQuoteIds(storage);
    const picked = pickDailyQuote(poolsRef.current, recent);
    if (!picked) return;
    writeRecentQuoteIds(storage, rememberQuote(recent, picked));
    setCurrent(picked);
  };

  const highlightIds = useMemo(() => new Set(pools.highlights.map(quoteId)), [pools.highlights]);
  const isFromLibrary = highlightIds.has(quoteId(current));

  return {
    current,
    next,
    isFromLibrary,
    libraryCount: pools.highlights.length,
  };
}
