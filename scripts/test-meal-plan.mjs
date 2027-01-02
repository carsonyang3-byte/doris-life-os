/**
 * 排菜规则和食材解析测试。
 *   node --experimental-strip-types scripts/test-meal-plan.mjs
 */
import { LEGACY_RECIPES } from '../src/data/legacyRecipes.ts';
import { computeWeekPlan, getWeekStart, toDateStr, validateWeekPlan, buildEmptyWeek, isUserRecipe } from '../src/lib/mealPlan.ts';
import { inferMainIngredient, proteinGroupOf } from '../src/lib/dishProtein.ts';
import { splitIngredients } from '../src/lib/ingredientText.ts';
import { parseRecipeDocument } from '../src/lib/recipeParse.ts';

const BASE = 1700000000000;
const RECIPES = LEGACY_RECIPES.map((s, i) => ({
  id: BASE + i,
  title: s.title,
  url: '',
  platform: 'legacy',
  ingredients: s.ingredients,
  cuisine: s.cuisine,
  status: 'want',
  createdAt: BASE + i,
  mainIngredient: s.mainIngredient,
  proteinTier: s.proteinTier,
  isSoup: s.isSoup,
  tags: [],
  source: 'legacy',
}));

const WEEK_START = getWeekStart(new Date('2026-12-28T00:00:00'));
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

console.log('\n[食材拆分]');
check('逗号、顿号、空格、换行都能拆开', splitIngredients('番茄, 鸡蛋，葱花、盐\n油').join('|') === '番茄|鸡蛋|葱花|盐|油');
check('输入过程中的原文不会被这个函数改写', splitIngredients('番茄 ').length === 1);

console.log('\n[主料推断]');
check('没标签的豆芽牛肉认成牛肉', inferMainIngredient({ title: '豆芽牛肉', ingredients: [] }) === 'beef');
check('牛油果不会认成牛肉', inferMainIngredient({ title: '牛油果酱', ingredients: ['牛油果'] }) !== 'beef');
check('鱼和虾都算海鲜', proteinGroupOf({ title: '清蒸鱼', ingredients: ['鱼'], mainIngredient: 'fish' }) === 'seafood');

console.log('\n[整周规则]');
{
  let bad = '';
  let seafoodShort = 0;
  for (let t = 0; t < 40; t++) {
    const empty = buildEmptyWeek(WEEK_START);
    const { days } = computeWeekPlan({
      pool: RECIPES,
      planDays: empty.days,
      perDay: 2,
      weekStart: WEEK_START,
    });
    const result = validateWeekPlan(RECIPES, days, { requireSeafoodMin: true });
    if (!result.ok && !bad) bad = result.problems[0];
    const seafood = days.flatMap((d) => d.recipeIds).filter((id) => {
      const recipe = RECIPES.find((r) => r.id === id);
      return recipe && proteinGroupOf(recipe) === 'seafood';
    }).length;
    if (seafood < 2) seafoodShort++;
    const filled = days.every((d) => d.recipeIds.length === 2);
    if (!filled && !bad) bad = '有的天没有排满两道';
  }
  check('40 次整周重排都满足主料、重复、蛋白和蔬菜规则', !bad, bad);
  check('鱼虾一周至少 2 次', seafoodShort === 0, `${seafoodShort} 次不够`);
}

console.log('\n[近两周降权]');
{
  const empty = buildEmptyWeek(WEEK_START);
  const first = computeWeekPlan({ pool: RECIPES, planDays: empty.days, perDay: 2, weekStart: WEEK_START });
  const lastWeekIds = new Set(first.days.flatMap((d) => d.recipeIds));
  let overlap = 0;
  const rounds = 20;
  for (let t = 0; t < rounds; t++) {
    const nextStart = new Date(WEEK_START);
    nextStart.setDate(nextStart.getDate() + 7);
    const next = computeWeekPlan({
      pool: RECIPES,
      planDays: buildEmptyWeek(nextStart).days,
      perDay: 2,
      weekStart: nextStart,
      historyPlans: [{ weekStart: toDateStr(WEEK_START), days: first.days }],
    });
    overlap += next.days.flatMap((d) => d.recipeIds).filter((id) => lastWeekIds.has(id)).length;
  }
  const avg = overlap / rounds;
  check('下一周平均重复上周的菜少于 3 道', avg < 3, `平均 ${avg.toFixed(1)} 道`);
}

