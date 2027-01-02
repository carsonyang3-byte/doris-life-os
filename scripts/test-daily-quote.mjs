/**
 * 首页金句挑选测试。
 *   node --experimental-strip-types scripts/test-daily-quote.mjs
 */
import {
  buildQuotePools,
  pickDailyQuote,
  quoteId,
  rememberQuote,
} from '../src/lib/dailyQuote.ts';

let pass = 0;
let fail = 0;
function check(name, ok, detail = '') {
  if (ok) {
    pass++;
    console.log(`  ✓ ${name}`);
  } else {
    fail++;
    console.log(`  ✗ ${name}${detail ? ' —— ' + detail : ''}`);
  }
}

const builtIn = [
  { text: '慢慢来，比较快。这是一句足够长的内置金句。', book: '正念的奇迹', author: '一行禅师' },
  { text: '你不需要成为别人，你只需要成为完整的自己。', book: '被讨厌的勇气', author: '阿德勒' },
  { text: '今天是你余生中最年轻的一天，请好好过。', book: '你当像鸟飞往你的山', author: '塔拉' },
];

const snapshot = {
  shelf: {
    books: [
      {
        title: '庄子',
        author: '庄周',
        highlights: [
          { markText: '这是一条足够长的微信读书划线内容甲' },
          { markText: '这是一条足够长的微信读书划线内容乙' },
          { markText: '短' },
        ],
      },
    ],
  },
};

console.log('\n[来源混合]');
{
  const pools = buildQuotePools([], snapshot, builtIn);
  check('快照缺失时仍有内置金句', buildQuotePools([], null, builtIn).curated.length === 3);
  check('短划线不会进入金句', pools.highlights.length === 2);

  let curated = 0;
  let highlights = 0;
  let seed = 1;
  const random = () => {
    seed = (seed * 16807) % 2147483647;
    return (seed - 1) / 2147483646;
  };
  for (let i = 0; i < 200; i++) {
    const quote = pickDailyQuote(pools, [], random);
    if (!quote) continue;
    if (pools.highlights.some((item) => item.text === quote.text)) highlights++;
    else curated++;
  }
  check('两种来源都会出现', curated > 40 && highlights > 40, `内置 ${curated}，划线 ${highlights}`);
  check('划线不会占到八成以上', highlights < 160, `划线 ${highlights}/200`);
}

console.log('\n[避免重复]');
{
  const pools = buildQuotePools([], snapshot, builtIn);
  let recent = [];
  const shown = [];
  let seed = 7;
  const random = () => {
    seed = (seed * 48271) % 2147483647;
    return (seed - 1) / 2147483646;
  };
  for (let i = 0; i < 5; i++) {
    const quote = pickDailyQuote(pools, recent, random);
    shown.push(quoteId(quote));
    recent = rememberQuote(recent, quote);
  }
  check('连续 5 次没有重复', new Set(shown).size === shown.length, shown.join(' | '));
  check('最近记录最多保留 10 条', rememberQuote(Array.from({ length: 10 }, (_, i) => `old-${i}`), builtIn[0]).length === 10);
}

console.log('\n[没有快照]');
{
  const pools = buildQuotePools([], null, builtIn);
  const quote = pickDailyQuote(pools, [], () => 0.2);
  check('没有划线时仍能选出内置金句', !!quote && builtIn.some((item) => item.text === quote.text));
}

console.log(`\n===== 通过 ${pass} / 失败 ${fail} =====`);
process.exit(fail === 0 ? 0 : 1);
