import type { MainIngredient, ProteinTier, Recipe } from '../types';

export type ProteinGroup =
  | 'beef'
  | 'pork'
  | 'lamb'
  | 'chicken'
  | 'duck_goose'
  | 'seafood'
  | 'egg'
  | 'tofu'
  | 'plant'
  | 'other';

const RULES: { group: ProteinGroup; main: MainIngredient; pattern: RegExp }[] = [
  { group: 'beef', main: 'beef', pattern: /牛肉|牛腩|肥牛|牛柳|牛排|牛腱|牛里脊|牛霖/ },
  { group: 'pork', main: 'pork', pattern: /猪肉|排骨|五花|腊肠|叉烧|猪骨|肉末|肉丝|瘦肉|烧肉/ },
  { group: 'lamb', main: 'lamb', pattern: /羊肉|羊排|羊腩/ },
  { group: 'chicken', main: 'chicken', pattern: /鸡肉|鸡胸|鸡腿|鸡翅|鸡爪|白切鸡|白斩鸡|鸡/ },
  { group: 'duck_goose', main: 'duck_goose', pattern: /鸭|鹅/ },
  { group: 'seafood', main: 'fish', pattern: /鱼|三文鱼|鳕|鲈|带鱼|鲳|黄花鱼|吞拿/ },
  { group: 'seafood', main: 'shellfish', pattern: /虾|蟹|贝|鱿|带子|蛤|蚝/ },
  { group: 'egg', main: 'egg', pattern: /鸡蛋|鸭蛋|鹌鹑蛋|蛋/ },
  { group: 'tofu', main: 'tofu', pattern: /豆腐|豆干|腐竹|豆皮|豆泡|千张/ },
];

function textOf(recipe: Pick<Recipe, 'title' | 'ingredients' | 'note'>): string {
  return `${recipe.title || ''} ${(recipe.ingredients || []).join(' ')} ${recipe.note || ''}`;
}

/** 牛油果、牛肝菌、牛油不是牛肉。 */
function safeText(text: string): string {
  return text.replace(/牛油果|牛肝菌|牛油/g, ' ');
}

export function inferMainIngredient(recipe: Pick<Recipe, 'title' | 'ingredients' | 'note' | 'mainIngredient'>): MainIngredient {
  const tagged = recipe.mainIngredient;
  if (tagged && tagged !== 'other') return tagged;
  const text = safeText(textOf(recipe));
  for (const rule of RULES) {
    if (rule.pattern.test(text)) return rule.main;
  }
  if (/菜心|菠菜|生菜|白菜|西兰花|芥兰|油麦|通菜|娃娃菜|芦笋|番茄|西红柿|土豆|萝卜|茄子|黄瓜|青瓜/.test(text)) {
    return 'leafy';
  }
  if (/菇|菌|木耳/.test(text)) return 'mushroom';
  return tagged || 'other';
}

export function proteinGroupOf(recipe: Pick<Recipe, 'title' | 'ingredients' | 'note' | 'mainIngredient'>): ProteinGroup {
  const main = inferMainIngredient(recipe);
  if (main === 'beef') return 'beef';
  if (main === 'pork') return 'pork';
  if (main === 'lamb') return 'lamb';
  if (main === 'chicken') return 'chicken';
  if (main === 'duck_goose') return 'duck_goose';
  if (main === 'fish' || main === 'shellfish') return 'seafood';
  if (main === 'egg') return 'egg';
  if (main === 'tofu') return 'tofu';
  if (main === 'leafy' || main === 'mushroom') return 'plant';
  return 'other';
}

export function isRedMeat(recipe: Pick<Recipe, 'title' | 'ingredients' | 'note' | 'mainIngredient'>): boolean {
  const group = proteinGroupOf(recipe);
  return group === 'beef' || group === 'lamb';
}

export function isVegetableDish(recipe: Pick<Recipe, 'title' | 'ingredients' | 'note' | 'mainIngredient' | 'proteinTier'>): boolean {
  if (recipe.proteinTier === 'veg') return true;
  const group = proteinGroupOf(recipe);
  return group === 'plant';
}

export function isProteinDish(recipe: Pick<Recipe, 'title' | 'ingredients' | 'note' | 'mainIngredient' | 'proteinTier'>): boolean {
  return !isVegetableDish(recipe);
}

export function tierOf(recipe: Pick<Recipe, 'title' | 'ingredients' | 'note' | 'mainIngredient' | 'proteinTier'>): ProteinTier {
  if (recipe.proteinTier) return recipe.proteinTier;
  if (isVegetableDish(recipe)) return 'veg';
  const group = proteinGroupOf(recipe);
  if (group === 'egg' || group === 'tofu' || group === 'other') return 'semi';
  return 'main';
}
