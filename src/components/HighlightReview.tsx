import { useMemo, useState } from 'react';
import { useWereadSnapshot } from '../hooks/useWereadSnapshot';
import { getItem, setItem } from '../lib/storage';
import { highlightId, STAR_KEY } from '../lib/highlightStars';

interface Row {
  id: string;
  bookId: string;
  book: string;
  author: string;
  text: string;
  month: string;
}

function loadStars(): string[] {
  try {
    const parsed = JSON.parse(getItem(STAR_KEY) || '[]');
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

export default function HighlightReview() {
  const { snapshot, loading } = useWereadSnapshot();
  const [mode, setMode] = useState<'book' | 'month'>('book');
  const [query, setQuery] = useState('');
  const [group, setGroup] = useState('全部');
  const [stars, setStars] = useState<string[]>(() => loadStars());
  const [onlyStars, setOnlyStars] = useState(false);

  const rows = useMemo<Row[]>(() => {
    const out: Row[] = [];
    for (const book of snapshot?.shelf.books ?? []) {
      for (const h of book.highlights ?? []) {
        const text = String(h.markText ?? '').trim();
        if (!text) continue;
        const createDate = typeof h.createDate === 'string' ? h.createDate : '';
        let month = createDate.length >= 7 ? createDate.slice(0, 7) : '未知月份';
        if (month === '未知月份' && h.createTime) {
          const d = new Date(Number(h.createTime) * 1000);
          if (!Number.isNaN(d.getTime())) month = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`;
        }
        out.push({
          id: highlightId(book.bookId, text),
          bookId: book.bookId,
          book: book.title || '未名书',
          author: book.author || '',
          text,
          month,
        });
      }
    }
    return out;
  }, [snapshot]);

  const groups = useMemo(() => {
    const keys = mode === 'book' ? rows.map((r) => r.book) : rows.map((r) => r.month);
    return ['全部', ...Array.from(new Set(keys))];
  }, [rows, mode]);

  const visible = rows.filter((row) => {
    if (onlyStars && !stars.includes(row.id)) return false;
    if (group !== '全部' && (mode === 'book' ? row.book : row.month) !== group) return false;
    if (!query.trim()) return true;
    const q = query.trim();
    return row.text.includes(q) || row.book.includes(q) || row.author.includes(q);
  });

  const toggleStar = (id: string) => {
    setStars((prev) => {
      const next = prev.includes(id) ? prev.filter((x) => x !== id) : [...prev, id];
      setItem(STAR_KEY, JSON.stringify(next));
      return next;
    });
  };

  if (loading) return <div className="card-base p-4 text-[12px] text-[var(--text-muted)]">正在读取划线…</div>;
  if (!snapshot) return null;

  return (
    <div className="card-base p-4 space-y-3">
      <div className="flex items-center justify-between gap-2 flex-wrap">
        <h3 className="text-[14px] font-semibold text-[var(--text-primary)]">划线回顾</h3>
        <div className="text-[11px] text-[var(--text-muted)]">{rows.length} 条 · 收藏 {stars.length}</div>
      </div>
      <div className="flex gap-2 flex-wrap">
        <button type="button" className={`btn-sm text-[12px] ${mode === 'book' ? 'text-[var(--accent-dark)]' : ''}`} onClick={() => { setMode('book'); setGroup('全部'); }}>按书</button>
        <button type="button" className={`btn-sm text-[12px] ${mode === 'month' ? 'text-[var(--accent-dark)]' : ''}`} onClick={() => { setMode('month'); setGroup('全部'); }}>按月</button>
        <button type="button" className={`btn-sm text-[12px] ${onlyStars ? 'text-[var(--accent-dark)]' : ''}`} onClick={() => setOnlyStars((v) => !v)}>只看收藏</button>
      </div>
      <input className="today-input w-full text-[12px]" placeholder="搜索划线、书名或作者" value={query} onChange={(e) => setQuery(e.target.value)} />
      <div className="flex gap-1 overflow-x-auto pb-1">
        {groups.slice(0, 40).map((g) => (
          <button
            key={g}
            type="button"
            onClick={() => setGroup(g)}
            className={`shrink-0 text-[11px] px-2 py-1 rounded-full ${group === g ? 'bg-[var(--accent)] text-white' : 'bg-[var(--bg-subtle)] text-[var(--text-secondary)]'}`}
          >
            {g}
          </button>
        ))}
      </div>
      <div className="max-h-[420px] overflow-y-auto space-y-2 pr-1">
        {visible.length === 0 && <div className="text-[12px] text-[var(--text-muted)]">没有符合的划线</div>}
        {visible.map((row) => (
          <div key={row.id} className="p-3 rounded-xl bg-[var(--bg-subtle)]">
            <div className="flex items-start justify-between gap-2">
              <div className="text-[11px] text-[var(--text-muted)]">
                <span className="font-medium text-[var(--text-primary)]">{row.book}</span>
                {row.author ? ` · ${row.author}` : ''}
                {row.month !== '未知月份' ? ` · ${row.month}` : ''}
              </div>
              <button type="button" className="text-[14px] bg-transparent border-none cursor-pointer" onClick={() => toggleStar(row.id)} aria-label="收藏划线">
                {stars.includes(row.id) ? '★' : '☆'}
              </button>
            </div>
            <p className="text-[12px] text-[var(--text-secondary)] leading-relaxed mt-1 whitespace-pre-wrap">{row.text}</p>
          </div>
        ))}
      </div>
    </div>
  );
}
