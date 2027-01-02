/**
 * 排菜单的算法层 —— 纯函数，不碰 React。
 * 规则在代码里执行，不靠提示词。
 */
import type { Recipe, MealPlan, MealPlanDay } from '../types';
import {
  inferMainIngredient,
  isProteinDish,
  isRedMeat,
  isVegetableDish,
  proteinGroupOf,
  type ProteinGroup,
} from './dishProtein.ts';

export const WEEK_LABELS = ['周一', '周二', '周三', '周四', '周五', '周六', '周日'];

export type PlanResult = { ok: boolean; kept: number; added: number };

const PROTEIN_CAP_PER_WEEK = 2;
const RED_MEAT_CAP_PER_WEEK = 2;
const SEAFOOD_MIN_PER_WEEK = 2;

export function toDateStr(d: Date): string {
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, '0');
  const day = String(d.getDate()).padStart(2, '0');
  return `${y}-${m}-${day}`;
}

export function getWeekStart(base = new Date()): Date {
  const d = new Date(base);
  const dow = d.getDay();
  const diff = dow === 0 ? -6 : 1 - dow;
  d.setDate(d.getDate() + diff);
  d.setHours(0, 0, 0, 0);
  return d;
}

function daysSince(dateStr: string): number {
  const d = new Date(`${dateStr}T00:00:00`);
  if (Number.isNaN(d.getTime())) return 999;
  const today = new Date();
  today.setHours(0, 0, 0, 0);
  return Math.round((today.getTime() - d.getTime()) / 86400000);
}

function weightedShuffle<T>(items: T[], weightOf: (x: T) => number): T[] {
  return items
    .map((x) => ({ x, k: Math.random() ** (1 / Math.max(weightOf(x), 1e-4)) }))
    .sort((a, b) => b.k - a.k)
    .map((o) => o.x);
}

export const isVegDish = (r: Recipe): boolean => isVegetableDish(r);

/** 她自己加的菜：链接收藏或手打。历史菜谱池不算。 */
export function isUserRecipe(recipe: Pick<Recipe, 'source' | 'manual' | 'url' | 'platform'>): boolean {
  if (recipe.source === 'video' || recipe.source === 'manual' || recipe.manual) return true;
  if ((recipe.url || '').trim()) return true;
  return !!recipe.platform && recipe.platform !== 'legacy';
}

/** 自己加的菜比历史菜谱更容易被排到。硬规则和近两周降权仍然先算。 */
export const USER_RECIPE_WEIGHT = 3;

export function buildEmptyWeek(weekStart: Date): MealPlan {
  const days: MealPlanDay[] = WEEK_LABELS.map((label, i) => {
    const d = new Date(weekStart);
    d.setDate(d.getDate() + i);
    return { date: toDateStr(d), label, recipeIds: [] };
  });
  return { weekStart: toDateStr(weekStart), days };
}

function weeksBetween(earlier: string, later: string): number {
  const a = new Date(`${earlier}T00:00:00`).getTime();
  const b = new Date(`${later}T00:00:00`).getTime();
  if (Number.isNaN(a) || Number.isNaN(b)) return 99;
  return Math.round((b - a) / 86400000);
}

/** 前 1～2 周菜单里出现过的菜。1 表示上周，2 表示上上周。 */
export function recentDishWeeks(historyPlans: MealPlan[] | undefined, weekStart: string): Map<number, number> {
  const recent = new Map<number, number>();
  for (const plan of historyPlans || []) {
    const gap = weeksBetween(plan.weekStart, weekStart);
    if (gap <= 0 || gap > 14) continue;
    const age = gap <= 7 ? 1 : 2;
    for (const day of plan.days || []) {
      for (const id of day.recipeIds || []) {
        const prev = recent.get(id);
        if (!prev || age < prev) recent.set(id, age);
      }
    }
  }
  return recent;
}

export interface WeekCheck {
  ok: boolean;
  problems: string[];
}