console.log('\n[自己加的菜]');
{
  check('链接收藏算自己的菜', isUserRecipe({ source: 'video', url: 'https://example.com/a', platform: 'youtube' }));
  check('手打的菜算自己的菜', isUserRecipe({ source: 'manual', manual: true, url: '', platform: 'legacy' }));
  check('历史菜谱不算自己的菜', !isUserRecipe({ source: 'legacy', url: '', platform: 'legacy' }));

  const ownSpecs = [
    ['自己的清蒸鱼', 'fish', 'main', 'video'],
    ['自己的白切鸡', 'chicken', 'main', 'manual'],
    ['自己的虾仁', 'shellfish', 'main', 'video'],
    ['自己的豆腐', 'tofu', 'semi', 'manual'],
    ['自己的菜心', 'leafy', 'veg', 'video'],
    ['自己的番茄蛋', 'egg', 'semi', 'manual'],
    ['自己的鲈鱼', 'fish', 'main', 'video'],
    ['自己的蒸水蛋', 'egg', 'semi', 'manual'],
    ['自己的西兰花', 'leafy', 'veg', 'video'],
    ['自己的菌菇', 'mushroom', 'veg', 'manual'],
    ['自己的鸡翅', 'chicken', 'main', 'video'],
    ['自己的豆干', 'tofu', 'semi', 'manual'],
    ['自己的蒸鱼', 'fish', 'main', 'video'],
    ['自己的炒虾', 'shellfish', 'main', 'manual'],
    ['自己的鸡腿', 'chicken', 'main', 'video'],
    ['自己的菠菜', 'leafy', 'veg', 'manual'],
    ['自己的生菜', 'leafy', 'veg', 'video'],
    ['自己的豆腐煲', 'tofu', 'semi', 'manual'],
    ['自己的蒸蛋', 'egg', 'semi', 'video'],
    ['自己的芥兰', 'leafy', 'veg', 'manual'],
    ['自己的杏鲍菇', 'mushroom', 'veg', 'video'],
    ['自己的豆腐汤', 'tofu', 'semi', 'manual'],
    ['自己的蒸鸡', 'chicken', 'main', 'video'],
    ['自己的炒蛋', 'egg', 'semi', 'manual'],
  ];
  const own = ownSpecs.map(([title, mainIngredient, proteinTier, source], i) => ({
    id: 9001 + i,
    title,
    url: source === 'video' ? `https://example.com/${i}` : '',
    platform: source === 'video' ? 'youtube' : 'legacy',
    ingredients: [title],
    status: 'want',
    createdAt: i + 1,
    mainIngredient,
    proteinTier,
    tags: [],
    source,
    manual: source === 'manual',
  }));
  const pool = [...RECIPES, ...own];
  const ownIds = new Set(own.map((r) => r.id));
  const rounds = 30;
  let ownTotal = 0;
  let bad = '';
  for (let t = 0; t < rounds; t++) {
    const { days } = computeWeekPlan({
      pool,
      planDays: buildEmptyWeek(WEEK_START).days,
      perDay: 2,
      weekStart: WEEK_START,
    });
    const result = validateWeekPlan(pool, days, { requireSeafoodMin: true });
    if (!result.ok && !bad) bad = result.problems[0];
    ownTotal += days.flatMap((d) => d.recipeIds).filter((id) => ownIds.has(id)).length;
  }
  const avg = ownTotal / rounds;
  check('加入自己的菜后，硬规则仍然成立', !bad, bad);
  check('典型一周能排进好几道自己的菜', avg >= 3, `平均 ${avg.toFixed(1)} 道`);

  const first = computeWeekPlan({ pool, planDays: buildEmptyWeek(WEEK_START).days, perDay: 2, weekStart: WEEK_START });
  const date = first.days[1].date;
  let rerollOwn = 0;
  for (let t = 0; t < rounds; t++) {
    const rerolled = computeWeekPlan({
      pool,
      planDays: first.days,
      perDay: 2,
      onlyDate: date,
      weekStart: WEEK_START,
    });
    rerollOwn += rerolled.days[1].recipeIds.filter((id) => ownIds.has(id)).length;
  }
  check('单天换菜也会排到自己的菜', rerollOwn / rounds >= 0.3, `平均 ${(rerollOwn / rounds).toFixed(2)} 道`);
}

console.log('\n[单天换菜]');
{
  const empty = buildEmptyWeek(WEEK_START);
  const first = computeWeekPlan({ pool: RECIPES, planDays: empty.days, perDay: 2, weekStart: WEEK_START });
  const date = first.days[2].date;
  const rerolled = computeWeekPlan({
    pool: RECIPES,
    planDays: first.days,
    perDay: 2,
    onlyDate: date,
    weekStart: WEEK_START,
  });
  const othersSame = rerolled.days.every((d, i) => i === 2 || d.recipeIds.join(',') === first.days[i].recipeIds.join(','));
  const day = rerolled.days[2];
  const dishes = day.recipeIds.map((id) => RECIPES.find((r) => r.id === id));
  const groups = dishes.map((r) => proteinGroupOf(r)).filter((g) => g !== 'plant' && g !== 'other');
  check('换一天时其他天不动', othersSame);
  check('换完这一天仍是一荤一素，且主料不重复', dishes.some((r) => r.proteinTier !== 'veg') && new Set(groups).size === groups.length);
}

console.log('\n[页面解析]');
{
  const html = `<html><head><script type="application/ld+json">${JSON.stringify({
    '@type': 'Recipe',
    name: '番茄炒蛋',
    recipeIngredient: ['番茄 2个', '鸡蛋 3个', '盐 适量'],
  })}</script></head></html>`;
  const parsed = parseRecipeDocument(html);
  check('JSON-LD 能读出菜名和食材', parsed.title === '番茄炒蛋' && parsed.ingredients.includes('番茄') && parsed.ingredients.includes('鸡蛋'));

  const page = `最简单的美味——番茄炒蛋\n食材明细\n主料\n- 番茄 1个\n辅料\n- 鸡蛋 2个\n- 葱花 少许\n做法步骤\n1 番茄切块`;
  const fromPage = parseRecipeDocument(page);
  check('美食天下这类正文能读出食材', fromPage.ingredients.includes('番茄') && fromPage.ingredients.includes('鸡蛋'));
}

console.log(`\n===== 通过 ${pass} / 失败 ${fail} =====`);
process.exit(fail === 0 ? 0 : 1);
