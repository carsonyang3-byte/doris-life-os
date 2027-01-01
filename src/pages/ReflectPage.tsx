import { useMemo, useState } from 'react';
import WeeklyReviewCard from '../components/WeeklyReviewCard';
import { formatDate } from '../lib/utils';
import {
  DAILY_PLACEHOLDER,
  DAILY_PROMPT,
  compressReflectionPhoto,
  listReflectionHistory,
  listSmallDifferences,
  loadSmallDifference,
  saveSmallDifference,
} from '../lib/reflectStore';

export default function ReflectPage() {
  const todayStr = formatDate(new Date());
  const [date, setDate] = useState(todayStr);
  const existing = loadSmallDifference(date);
  const [text, setText] = useState(existing?.text || '');
  const [photo, setPhoto] = useState(existing?.photo || '');
  const [saved, setSaved] = useState(false);
  const [photoError, setPhotoError] = useState('');
  const [month, setMonth] = useState(todayStr.slice(0, 7));
  const [showHistory, setShowHistory] = useState(false);

  const monthEntries = useMemo(() => listSmallDifferences(month), [month, saved]);
  const history = useMemo(() => listReflectionHistory(), []);

  const loadDate = (next: string) => {
    const entry = loadSmallDifference(next);
    setDate(next);
    setText(entry?.text || '');
    setPhoto(entry?.photo || '');
    setSaved(false);
    setPhotoError('');
  };

  return (
    <>
      <div className="card-base card-accent">
        <div className="flex items-center justify-between gap-2 mb-3">
          <h2 className="section-title text-[var(--accent)]">小不同</h2>
          <input
            type="date"
            className="today-input text-[12px] w-auto"
            value={date}
            max={todayStr}
            onChange={(e) => loadDate(e.target.value)}
          />
        </div>
        <div className="text-[15px] font-medium text-[var(--text-primary)] leading-[1.6] mb-3">{DAILY_PROMPT}</div>
        <textarea
          className="today-textarea w-full"
          rows={3}
          placeholder={DAILY_PLACEHOLDER}
          value={text}
          onChange={(e) => setText(e.target.value)}
        />
        <div className="flex items-center gap-2 mt-3 flex-wrap">
          <label className="btn-sm text-[12px] cursor-pointer">
            附一张照片
            <input
              type="file"
              accept="image/*"
              className="hidden"
              onChange={async (e) => {
                const file = e.target.files?.[0];
                e.target.value = '';
                if (!file) return;
                try {
                  setPhoto(await compressReflectionPhoto(file));
                  setPhotoError('');
                } catch {
                  setPhotoError('这张照片压缩后还是太大，换一张小一点的。');
                }
              }}
            />
          </label>
          {photo && (
            <button type="button" className="text-[11px] text-[var(--text-muted)] bg-transparent border-none cursor-pointer" onClick={() => setPhoto('')}>
              去掉照片
            </button>
          )}
          <button
            type="button"
            className="btn-save ml-auto"
            onClick={() => {
              if (!text.trim() && !photo) return;
              saveSmallDifference({ date, text: text.trim(), photo: photo || undefined, updatedAt: new Date().toISOString() });
              setSaved(true);
            }}
          >
            {saved ? '已记下' : '记下'}
          </button>
        </div>
        {photo && <img src={photo} alt="" className="mt-3 w-28 h-28 object-cover rounded-xl" />}
        {photoError && <div className="text-[11px] text-[var(--danger)] mt-2">{photoError}</div>}
      </div>

      <WeeklyReviewCard forceShow />

      <div className="card-base">
        <div className="flex items-center justify-between mb-3">
          <h2 className="section-title text-[var(--accent)]">这个月的小不同</h2>
          <input type="month" className="today-input text-[12px] w-auto" value={month} onChange={(e) => setMonth(e.target.value)} />
        </div>
        {monthEntries.length === 0 ? (
          <div className="text-[12px] text-[var(--text-muted)]">这个月还没有记下小不同。</div>
        ) : (
          <div className="grid grid-cols-2 gap-2">
            {monthEntries.map((entry) => (
              <button
                key={entry.date}
                type="button"
                onClick={() => loadDate(entry.date)}
                className="text-left p-3 rounded-xl bg-[var(--bg-subtle)] border-none cursor-pointer"
              >
                <div className="text-[10px] text-[var(--text-muted)] mb-1">{entry.date.slice(5)}</div>
                {entry.photo && <img src={entry.photo} alt="" className="w-full h-20 object-cover rounded-lg mb-2" />}
                <div className="text-[12px] text-[var(--text-primary)] leading-relaxed">{entry.text || '一张照片'}</div>
              </button>
            ))}
          </div>
        )}
      </div>

      <div className="card-base">
        <button
          type="button"
          className="text-[12px] text-[var(--text-secondary)] bg-transparent border-none cursor-pointer p-0"
          onClick={() => setShowHistory((v) => !v)}
        >
          {showHistory ? '收起以前的记录' : `以前的记录 ${history.length} 条`}
        </button>
        {showHistory && (
          <div className="mt-3 space-y-2 max-h-[360px] overflow-y-auto">
            {history.length === 0 && <div className="text-[12px] text-[var(--text-muted)]">没有更早的反思记录。</div>}
            {history.map((item) => (
              <div key={item.id} className="p-3 rounded-xl bg-[var(--bg-subtle)]">
                <div className="text-[10px] text-[var(--text-muted)] mb-1">{item.date} · {item.kind}</div>
                <div className="text-[12px] text-[var(--text-secondary)] whitespace-pre-wrap leading-relaxed">{item.text}</div>
              </div>
            ))}
          </div>
        )}
      </div>
    </>
  );
}
