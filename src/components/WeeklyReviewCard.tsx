import { useMemo, useState } from 'react';
import { useJournal } from '../hooks/useJournal';
import { useLibrary } from '../hooks/useLibrary';
import { useTravel } from '../hooks/useTravel';
import { useWereadSnapshot } from '../hooks/useWereadSnapshot';
import {
  currentWeekKey,
  dismissWeekReview,
  listSmallDifferences,
  loadWeekReview,
  saveWeekReview,
  weekDates,
  weekReviewDismissed,
  weekReviewWritten,
} from '../lib/reflectStore';

const QUESTIONS = [
  { key: 'quote' as const, label: '这周读到的哪一句，还留在心里？' },
  { key: 'difference' as const, label: '这周哪个小不同，想多记一笔？' },
  { key: 'keep' as const, label: '下周想保留点什么？' },
];

export default function WeeklyReviewCard({ forceShow = false }: { forceShow?: boolean }) {
  const weekKey = currentWeekKey();
  const dates = useMemo(() => weekDates(), []);
  const { snapshot } = useWereadSnapshot();
  const { meEntries } = useJournal();
  const { items } = useLibrary();
  const { plans } = useTravel();
  const existing = loadWeekReview(weekKey);
  const [quote, setQuote] = useState(existing?.quote || '');
  const [difference, setDifference] = useState(existing?.difference || '');
  const [keep, setKeep] = useState(existing?.keep || '');
  const [hidden, setHidden] = useState(() => weekReviewDismissed(weekKey) || weekReviewWritten(weekKey));
  const [saved, setSaved] = useState(false);

  const highlights = useMemo(() => {
    const rows: { text: string; book: string }[] = [];
    for (const book of snapshot?.shelf.books ?? []) {
      for (const h of book.highlights ?? []) {
        const date = String(h.createDate || '');
        const text = String(h.markText || '').trim();
        if (!text || !dates.includes(date)) continue;
        rows.push({ text, book: book.title || '未名书' });
      }
    }
    return rows.slice(0, 3);
  }, [snapshot, dates]);

  const differences = listSmallDifferences().filter((item) => dates.includes(item.date) && item.text.trim());
  const journals = meEntries.filter((entry) => dates.includes(entry.date));
  const films = items.filter((item) => item.type === 'movie' && dates.includes(item.date));
  const trips = plans.filter((plan) => dates.includes(plan.startDate) || (plan.endDate && dates.includes(plan.endDate)));

  if (!forceShow && hidden) return null;

  const values = { quote, difference, keep };
  const setters = { quote: setQuote, difference: setDifference, keep: setKeep };

  return (
    <div className="card-base">
      <div className="flex items-center justify-between mb-3">
        <h2 className="section-title" style={{ color: 'var(--info)' }}>这周回顾</h2>
        {!forceShow && (
          <button
            type="button"
            className="text-[11px] text-[var(--text-muted)] bg-transparent border-none cursor-pointer"
            onClick={() => { dismissWeekReview(weekKey); setHidden(true); }}
          >
            先不写
          </button>
        )}
      </div>

      <div className="space-y-2 mb-4">
        {highlights.map((row) => (
          <div key={row.text} className="text-[12px] text-[var(--text-secondary)] leading-relaxed p-2.5 rounded-xl bg-[var(--bg-subtle)]">
            {row.text}
            <div className="text-[10px] text-[var(--text-muted)] mt-1">{row.book}</div>
          </div>
        ))}
        {differences.map((item) => (
          <div key={item.date} className="text-[12px] text-[var(--text-secondary)]">{item.date.slice(5)} · {item.text}</div>
        ))}
        {trips.map((trip) => (
          <div key={trip.id} className="text-[12px] text-[var(--text-secondary)]">出行 · {trip.title}</div>
        ))}
        {films.map((film) => (
          <div key={film.id} className="text-[12px] text-[var(--text-secondary)]">影片 · {film.title}</div>
        ))}
        {journals.map((entry) => (
          <div key={entry.id} className="text-[12px] text-[var(--text-secondary)]">日记 · {entry.title || entry.content.slice(0, 24)}</div>
        ))}
      </div>

      <div className="space-y-3">
        {QUESTIONS.map((question) => (
          <label key={question.key} className="block">
            <div className="text-[13px] text-[var(--text-primary)] mb-1.5">{question.label}</div>
            <textarea
              className="today-textarea w-full"
              rows={2}
              value={values[question.key]}
              onChange={(e) => setters[question.key](e.target.value)}
            />
          </label>
        ))}
      </div>
      <button
        type="button"
        className="btn-save mt-3"
        onClick={() => {
          saveWeekReview({
            weekKey,
            quote: quote.trim(),
            difference: difference.trim(),
            keep: keep.trim(),
            updatedAt: new Date().toISOString(),
          });
          setSaved(true);
          if (!forceShow) setHidden(true);
        }}
      >
        {saved ? '已记下' : '记下这周'}
      </button>
    </div>
  );
}
