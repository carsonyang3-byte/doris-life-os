import { useState, useMemo } from 'react';
import { useLibrary } from '../hooks';
import { useToday } from '../hooks';
import type { LibraryItem } from '../types';
import WereadReadingPanel from '../components/WereadReadingPanel';
import HighlightReview from '../components/HighlightReview';
import { BarChart, Bar, XAxis, YAxis, Tooltip, ResponsiveContainer, LineChart, Line, CartesianGrid } from 'recharts';

const TYPE_CONFIG = {
  book: { label: 'Book', labelCN: '读书', color: '#7C9885', icon: '📚' },
  movie: { label: 'Movie', labelCN: '电影', color: '#B57EDC', icon: '🎬' },
  blog: { label: 'Blog', labelCN: '博客', color: '#5B9BD5', icon: '💻' },
  podcast: { label: 'Podcast', labelCN: '播客', color: '#E8A87C', icon: '🎧' },
} as const;

const STATUS_CONFIG = {
  reading: { label: '在读/在看', color: 'var(--info)' },
  completed: { label: '已完成', color: 'var(--success)' },
  abandoned: { label: '弃了', color: 'var(--text-muted)' },
  in_progress: { label: '进行中', color: 'var(--warning)' },
} as const;

type ItemType = keyof typeof TYPE_CONFIG;
type ItemStatus = keyof typeof STATUS_CONFIG;

function buildWereadExportJson(items: LibraryItem[]): string {
  const highlights: Array<{
    bookTitle: string;
    author: string;
    bookId: string | null;
    text: string;
    time: string;
  }> = [];
  for (const item of items) {
    if (!item.wereadHighlights?.length) continue;
    for (const h of item.wereadHighlights) {
      highlights.push({
        bookTitle: item.title,
        author: item.creator ?? '',
        bookId: item.wereadBookId ?? null,
        text: h.text,
        time: h.time,
      });
    }
  }
  return JSON.stringify(
    { exportedAt: new Date().toISOString(), source: 'doris-life-os-library', highlights },
    null,
    2
  );
}

// ========== 页面组件 ==========

