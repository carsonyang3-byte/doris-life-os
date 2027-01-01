import type { JournalEntry, LibraryItem, TravelPlan } from '../types';

const TRIPS: Omit<TravelPlan, 'id' | 'createdAt'>[] = [
  {
    title: '过年侨乡',
    destination: '广东侨乡',
    status: 'completed',
    startDate: '2026-02-17',
    companions: '家人',
    notes: '过年走了广东几个侨乡，也去了朋友在乡下的家。',
  },
  {
    title: '白天鹅宾馆',
    destination: '广州·白天鹅宾馆',
    status: 'completed',
    startDate: '2026-02-17',
    notes: '作为广东人，白天鹅宾馆仰慕了半辈子。今年终于住了进去，顺便饮埋出名的早茶。好吃是真的好吃，埋单那一刻也是真的难忘。',
  },
  {
    title: '西双版纳暑假',
    destination: '云南·西双版纳',
    status: 'completed',
    startDate: '2026-07-01',
    companions: '宸宸',
    notes: '暑假带宸宸去了西双版纳。具体日期未记。',
  },
  {
    title: '融创滑雪',
    destination: '融创雪场',
    status: 'completed',
    startDate: '2026-01-01',
    notes: '去融创滑雪。具体日期未记。',
  },
  {
    title: '广州 Color Run',
    destination: '广州',
    status: 'completed',
    startDate: '2026-11-01',
    companions: '一家三口',
    notes: '十八年后，再跑一次广州 Color Run，这次是一家三口一起跑。具体日期未记。',
  },
];

const WATCHED: Omit<LibraryItem, 'id'>[] = [
  {
    type: 'movie',
    title: 'Hacks（绝望写手）',
    creator: 'Lucia Aniello / Paul W. Downs / Jen Statsky',
    date: '2026-12-31',
    rating: 5,
    status: 'completed',
    note: '2026 年度好剧。IMDb 8.3。一个快要过气的喜剧天后，一个二十出头、嘴比脑子快的年轻编剧。互相嫌弃，互相拆台，最后才发现最懂自己的偏偏是对方。',
  },
  {
    type: 'movie',
    title: '完美的日子',
    creator: '维姆·文德斯',
    date: '2026-12-31',
    rating: 5,
    status: 'completed',
    note: '2026 年度电影，汤质推荐。豆瓣 8.5，IMDb 7.9。',
  },
  {
    type: 'movie',
    title: '怪奇物语',
    creator: 'Matt Duffer / Ross Duffer',
    date: '2026-12-31',
    rating: 5,
    status: 'completed',
    note: '年度全家追剧。一家三口一集接一集，看到停不下来，一起疯狂爱上。IMDb 8.6。',
  },
  {
    type: 'movie',
    title: 'Fleabag（伦敦生活）',
    creator: 'Phoebe Waller-Bridge',
    date: '2026-12-31',
    rating: 0,
    status: 'completed',
    note: 'IMDb 8.7。',
  },
  {
    type: 'movie',
    title: '好东西',
    creator: '邵艺辉',
    date: '2026-12-31',
    rating: 0,
    status: 'completed',
    note: '豆瓣 8.9，IMDb 7.6。',
  },
  {
    type: 'movie',
    title: '爱情神话',
    creator: '邵艺辉',
    date: '2026-12-31',
    rating: 0,
    status: 'completed',
    note: '豆瓣 8.1，IMDb 7.4。',
  },
  {
    type: 'movie',
    title: '坠落的审判',
    creator: 'Justine Triet',
    date: '2026-12-31',
    rating: 0,
    status: 'completed',
    note: 'Anatomy of a Fall。IMDb 7.6。',
  },
  {
    type: 'movie',
    title: '触不可及',
    creator: 'Olivier Nakache / Éric Toledano',
    date: '2026-12-31',
    rating: 0,
    status: 'completed',
    note: 'The Intouchables。IMDb 8.5。',
  },
  {
    type: 'movie',
    title: '心灵奇旅',
    creator: 'Pete Docter',
    date: '2026-12-31',
    rating: 0,
    status: 'completed',
    note: 'Soul。IMDb 8.0。',
  },
  {
    type: 'movie',
    title: '流人',
    creator: 'Will Smith',
    date: '2026-12-31',
    rating: 0,
    status: 'abandoned',
    note: 'Slow Horses。看了 1–2 集，没有看进去。IMDb 8.4。',
  },
];

const JOURNAL_TITLE = '2026 年度回顾';

function sameTitle(a?: string, b?: string) {
  return (a || '').trim() === (b || '').trim();
}

export function mergeYear2026Trips(plans: TravelPlan[]): TravelPlan[] {
  const next = [...plans];
  let nid = Date.now();
  for (const trip of TRIPS) {
    if (next.some((p) => sameTitle(p.title, trip.title))) continue;
    nid += 1;
    next.push({ ...trip, id: nid, createdAt: nid });
  }
  return next;
}

export function mergeYear2026Library(items: LibraryItem[]): LibraryItem[] {
  const next = [...items];
  let nid = Date.now();
  for (const item of WATCHED) {
    if (next.some((existing) => existing.type === 'movie' && sameTitle(existing.title, item.title))) continue;
    nid += 1;
    next.unshift({ ...item, id: nid });
  }
  return next;
}

export function mergeYear2026Journal(entries: JournalEntry[]): JournalEntry[] {
  if (entries.some((e) => sameTitle(e.title, JOURNAL_TITLE))) return entries;
  const entry: JournalEntry = {
    id: Date.now(),
    owner: 'me',
    date: '2026-12-31',
    title: JOURNAL_TITLE,
    mood: '🥰',
    tags: ['2026', '年度回顾'],
    createdAt: Date.now(),
    content: [
      '阅读：这一年继续把微信读书里的书和划线记下来。',
      '影视：年度好剧是《Hacks》，年度电影是汤质推荐的《完美的日子》，全家一起追《怪奇物语》。也看了《伦敦生活》《好东西》《爱情神话》《坠落的审判》《触不可及》《心灵奇旅》；《流人》看了一两集，没有看进去。',
      '旅行：过年走了广东几个侨乡，去了朋友乡下的家；住进仰慕了半辈子的白天鹅宾馆，吃了出名的早茶。暑假带宸宸去了西双版纳，也去融创滑了雪。十八年后又跑了一次广州 Color Run，这次是一家三口一起跑。',
      '2027 想记住的词：刹那永恒、为道日损、缘起性空、不止于此。',
    ].join('\n\n'),
  };
  return [entry, ...entries];
}
