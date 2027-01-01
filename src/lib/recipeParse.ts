export function decodeHtml(text: string): string {
  return text
    .replace(/&nbsp;/g, ' ')
    .replace(/&amp;/g, '&')
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'")
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>');
}

function cleanIngredient(raw: string): string {
  return decodeHtml(raw)
    .replace(/<[^>]+>/g, ' ')
    .replace(/\s+/g, ' ')
    .replace(/^[\d./\s]+/, '')
    .replace(/^(tbsp|tsp|g|kg|ml|oz|lb)\b\s*/i, '')
    .replace(/\d+(\.\d+)?\s*(克|g|kg|千克|毫升|ml|个|只|条|片|根|勺|匙|适量|少许).*$/i, '')
    .replace(/[（(].*?[）)]/g, '')
    .trim();
}

export function uniqueIngredients(items: string[]): string[] {
  const seen = new Set<string>();
  const out: string[] = [];
  for (const item of items) {
    const name = cleanIngredient(item);
    if (!name || name.length < 2 || name.length > 24 || seen.has(name)) continue;
    seen.add(name);
    out.push(name);
  }
  return out.slice(0, 24);
}

function asArray(value: unknown): unknown[] {
  if (Array.isArray(value)) return value;
  if (value == null) return [];
  return [value];
}

function recipeNodes(data: unknown): Record<string, unknown>[] {
  const nodes: Record<string, unknown>[] = [];
  const visit = (node: unknown) => {
    if (!node || typeof node !== 'object') return;
    if (Array.isArray(node)) {
      node.forEach(visit);
      return;
    }
    const obj = node as Record<string, unknown>;
    const type = obj['@type'];
    const types = asArray(type).map(String);
    if (types.some((item) => item.toLowerCase() === 'recipe')) nodes.push(obj);
    if (obj['@graph']) visit(obj['@graph']);
  };
  visit(data);
  return nodes;
}

export function parseRecipeDocument(raw: string): { title: string; ingredients: string[]; source: 'jsonld' | 'page' | 'none' } {
  const scripts = [...raw.matchAll(/<script[^>]*type=["']application\/ld\+json["'][^>]*>([\s\S]*?)<\/script>/gi)];
  for (const match of scripts) {
    try {
      const parsed = JSON.parse(match[1]);
      for (const node of recipeNodes(parsed)) {
        const title = String(node.name || '').trim();
        const ingredients = uniqueIngredients(asArray(node.recipeIngredient).map(String));
        if (ingredients.length > 0) return { title, ingredients, source: 'jsonld' };
      }
    } catch {
      /* ignore broken JSON-LD */
    }
  }

  const titleMatch =
    raw.match(/<meta[^>]+property=["']og:title["'][^>]+content=["']([^"']+)["']/i) ||
    raw.match(/<title>([^<]+)<\/title>/i) ||
    raw.match(/^#\s+(.+)$/m);
  const title = decodeHtml(titleMatch?.[1] || '')
    .replace(/_.*$/, '')
    .replace(/的做法.*$/, '')
    .trim();

  const section =
    raw.match(/食材明细([\s\S]{0,8000}?)(做法步骤|的做法步骤|小窍门|$)/) ||
    raw.match(/(?:用料|材料)[：:\s]*([\s\S]{0,4000}?)(?:做法步骤|步骤|烹饪|$)/);
  const chunk = section?.[1] || '';
  const bold = [...chunk.matchAll(/<b>([^<]+)<\/b>/gi)].map((match) => match[1]);
  const lines = (bold.length > 0 ? bold : chunk.split(/\n|<br\s*\/?>|<\/li>|<\/p>|<\/h\d>/i))
    .map((line) => cleanIngredient(String(line).replace(/^[-*•]\s*/, '')))
    .filter((line) => line && !/^#/.test(line) && !/主料|辅料|工艺|口味|耗时|难度|适量|少许|做法/.test(line));
  const ingredients = uniqueIngredients(lines);
  if (ingredients.length > 0) return { title, ingredients, source: 'page' };
  return { title, ingredients: [], source: 'none' };
}