export default function LibraryPage() {
  const { todayStr } = useToday();
  const { items, addItem, updateItem, deleteItem, stats } = useLibrary();

  const [activeTab, setActiveTab] = useState<ItemType | 'all'>('all');
  const [showAddForm, setShowAddForm] = useState(false);
  const [newItem, setNewItem] = useState({
    type: 'book' as ItemType,
    title: '',
    creator: '',
    date: todayStr,
    rating: 0,
    status: 'completed' as ItemStatus,
    note: '',
  });

  const [editItem, setEditItem] = useState<{
    id: number; type: ItemType; title: string; creator: string;
    date: string; rating: number; status: ItemStatus; note: string;
  } | null>(null);

  const wereadFlatList = useMemo(() => {
    const rows: { book: string; author: string; text: string; time: string; itemId: number }[] = [];
    for (const item of items) {
      if (!item.wereadHighlights?.length) continue;
      for (const h of item.wereadHighlights) {
        rows.push({
          book: item.title,
          author: item.creator ?? '',
          text: h.text,
          time: h.time,
          itemId: item.id,
        });
      }
    }
    return rows;
  }, [items]);

  const handleExportWereadJson = () => {
    const blob = new Blob([buildWereadExportJson(items)], { type: 'application/json;charset=utf-8' });
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = `weread-highlights-${todayStr}.json`;
    a.click();
    URL.revokeObjectURL(a.href);
  };

  const filteredItems = useMemo(() => {
    if (activeTab === 'all') return items;
    return items.filter((i) => i.type === activeTab);
  }, [items, activeTab]);

  // ===== 阅读统计 =====
  const readingStats = useMemo(() => {
    const books = items.filter((i) => i.type === 'book');
    const completed = books.filter((i) => i.status === 'completed');
    const reading = books.filter((i) => i.status === 'reading' || i.status === 'in_progress');

    // 年度统计
    const yearMap: Record<string, number> = {};
    for (const b of completed) {
      const year = (b.finishedDate || b.date).slice(0, 4);
      yearMap[year] = (yearMap[year] || 0) + 1;
    }
    const yearlyData = Object.entries(yearMap)
      .sort(([a], [b]) => Number(a) - Number(b))
      .map(([year, count]) => ({ year, count }));

    // 当年月度统计
    const thisYear = new Date().getFullYear().toString();
    const monthMap: Record<string, number> = {};
    for (const b of completed) {
      const d = b.finishedDate || b.date;
      if (d.startsWith(thisYear)) {
        const m = String(Number(d.slice(5, 7)));
        monthMap[m] = (monthMap[m] || 0) + 1;
      }
    }
    const monthLabels = ['1月','2月','3月','4月','5月','6月','7月','8月','9月','10月','11月','12月'];
    const monthlyData = monthLabels.map((label, i) => ({
      month: label,
      count: monthMap[String(i + 1)] || 0,
    }));

    // 计算今年阅读量
    const thisYearCompleted = completed.filter(
      (b) => (b.finishedDate || b.date).startsWith(thisYear)
    ).length;

    return {
      totalBooks: books.length,
      completedBooks: completed.length,
      readingBooks: reading.length,
      thisYearCompleted,
      yearlyData,
      monthlyData,
    };
  }, [items]);

  const handleAdd = () => {
    if (!newItem.title.trim()) return;
    addItem(newItem);
    setNewItem({
      type: newItem.type,
      title: '',
      creator: '',
      date: todayStr,
      rating: 0,
      status: 'completed',
      note: '',
    });
    setShowAddForm(false);
  };

  const handleEdit = () => {
    if (!editItem || !editItem.title.trim()) return;
    updateItem(editItem.id, {
      title: editItem.title,
      creator: editItem.creator,
      date: editItem.date,
      rating: editItem.rating,
      status: editItem.status,
      note: editItem.note,
    });
    setEditItem(null);
  };

  const StarRating = ({ value, onChange }: { value: number; onChange: (v: number) => void }) => (
    <div className="flex gap-0.5">
      {[1, 2, 3, 4, 5].map((s) => (
        <button
          key={s}
          onClick={() => onChange(s === value ? 0 : s)}
          className="text-[16px] transition-transform hover:scale-110"
          style={{ opacity: s <= value ? 1 : 0.25 }}
        >
          ★
        </button>
      ))}
    </div>
  );

  return (
    <>
      {/* Stats Cards */}
      <div className="grid grid-cols-2 md:grid-cols-4 gap-3">
        {(['book', 'movie', 'blog', 'podcast'] as ItemType[]).map((type) => (
          <div key={type} className="card-base p-4 text-center">
            <div className="text-2xl mb-1">{TYPE_CONFIG[type].icon}</div>
            <div className="text-xl font-semibold" style={{ color: TYPE_CONFIG[type].color }}>
              {stats[type === 'book' ? 'books' : type === 'movie' ? 'movies' : type === 'blog' ? 'blogs' : 'podcasts']}
            </div>
            <div className="text-[11px] text-[var(--text-muted)]">{TYPE_CONFIG[type].labelCN}</div>
          </div>
        ))}
      </div>

      <WereadReadingPanel />
      <HighlightReview />

      {/* 阅读统计 */}
      {readingStats.totalBooks > 0 && (
        <div className="card-base p-4 space-y-4">
          <div className="text-[14px] font-semibold text-[var(--text-primary)]">阅读统计</div>

          {/* 总览卡片 */}
          <div className="grid grid-cols-4 gap-3">
            <div className="text-center p-2 rounded-xl bg-[var(--bg-subtle)]">
              <div className="text-lg font-bold" style={{ color: '#7C9885' }}>{readingStats.totalBooks}</div>
              <div className="text-[10px] text-[var(--text-muted)]">总书目</div>
            </div>
            <div className="text-center p-2 rounded-xl bg-[var(--bg-subtle)]">
              <div className="text-lg font-bold" style={{ color: 'var(--success)' }}>{readingStats.completedBooks}</div>
              <div className="text-[10px] text-[var(--text-muted)]">已读完</div>
            </div>
            <div className="text-center p-2 rounded-xl bg-[var(--bg-subtle)]">
              <div className="text-lg font-bold" style={{ color: 'var(--info)' }}>{readingStats.readingBooks}</div>
              <div className="text-[10px] text-[var(--text-muted)]">在读中</div>
            </div>
            <div className="text-center p-2 rounded-xl bg-[var(--bg-subtle)]">
              <div className="text-lg font-bold" style={{ color: '#5B9BD5' }}>{readingStats.thisYearCompleted}</div>
              <div className="text-[10px] text-[var(--text-muted)]">今年读完</div>
            </div>
          </div>

          {/* 图表区域 */}
          <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
            {/* 年度阅读量柱状图 */}
            {readingStats.yearlyData.length > 0 && (
              <div>
                <div className="text-[11px] text-[var(--text-muted)] mb-2">年度阅读量</div>
                <ResponsiveContainer width="100%" height={140}>
                  <BarChart data={readingStats.yearlyData} margin={{ top: 4, right: 8, bottom: 4, left: -12 }}>
                    <XAxis dataKey="year" tick={{ fontSize: 10, fill: 'var(--text-muted)' }} axisLine={false} tickLine={false} />
                    <YAxis allowDecimals={false} tick={{ fontSize: 10, fill: 'var(--text-muted)' }} axisLine={false} tickLine={false} />
                    <Tooltip contentStyle={{ fontSize: 11, borderRadius: 8 }} />
                    <Bar dataKey="count" radius={[4, 4, 0, 0]} fill="#7C9885" />
                  </BarChart>
                </ResponsiveContainer>
              </div>
            )}

            {/* 当年月度趋势 */}
            <div>
              <div className="text-[11px] text-[var(--text-muted)] mb-2">今年月度阅读趋势</div>
              <ResponsiveContainer width="100%" height={140}>
                <LineChart data={readingStats.monthlyData} margin={{ top: 4, right: 8, bottom: 4, left: -12 }}>
                  <CartesianGrid strokeDasharray="3 3" stroke="var(--border)" />
                  <XAxis dataKey="month" tick={{ fontSize: 9, fill: 'var(--text-muted)' }} axisLine={false} tickLine={false} interval={1} />
                  <YAxis allowDecimals={false} tick={{ fontSize: 10, fill: 'var(--text-muted)' }} axisLine={false} tickLine={false} />
                  <Tooltip contentStyle={{ fontSize: 11, borderRadius: 8 }} />
                  <Line type="monotone" dataKey="count" stroke="#5B9BD5" strokeWidth={2} dot={{ r: 3 }} />
                </LineChart>
              </ResponsiveContainer>
            </div>
          </div>
        </div>
      )}

      {/* Tab Bar + Action Buttons */}
      <div className="flex items-center gap-2 flex-wrap">
        <div className="flex gap-1 bg-[var(--bg-subtle)] p-1 rounded-xl">
          {(['all', 'book', 'movie', 'blog', 'podcast'] as const).map((tab) => (
            <button
              key={tab}
              onClick={() => setActiveTab(tab)}
              className={`px-3 py-1.5 rounded-lg text-[12px] font-medium transition-all ${
                activeTab === tab
                  ? 'bg-[var(--bg-card)] shadow-sm text-[var(--text-primary)]'
                  : 'text-[var(--text-muted)] hover:text-[var(--text-secondary)]'
              }`}
            >
              {tab === 'all' ? '全部' : TYPE_CONFIG[tab].labelCN}
            </button>
          ))}
        </div>
        <div className="flex gap-2 ml-auto flex-wrap justify-end">
          <button
            onClick={() => setShowAddForm(true)}
            className="btn-save"
          >
            + 添加记录
          </button>
        </div>
      </div>

      {wereadFlatList.length > 0 && (
        <div className="card-base p-4 space-y-3">
          <div className="flex items-center justify-between flex-wrap gap-2">
            <h3 className="text-[14px] font-semibold text-[var(--text-primary)]">书库里的划线</h3>
            <button type="button" onClick={handleExportWereadJson} className="btn-sm text-[12px]">
              导出为 JSON
            </button>
          </div>
          <div className="max-h-[320px] overflow-y-auto space-y-2 pr-1">
            {wereadFlatList.map((row, i) => (
              <div
                key={`${row.itemId}-${i}-${row.text.slice(0, 20)}`}
                className="p-3 rounded-xl bg-[var(--bg-subtle)] text-[12px] leading-relaxed"
              >
                <div className="flex flex-wrap gap-x-2 gap-y-0.5 text-[11px] text-[var(--text-muted)] mb-1">
                  <span className="font-medium text-[var(--text-primary)]">{row.book}</span>
                  {row.author && <span>{row.author}</span>}
                  <span>{row.time}</span>
                </div>
                <p className="text-[var(--text-secondary)] whitespace-pre-wrap">{row.text}</p>
              </div>
            ))}
          </div>
        </div>
      )}

      {/* Add Form Modal */}
      {showAddForm && (
        <div className="card-base" onClick={() => setShowAddForm(false)}>
          <div onClick={(e) => e.stopPropagation()} onSubmit={(e) => { e.preventDefault(); handleAdd(); }}>
            <h3 className="text-[15px] font-semibold text-[var(--text-primary)] mb-4">添加记录</h3>

            <div className="flex gap-2 mb-4">
              {(['book', 'movie', 'blog', 'podcast'] as ItemType[]).map((type) => (
                <button
                  key={type}
                  onClick={() => setNewItem((p) => ({ ...p, type }))}
                  className={`flex-1 py-2 rounded-lg text-[12px] font-medium transition-all ${
                    newItem.type === type
                      ? 'text-white shadow-sm'
                      : 'bg-[var(--bg-subtle)] text-[var(--text-secondary)]'
                  }`}
                  style={newItem.type === type ? { background: TYPE_CONFIG[type].color } : {}}
                >
                  {TYPE_CONFIG[type].icon} {TYPE_CONFIG[type].labelCN}
                </button>
              ))}
            </div>

            <div className="flex flex-col gap-3">
              <input
                type="text"
                className="today-input"
                placeholder={`${TYPE_CONFIG[newItem.type].labelCN}名称`}
                value={newItem.title}
                onChange={(e) => setNewItem((p) => ({ ...p, title: e.target.value }))}
                autoFocus
              />
              <input
                type="text"
                className="today-input"
                placeholder={newItem.type === 'movie' ? '导演' : newItem.type === 'blog' ? '博主' : '作者/主播'}
                value={newItem.creator}
                onChange={(e) => setNewItem((p) => ({ ...p, creator: e.target.value }))}
              />
              <div className="flex gap-3">
                <input
                  type="date"
                  className="today-input flex-1"
                  value={newItem.date}
                  onChange={(e) => setNewItem((p) => ({ ...p, date: e.target.value }))}
                />
                <select
                  className="today-input flex-1"
                  value={newItem.status}
                  onChange={(e) => setNewItem((p) => ({ ...p, status: e.target.value as ItemStatus }))}
                >
                  <option value="completed">已完成</option>
                  <option value="in_progress">进行中</option>
                  <option value="reading">在读/在看</option>
                  <option value="abandoned">弃了</option>
                </select>
              </div>
              <div>
                <span className="text-[11px] text-[var(--text-muted)] block mb-1.5">评分</span>
                <StarRating value={newItem.rating} onChange={(v) => setNewItem((p) => ({ ...p, rating: v }))} />
              </div>
              <textarea
                className="today-input resize-none"
                rows={2}
                placeholder="简短感想（选填）"
                value={newItem.note}
                onChange={(e) => setNewItem((p) => ({ ...p, note: e.target.value }))}
              />
              <div className="flex gap-2 mt-2">
                <button onClick={() => setShowAddForm(false)} className="btn-sm flex-1">取消</button>
                <button onClick={handleAdd} className="btn-save flex-1">保存</button>
              </div>
            </div>
          </div>
        </div>
      )}

      {/* Edit Modal */}
      {editItem && (
        <div className="fixed inset-0 bg-black/40 z-50 flex items-center justify-center p-4" onClick={() => setEditItem(null)}>
          <div className="card-base w-full max-w-lg" onClick={(e) => e.stopPropagation()}>
            <h3 className="text-[15px] font-semibold text-[var(--text-primary)] mb-4">编辑记录</h3>
            <div className="flex flex-col gap-3">
              <input
                type="text"
                className="today-input"
                placeholder="名称"
                value={editItem.title}
                onChange={(e) => setEditItem({ ...editItem, title: e.target.value })}
              />
              <input
                type="text"
                className="today-input"
                placeholder="作者"
                value={editItem.creator}
                onChange={(e) => setEditItem({ ...editItem, creator: e.target.value })}
              />
              <select
                className="today-input"
                value={editItem.status}
                onChange={(e) => setEditItem({ ...editItem, status: e.target.value as ItemStatus })}
              >
                <option value="completed">已读完</option>
                <option value="reading">在读</option>
                <option value="in_progress">进行中</option>
                <option value="abandoned">弃了</option>
              </select>
              <input
                type="date"
                className="today-input"
                value={editItem.date}
                onChange={(e) => setEditItem({ ...editItem, date: e.target.value })}
              />
              <div>
                <span className="text-[11px] text-[var(--text-muted)] block mb-1.5">评分</span>
                <div className="flex gap-0.5">
                  {[1, 2, 3, 4, 5].map((s) => (
                    <button
                      key={s}
                      onClick={() => setEditItem({ ...editItem, rating: s === editItem.rating ? 0 : s })}
                      className="text-[16px] transition-transform hover:scale-110"
                      style={{ opacity: s <= editItem.rating ? 1 : 0.25 }}
                    >
                      ★
                    </button>
                  ))}
                </div>
              </div>
              <textarea
                className="today-input resize-none"
                rows={2}
                placeholder="简短感想"
                value={editItem.note}
                onChange={(e) => setEditItem({ ...editItem, note: e.target.value })}
              />
              <div className="flex gap-2 mt-2">
                <button onClick={() => setEditItem(null)} className="btn-sm flex-1">取消</button>
                <button onClick={handleEdit} className="btn-save flex-1">保存</button>
              </div>
            </div>
          </div>
        </div>
      )}

      {/* Items List */}
      <div className="flex flex-col gap-3">
        {filteredItems.length === 0 ? (
          <div className="card-base text-center py-12">
            <div className="text-3xl mb-2">📖</div>
            <div className="text-[14px] text-[var(--text-muted)]">
              {activeTab === 'all' ? '还没有记录' : `还没有${TYPE_CONFIG[activeTab].labelCN}记录`}
            </div>
            <div className="text-[12px] text-[var(--text-muted)] mt-1">
              微信读书会每天自动同步书架。电影、博客和播客可以点「+ 添加记录」手动添加
            </div>
          </div>
        ) : (
          filteredItems.map((item) => (
            <div key={item.id} className="card-base p-4">
              <div className="flex items-start gap-3">
                <div
                  className="w-10 h-10 rounded-xl flex items-center justify-center text-xl shrink-0"
                  style={{ background: TYPE_CONFIG[item.type].color + '20' }}
                >
                  {TYPE_CONFIG[item.type].icon}
                </div>
                <div className="flex-1 min-w-0">
                  <div className="flex items-center gap-2 flex-wrap">
                    <span className="text-[14px] font-medium text-[var(--text-primary)]">{item.title}</span>
                    <span
                      className="text-[10px] px-2 py-0.5 rounded-full"
                      style={{ background: STATUS_CONFIG[item.status].color + '20', color: STATUS_CONFIG[item.status].color }}
                    >
                      {STATUS_CONFIG[item.status].label}
                    </span>
                  </div>
                  {item.creator && (
                    <div className="text-[12px] text-[var(--text-muted)] mt-0.5">
                      {item.type === 'movie' ? '导演' : item.type === 'blog' ? '博主' : '作者'}：{item.creator}
                    </div>
                  )}
                  {item.rating > 0 && (
                    <div className="flex gap-0.5 mt-1">
                      {[1, 2, 3, 4, 5].map((s) => (
                        <span key={s} className="text-[12px]" style={{ color: s <= item.rating! ? '#F5A623' : undefined, opacity: s <= item.rating! ? 1 : 0.2 }}>
                          ★
                        </span>
                      ))}
                    </div>
                  )}
                  {item.note && (
                    <div className="text-[12px] text-[var(--text-secondary)] mt-2 leading-relaxed whitespace-pre-line line-clamp-3">{item.note}</div>
                  )}
                  <div className="text-[10px] text-[var(--text-muted)] mt-2">{item.date}</div>
                </div>
                <div className="flex gap-1 shrink-0">
                  <button
                    onClick={() => setEditItem({
                      id: item.id, type: item.type as ItemType,
                      title: item.title, creator: item.creator || '',
                      date: item.date || todayStr,
                      rating: item.rating || 0,
                      status: item.status as ItemStatus,
                      note: item.note || '',
                    })}
                    className="w-7 h-7 rounded-md text-[11px] text-[var(--text-muted)] hover:bg-[var(--bg-hover)] hover:text-[var(--text-primary)] transition-colors"
                  >
                    ✎
                  </button>
                  <button
                    onClick={() => deleteItem(item.id)}
                    className="w-7 h-7 rounded-md text-[11px] text-[var(--text-muted)] hover:bg-[var(--bg-hover)] hover:text-[var(--danger)] transition-colors"
                  >
                    ×
                  </button>
                </div>
              </div>
            </div>
          ))
        )}
      </div>
    </>
  );
}
