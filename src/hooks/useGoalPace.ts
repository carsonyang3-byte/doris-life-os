import { useCallback, useEffect, useMemo, useState } from 'react';
import { useGarminHealth } from './useGarminHealth';
import { useJournal } from './useJournal';
import { useTravel } from './useTravel';
import { useWereadSnapshot } from './useWereadSnapshot';
import { getItem, setItem } from '../lib/storage';
import {
  build2027Paces,
  mondayOf,
  visionFromPaces,
  type BodyMetric,
  type BookTagMap,
  type StrengthLog,
} from '../lib/goalPace';

const TAG_KEY = 'doris_goal_book_tags';
const STRENGTH_KEY = 'doris_strength_log';
const BODY_KEY = 'doris_body_metrics';

function loadJSON<T>(key: string, fallback: T): T {
  try {
    return JSON.parse(getItem(key) || 'null') ?? fallback;
  } catch {
    return fallback;
  }
}

export function useGoalPace(year = 2027) {
  const { snapshot } = useWereadSnapshot();
  const garmin = useGarminHealth();
  const { meEntries, addEntry } = useJournal();
  const { plans } = useTravel();
  const [bookTags, setBookTags] = useState<BookTagMap>(() => loadJSON(TAG_KEY, {}));
  const [strength, setStrength] = useState<StrengthLog>(() => loadJSON(STRENGTH_KEY, { weeks: {}, manual: [] }));
  const [bodyMetrics, setBodyMetrics] = useState<BodyMetric[]>(() => loadJSON(BODY_KEY, []));

  useEffect(() => {
    if (!garmin?.activity?.week?.bytype) return;
    const today = new Date();
    const week = mondayOf(`${today.getFullYear()}-${String(today.getMonth() + 1).padStart(2, '0')}-${String(today.getDate()).padStart(2, '0')}`);
    const count = garmin.activity.week.bytype.strength_training?.n ?? garmin.activity.week.bytype.strength?.n ?? 0;
    setStrength((prev) => {
      if (prev.weeks[week] === count) return prev;
      const next = { ...prev, weeks: { ...prev.weeks, [week]: count } };
      setItem(STRENGTH_KEY, JSON.stringify(next));
      return next;
    });
  }, [garmin]);

  const paces = useMemo(
    () => build2027Paces({
      year,
      snapshot,
      garmin,
      journals: meEntries,
      trips: plans,
      bookTags,
      strength,
    }),
    [year, snapshot, garmin, meEntries, plans, bookTags, strength],
  );

  const setBookTag = useCallback((bookId: string, tag: 'count' | 'skip') => {
    setBookTags((prev) => {
      const next = { ...prev, [bookId]: tag };
      setItem(TAG_KEY, JSON.stringify(next));
      return next;
    });
  }, []);

  const addStrengthToday = useCallback(() => {
    const today = new Date();
    const date = `${today.getFullYear()}-${String(today.getMonth() + 1).padStart(2, '0')}-${String(today.getDate()).padStart(2, '0')}`;
    setStrength((prev) => {
      if (prev.manual.includes(date)) return prev;
      const next = { ...prev, manual: [...prev.manual, date] };
      setItem(STRENGTH_KEY, JSON.stringify(next));
      return next;
    });
  }, []);

  const addBodyMetric = useCallback((metric: BodyMetric) => {
    setBodyMetrics((prev) => {
      const next = [...prev.filter((m) => m.date !== metric.date), metric].sort((a, b) => a.date.localeCompare(b.date));
      setItem(BODY_KEY, JSON.stringify(next));
      return next;
    });
  }, []);

  const addTaggedNote = useCallback((kind: 'reading' | 'ordinary', content: string) => {
    const today = new Date();
    const date = `${today.getFullYear()}-${String(today.getMonth() + 1).padStart(2, '0')}-${String(today.getDate()).padStart(2, '0')}`;
    addEntry('me', {
      date,
      title: kind === 'reading' ? '阅读觉察' : '平常日子',
      content,
      tags: [kind === 'reading' ? '阅读觉察' : '平常日子'],
    });
  }, [addEntry]);

  return {
    paces,
    vision: visionFromPaces(paces),
    snapshot,
    bookTags,
    setBookTag,
    strength,
    addStrengthToday,
    bodyMetrics,
    addBodyMetric,
    addTaggedNote,
  };
}
