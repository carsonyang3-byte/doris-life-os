import { useMemo, useState } from 'react';
import { useWereadSnapshot } from '../hooks/useWereadSnapshot';

function hoursLabel(seconds?: number | null) {
  if (!seconds || seconds <= 0) return '0 分钟';
  const h = Math.floor(seconds / 3600);
  const m = Math.round((seconds % 3600) / 60);
  if (h <= 0) return `${m} 分钟`;
  return `${h} 小时 ${m} 分钟`;
}

function statValue(stats: Record<string, unknown> | undefined, mode: string, field: string) {
  const current = stats?.current as Record<string, Record<string, unknown>> | undefined;
  const block = current?.[mode];
  const value = block?.[field];
  return typeof value === 'number' ? value : 0;
}

export default function WereadReadingPanel() {
  const { snapshot, loading } = useWereadSnapshot();
  const [showAllHighlights, setShowAllHighlights] = useState(false);

  const books = snapshot?.shelf.books;
  const reading = (books ?? []).filter((b) => (b.progress?.progress ?? 0) < 100 && !b.progress?.finished);
  const finished = (books ?? []).filter((b) => b.progress?.finished || b.progress?.progress === 100 || b.finishReading === 1);
  const highlights = useMemo(() => {
    const rows: { book: string; author: string; text: string; time: string }[] = [];
    for (const book of books ?? []) {
      for (const h of book.highlights ?? []) {
        const text = String(h.markText ?? '').trim();
        if (!text) continue;
        rows.push({
          book: book.title || '未名书',
          author: book.author || '',
          text,
          time: String(h.createDate ?? ''),
        });
      }
      for (const r of book.reviews ?? []) {
        const text = String(r.content || r.abstract || '').trim();
        if (!text) continue;
        rows.push({
          book: book.title || '未名书',
          author: book.author || '',
          text,
          time: String(r.createDate ?? ''),
        });
      }
    }
    return rows;
  }, [books]);

  if (loading) {
    return (
      <div className="card-base p-4 text-[12px] text-[var(--text-muted)]">正在读取微信读书同步数据…</div>
    );
  }

  if (!snapshot) {
    return (
      <div className="card-base p-4 space-y-1">
        <div className="text-[14px] font-semibold text-[var(--text-primary)]">微信读书</div>
        <p className="text-[12px] text-[var(--text-muted)] leading-relaxed">
          还没有同步到书架和阅读统计。每天北京时间 7:00 会自动同步；同步完成后，这里会显示时长、进度和划线。
        </p>
      </div>
    );
  }

  const monthSeconds = statValue(snapshot.stats, 'monthly', 'totalReadTime');
  const yearSeconds = statValue(snapshot.stats, 'annually', 'totalReadTime');
  const monthDays = statValue(snapshot.stats, 'monthly', 'readDays');
  const yearDays = statValue(snapshot.stats, 'annually', 'readDays');
  const visibleHighlights = showAllHighlights ? highlights : highlights.slice(0, 8);

  return (
    <div className="space-y-3">
      <div className="card-base p-4 space-y-4">
        <div className="flex items-center justify-between gap-2 flex-wrap">
          <div>
            <div className="text-[14px] font-semibold text-[var(--text-primary)]">微信读书</div>
            <div className="text-[11px] text-[var(--text-muted)] mt-0.5">
              {snapshot.profile?.name ? `${snapshot.profile.name} · ` : ''}
              同步于 {new Date(snapshot.syncedAt).toLocaleString('zh-CN')}
            </div>
          </div>
          <div className="text-[11px] text-[var(--text-muted)]">
            书架 {snapshot.shelf.counts.ebooks} 本 · 笔记 {snapshot.notebooks.totalNoteCount ?? highlights.length} 条
          </div>
        </div>

        <div className="grid grid-cols-2 md:grid-cols-4 gap-3">
          {[
            { label: '本月阅读', value: hoursLabel(monthSeconds) },
            { label: '本月天数', value: `${monthDays} 天` },
            { label: '今年阅读', value: hoursLabel(yearSeconds) },
            { label: '今年天数', value: `${yearDays} 天` },
          ].map((item) => (
            <div key={item.label} className="text-center p-2 rounded-xl bg-[var(--bg-subtle)]">
              <div className="text-[15px] font-semibold" style={{ color: '#7C9885' }}>{item.value}</div>
              <div className="text-[10px] text-[var(--text-muted)] mt-0.5">{item.label}</div>
            </div>
          ))}
        </div>
      </div>

      {reading.length > 0 && (
        <div className="card-base p-4 space-y-3">
          <div className="text-[14px] font-semibold text-[var(--text-primary)]">在读</div>
          {reading.slice(0, 8).map((book) => {
            const progress = book.progress?.progress ?? 0;
            return (
              <div key={book.bookId} className="space-y-1">
                <div className="flex items-center justify-between gap-2">
                  <div className="min-w-0">
                    <div className="text-[13px] text-[var(--text-primary)] truncate">{book.title}</div>
                    <div className="text-[11px] text-[var(--text-muted)]">{book.author}</div>
                  </div>
                  <div className="text-[11px] text-[var(--text-secondary)] shrink-0">{progress}%</div>
                </div>
                <div className="h-1.5 rounded-full bg-[var(--bg-subtle)] overflow-hidden">
                  <div className="h-full rounded-full" style={{ width: `${Math.min(progress, 100)}%`, background: '#7C9885' }} />
                </div>
              </div>
            );
          })}
        </div>
      )}

      {finished.length > 0 && (
        <div className="card-base p-4">
          <div className="text-[14px] font-semibold text-[var(--text-primary)] mb-2">已读完 {finished.length} 本</div>
          <div className="flex flex-wrap gap-2">
            {finished.slice(0, 12).map((book) => (
              <span key={book.bookId} className="text-[11px] px-2 py-1 rounded-full bg-[var(--bg-subtle)] text-[var(--text-secondary)]">
                {book.title}
              </span>
            ))}
          </div>
        </div>
      )}

      {highlights.length > 0 && (
        <div className="card-base p-4 space-y-2">
          <div className="flex items-center justify-between">
            <div className="text-[14px] font-semibold text-[var(--text-primary)]">划线与想法</div>
            <div className="text-[11px] text-[var(--text-muted)]">{highlights.length} 条</div>
          </div>
          {visibleHighlights.map((row, i) => (
            <div key={`${row.book}-${i}`} className="p-3 rounded-xl bg-[var(--bg-subtle)]">
              <div className="text-[11px] text-[var(--text-muted)] mb-1">
                {row.book}{row.author ? ` · ${row.author}` : ''}{row.time ? ` · ${row.time}` : ''}
              </div>
              <p className="text-[12px] text-[var(--text-secondary)] leading-relaxed whitespace-pre-wrap">{row.text}</p>
            </div>
          ))}
          {highlights.length > 8 && (
            <button type="button" className="btn-sm text-[12px]" onClick={() => setShowAllHighlights((v) => !v)}>
              {showAllHighlights ? '收起' : `查看全部 ${highlights.length} 条`}
            </button>
          )}
        </div>
      )}
    </div>
  );
}