export function validateWeekPlan(pool: Recipe[], days: MealPlanDay[], opts?: { requireSeafoodMin?: boolean }): WeekCheck {
  const byId = new Map(pool.map((r) => [r.id, r]));
  const problems: string[] = [];
  const seen = new Set<number>();
  const groupCount = new Map<ProteinGroup, number>();
  let redMeat = 0;
  let seafood = 0;

  for (const day of days) {
    const groups = new Set<ProteinGroup>();
    const dishes = day.recipeIds.map((id) => byId.get(id)).filter((r): r is Recipe => !!r);
    for (const dish of dishes) {
      if (seen.has(dish.id)) problems.push(`一周内重复：${dish.title}`);
      seen.add(dish.id);
      const group = proteinGroupOf(dish);
      if (group !== 'plant' && group !== 'other') {
        if (groups.has(group)) problems.push(`${day.label}同一顿重复主料`);
        groups.add(group);
        groupCount.set(group, (groupCount.get(group) || 0) + 1);
      }
      if (isRedMeat(dish)) redMeat += 1;
      if (group === 'seafood') seafood += 1;
    }
    if (dishes.length >= 2) {
      if (!dishes.some(isProteinDish)) problems.push(`${day.label}缺少蛋白`);
      if (!dishes.some(isVegetableDish)) problems.push(`${day.label}缺少蔬菜`);
    }
  }

  for (const [group, count] of groupCount) {
    if (count > PROTEIN_CAP_PER_WEEK) problems.push(`${group}一周超过${PROTEIN_CAP_PER_WEEK}次`);
  }
  if (redMeat > RED_MEAT_CAP_PER_WEEK) problems.push('红肉一周超过2次');
  if (opts?.requireSeafoodMin && seafood < SEAFOOD_MIN_PER_WEEK) problems.push('鱼虾一周少于2次');
  return { ok: problems.length === 0, problems };
}

/**
 * 排菜核心。
 * 硬规则：同一顿不重复主料；一周不重复同一道菜；红肉最多 2 次；每种主料最多 2 次；
 * 两道菜的晚饭要有蛋白也有蔬菜。前 1～2 周吃过的菜大幅降权。
 * 手加的菜保留。池子实在不够时，才允许放宽周上限，但仍尽量不在同一顿重复主料。
 */
