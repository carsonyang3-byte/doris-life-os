import { useMemo, useState } from 'react';
import { useGoalPace } from '../hooks/useGoalPace';
import { classifyBook, finishedInYear, type PaceState } from '../lib/goalPace';

const STATE_STYLE: Record<PaceState, { color: string; bg: string }> = {
  超前: { color: '#3E8E58', bg: 'rgba(91,173,111,0.12)' },
  正常: { color: '#8A7040', bg: 'rgba(201,169,110,0.16)' },
  落后: { color: '#B5524E', bg: 'rgba(217,83,79,0.10)' },
};

export default function Goals2027Panel() {
  const pace = useGoalPace(2027);
  const [openId, setOpenId] = useState<string | null>(null);
  const [note, setNote] = useState('');
  const [waist, setWaist] = useState('');
  const [bodyFat, setBodyFat] = useState('');

  const unsureBooks = useMemo(() => {
    const books = pace.snapshot?.shelf.books ?? [];
    return books.filter((b) => finishedInYear(b, 2027) && classifyBook(b, pace.bookTags[b.bookId]) === 'unsure');
  }, [pace.snapshot, pace.bookTags]);

  const countedBooks = useMemo(() => {
    const books = pace.snapshot?.shelf.books ?? [];
    return books.filter((b) => finishedInYear(b, 2027) && classifyBook(b, pace.bookTags[b.bookId]) === 'yes');
  }, [pace.snapshot, pace.bookTags]);

  return (
    <div className="flex flex-col gap-2.5">
      {pace.paces.map((goal) => {
        const open = openId === goal.id;
        const style = STATE_STYLE[goal.state];
        return (
          <div key={goal.id} className="p-3.5 rounded-xl bg-[var(--bg-subtle)]">
            <button type="button" className="w-full text-left bg-transparent border-none p-0 cursor-pointer" onClick={() => setOpenId(open ? null : goal.id)}>
              <div className="flex items-start gap-3">
                <div className="w-1 h-9 rounded-sm shrink-0 mt-0.5" style={{ background: goal.color }} />
                <div className="flex-1 min-w-0">
                  <div className="flex items-center gap-2 flex-wrap">
                    <span className="text-[14px] font-medium text-[var(--text-primary)]">{goal.title}</span>
                    <span className="text-[10px] px-1.5 py-0.5 rounded-md font-medium" style={{ color: style.color, background: style.bg }}>{goal.state}</span>
                  </div>
                  <div className="text-[12px] text-[var(--text-muted)] mt-0.5">{goal.desc}</div>
                </div>
              </div>
            </button>
            {open && (
              <div className="mt-2 ml-4 p-2.5 rounded-lg bg-[var(--bg-card)] border border-[var(--border)] space-y-2">
                {goal.parts.map((part) => (
                  <div key={part.label} className="text-[11px] text-[var(--text-secondary)] leading-relaxed">
                    <span className="font-medium text-[var(--text-primary)]">{part.label}</span>
                    {' · '}{part.actual}
                    {' · 预期 '}{part.expected}
                    {' · '}{part.state}
                  </div>
                ))}

                {goal.id === 'philosophy' && (
                  <div className="space-y-2 pt-1">
                    {countedBooks.length > 0 && (
                      <div className="text-[11px] text-[var(--text-muted)]">已计入：{countedBooks.map((b) => b.title).join('、')}</div>
                    )}
                    {unsureBooks.map((book) => (
                      <div key={book.bookId} className="flex items-center gap-2 flex-wrap">
                        <span className="text-[11px] text-[var(--text-secondary)]">{book.title}</span>
                        <button type="button" className="btn-sm text-[11px]" onClick={() => pace.setBookTag(book.bookId, 'count')}>计入</button>
                        <button type="button" className="btn-sm text-[11px]" onClick={() => pace.setBookTag(book.bookId, 'skip')}>不计入</button>
                      </div>
                    ))}
                    <div className="flex gap-2">
                      <input className="today-input flex-1 text-[12px]" placeholder="写一句本月阅读或觉察" value={note} onChange={(e) => setNote(e.target.value)} />
                      <button type="button" className="btn-save text-[12px]" onClick={() => { if (note.trim()) { pace.addTaggedNote('reading', note.trim()); setNote(''); } }}>记下</button>
                    </div>
                  </div>
                )}

                {goal.id === 'health' && (
                  <div className="space-y-2 pt-1">
                    <button type="button" className="btn-sm text-[12px]" onClick={pace.addStrengthToday}>今天练了力量，记一次</button>
                    <div className="text-[11px] text-[var(--text-muted)]">
                      Garmin 本周力量 {pace.strength.weeks[Object.keys(pace.strength.weeks).sort().slice(-1)[0]] ?? 0} 次。没有记录时可以手动补一次。
                    </div>
                    <div className="flex gap-2 flex-wrap">
                      <input className="today-input w-24 text-[12px]" placeholder="腰围 cm" value={waist} onChange={(e) => setWaist(e.target.value)} />
                      <input className="today-input w-24 text-[12px]" placeholder="体脂 %" value={bodyFat} onChange={(e) => setBodyFat(e.target.value)} />
                      <button
                        type="button"
                        className="btn-save text-[12px]"
                        onClick={() => {
                          const today = new Date();
                          const date = `${today.getFullYear()}-${String(today.getMonth() + 1).padStart(2, '0')}-${String(today.getDate()).padStart(2, '0')}`;
                          pace.addBodyMetric({ date, waist: waist ? Number(waist) : undefined, bodyFat: bodyFat ? Number(bodyFat) : undefined });
                          setWaist('');
                          setBodyFat('');
                        }}
                      >
                        记下本季
                      </button>
                    </div>
                    {pace.bodyMetrics.length > 0 && (
                      <div className="text-[11px] text-[var(--text-secondary)]">
                        趋势：{pace.bodyMetrics.map((m) => `${m.date} 腰围 ${m.waist ?? '—'} / 体脂 ${m.bodyFat ?? '—'}`).join('；')}
                      </div>
                    )}
                  </div>
                )}

                {goal.id === 'present' && (
                  <div className="flex gap-2 pt-1">
                    <input className="today-input flex-1 text-[12px]" placeholder="记一件平常但值得记住的事" value={note} onChange={(e) => setNote(e.target.value)} />
                    <button type="button" className="btn-save text-[12px]" onClick={() => { if (note.trim()) { pace.addTaggedNote('ordinary', note.trim()); setNote(''); } }}>记下</button>
                  </div>
                )}
              </div>
            )}
          </div>
        );
      })}
    </div>
  );
}