export function computeWeekPlan(args: {
  pool: Recipe[];
  planDays: MealPlanDay[];
  perDay: number;
  onlyDate?: string;
  weekStart: Date;
  historyPlans?: MealPlan[];
}): { days: MealPlanDay[]; kept: number; added: number } {
  const { pool, planDays, perDay, onlyDate, weekStart, historyPlans } = args;
  const n = Math.max(1, Math.min(4, Math.floor(perDay) || 2));
  const byId = new Map(pool.map((r) => [r.id, r]));
  const weekKey = toDateStr(weekStart);
  const recent = recentDishWeeks(historyPlans, weekKey);

  const dates = WEEK_LABELS.map((_, i) => {
    const d = new Date(weekStart);
    d.setDate(d.getDate() + i);
    return toDateStr(d);
  });

  const usedInWeek = new Set<number>();
  const groupCount = new Map<ProteinGroup, number>();
  let redMeatCount = 0;
  let seafoodCount = 0;

  const keptOf = (date: string): number[] => {
    const d = planDays.find((x) => x.date === date);
    return (d?.manualIds || []).filter((id) => byId.has(id));
  };

  const remember = (id: number) => {
    const recipe = byId.get(id);
    if (!recipe || usedInWeek.has(id)) return;
    usedInWeek.add(id);
    const group = proteinGroupOf(recipe);
    if (group !== 'plant' && group !== 'other') {
      groupCount.set(group, (groupCount.get(group) || 0) + 1);
    }
    if (isRedMeat(recipe)) redMeatCount += 1;
    if (group === 'seafood') seafoodCount += 1;
  };

  if (onlyDate) {
    planDays.filter((d) => d.date !== onlyDate).forEach((d) => {
      d.recipeIds.forEach((id) => remember(id));
    });
  }

  const keptByDate = new Map<string, number[]>();
  let keptTotal = 0;
  let addedTotal = 0;
  dates.forEach((date) => {
    if (onlyDate && date !== onlyDate) return;
    const kept = keptOf(date);
    keptByDate.set(date, kept);
    keptTotal += kept.length;
    kept.forEach((id) => remember(id));
  });

  const currentIds = new Set(
    onlyDate ? planDays.find((d) => d.date === onlyDate)?.recipeIds || [] : []
  );

  const seafoodAvailable = pool.filter((r) => proteinGroupOf(r) === 'seafood').length;
  const wantSeafoodMin = !onlyDate && seafoodAvailable >= SEAFOOD_MIN_PER_WEEK;

  const pickOneDay = (kept: number[], daysLeft: number): number[] => {
    const picks: number[] = [...kept];
    const dayGroups = new Set<ProteinGroup>();
    kept.forEach((id) => {
      const recipe = byId.get(id);
      if (!recipe) return;
      const group = proteinGroupOf(recipe);
      if (group !== 'plant' && group !== 'other') dayGroups.add(group);
    });

    const weightOf = (r: Recipe): number => {
      let w = 1;
      if (isUserRecipe(r)) w *= USER_RECIPE_WEIGHT;
      if (r.status === 'want') w *= 2.2;
      if ((r.tags || []).some((tag) => /快手|容易做|孩子爱吃/.test(tag))) w *= 1.4;
      if ((r.cuisine || '').includes('粤')) w *= 1.3;
      const group = proteinGroupOf(r);
      if (group === 'seafood') w *= seafoodCount < SEAFOOD_MIN_PER_WEEK ? 2.4 : 1.2;
      if (isRedMeat(r)) w *= 0.65;
      if (r.lastCooked) {
        const d = daysSince(r.lastCooked);
        if (d < 3) w *= 0.08;
        else if (d < 7) w *= 0.35;
      }
      const age = recent.get(r.id);
      if (age === 1) w *= 0.04;
      else if (age === 2) w *= 0.12;
      if (currentIds.has(r.id)) w *= 0.05;
      return w;
    };

    const allowed = (r: Recipe, strict: boolean, needVeg: boolean, needProtein: boolean, preferSeafood: boolean): boolean => {
      if (picks.includes(r.id)) return false;
      if (strict && usedInWeek.has(r.id)) return false;
      const group = proteinGroupOf(r);
      if (group !== 'plant' && group !== 'other' && dayGroups.has(group)) return false;
      if (needVeg && !isVegetableDish(r)) return false;
      if (needProtein && !isProteinDish(r)) return false;
      if (preferSeafood && group !== 'seafood') return false;
      if (!strict) return true;
      if (group !== 'plant' && group !== 'other' && (groupCount.get(group) || 0) >= PROTEIN_CAP_PER_WEEK) return false;
      if (isRedMeat(r) && redMeatCount >= RED_MEAT_CAP_PER_WEEK) return false;
      return true;
    };

    const take = (needVeg: boolean, needProtein: boolean): boolean => {
      const slotsLeftAfter = n - picks.length - 1;
      const seafoodStillNeeded = wantSeafoodMin && seafoodCount < SEAFOOD_MIN_PER_WEEK;
      const preferSeafood = seafoodStillNeeded && daysLeft + slotsLeftAfter <= (SEAFOOD_MIN_PER_WEEK - seafoodCount) + 1 && needProtein;

      const tiers: Array<{ strict: boolean; seafood: boolean; veg: boolean; protein: boolean }> = [
        { strict: true, seafood: preferSeafood, veg: needVeg, protein: needProtein },
        { strict: true, seafood: false, veg: needVeg, protein: needProtein },
        { strict: true, seafood: false, veg: false, protein: needProtein },
        { strict: false, seafood: false, veg: needVeg, protein: false },
        { strict: false, seafood: false, veg: false, protein: false },
      ];

      for (const tier of tiers) {
        const finalists = pool.filter((r) => allowed(r, tier.strict, tier.veg, tier.protein, tier.seafood));
        if (finalists.length === 0) continue;
        const chosen = weightedShuffle(finalists, weightOf)[0];
        picks.push(chosen.id);
        remember(chosen.id);
        const group = proteinGroupOf(chosen);
        if (group !== 'plant' && group !== 'other') dayGroups.add(group);
        return true;
      }
      return false;
    };

    if (picks.length === 0) {
      if (!take(false, true)) take(false, false);
    }
    while (picks.length < n) {
      const dishes = picks.map((id) => byId.get(id)).filter((r): r is Recipe => !!r);
      const hasProtein = dishes.some(isProteinDish);
      const hasVeg = dishes.some(isVegetableDish);
      const lastSlot = picks.length === n - 1;
      if (lastSlot && hasProtein && !hasVeg) {
        if (!take(true, false)) take(false, false);
      } else if (lastSlot && !hasProtein) {
        if (!take(false, true)) take(false, false);
      } else if (!take(false, false)) {
        break;
      }
    }
    return picks;
  };

  const days: MealPlanDay[] = dates.map((date, i) => {
    const label = WEEK_LABELS[i];
    const old = planDays.find((d) => d.date === date);
    if (onlyDate && date !== onlyDate) {
      return old ? { ...old, label, date } : { date, label, recipeIds: [], manualIds: [] };
    }
    const kept = keptByDate.get(date) || [];
    const daysLeft = dates.length - i - 1;
    const recipeIds = pickOneDay(kept, daysLeft);
    addedTotal += recipeIds.length - kept.length;
    return { date, label, recipeIds, manualIds: kept, customText: old?.customText };
  });

  return { days, kept: keptTotal, added: addedTotal };
}

/** 给排菜用的主料，缺标签时按菜名和食材推断。不改菜谱库里已保存的数据。 */
export function withInferredProtein(recipe: Recipe): Recipe {
  return { ...recipe, mainIngredient: inferMainIngredient(recipe) };
}
