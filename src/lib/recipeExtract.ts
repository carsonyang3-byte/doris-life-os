import { getItem } from './storage';
import { parseRecipeDocument, uniqueIngredients } from './recipeParse.ts';

export interface ExtractedRecipe {
  title: string;
  ingredients: string[];
  source: 'jsonld' | 'page' | 'gemini' | 'none';
  message: string;
}

const GEMINI_KEY = 'life-os-gemini-key';

async function fetchText(url: string): Promise<string> {
  const attempts: { url: string; jsonContents?: boolean }[] = [
    { url },
    { url: `https://api.allorigins.win/raw?url=${encodeURIComponent(url)}` },
    { url: `https://api.allorigins.win/raw?url=${encodeURIComponent(url)}` },
    { url: `https://api.allorigins.win/get?url=${encodeURIComponent(url)}`, jsonContents: true },
    { url: `https://r.jina.ai/${url}` },
  ];
  let lastError = '网页打不开';
  for (const attempt of attempts) {
    for (let round = 0; round < 3; round++) {
      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), 22000);
      try {
        const res = await fetch(attempt.url, {
          signal: controller.signal,
          headers: attempt.url.includes('r.jina.ai') ? { Accept: 'text/plain' } : undefined,
        });
        clearTimeout(timer);
        if (!res.ok) {
          lastError = `读取失败（${res.status}）`;
        } else {
          const raw = await res.text();
          let text = raw;
          if (attempt.jsonContents) {
            try {
              const parsed = JSON.parse(raw) as { contents?: string };
              text = parsed.contents || '';
            } catch {
              text = '';
            }
          }
          if (text && text.length > 400 && !/滑动验证|Just a moment|captcha|Internal Server Error/i.test(text.slice(0, 800))) {
            return text;
          }
          lastError = '这个网站拦住了自动读取';
        }
      } catch {
        clearTimeout(timer);
        lastError = '网页被浏览器拦住了，或暂时打不开';
      }
      if (round < 2) await new Promise((resolve) => setTimeout(resolve, 800));
    }
  }
  throw new Error(lastError);
}

async function extractWithGemini(pageText: string): Promise<{ title: string; ingredients: string[] } | null> {
  const apiKey = getItem(GEMINI_KEY);
  if (!apiKey) return null;
  const prompt = `从下面的菜谱文字里提取菜名和食材。只返回 JSON，不要解释。格式：{"title":"菜名","ingredients":["食材1","食材2"]}。不要写用量。\n\n${pageText.slice(0, 6000)}`;
  const res = await fetch(
    `https://generativelanguage.googleapis.com/v1beta/models/gemini-3.5-flash-lite:generateContent?key=${encodeURIComponent(apiKey)}`,
    {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ contents: [{ parts: [{ text: prompt }] }] }),
    }
  );
  if (!res.ok) return null;
  const data = await res.json();
  const text = data?.candidates?.[0]?.content?.parts?.[0]?.text || '';
  const jsonText = text.replace(/```json|```/g, '').trim();
  try {
    const parsed = JSON.parse(jsonText) as { title?: string; ingredients?: string[] };
    return {
      title: String(parsed.title || '').trim(),
      ingredients: uniqueIngredients(parsed.ingredients || []),
    };
  } catch {
    return null;
  }
}

export async function extractRecipeFromUrl(url: string): Promise<ExtractedRecipe> {
  try {
    const page = await fetchText(url);
    const parsed = parseRecipeDocument(page);
    if (parsed.ingredients.length > 0) {
      return {
        title: parsed.title,
        ingredients: parsed.ingredients,
        source: parsed.source,
        message: '',
      };
    }
    const ai = await extractWithGemini(page);
    if (ai && ai.ingredients.length > 0) {
      return { title: ai.title || parsed.title, ingredients: ai.ingredients, source: 'gemini', message: '' };
    }
    return {
      title: parsed.title,
      ingredients: [],
      source: 'none',
      message: '打开了页面，但没有认出食材。可以手填。',
    };
  } catch (error) {
    const reason = error instanceof Error ? error.message : '读取失败';
    return {
      title: '',
      ingredients: [],
      source: 'none',
      message: `${reason}。菜名和食材可以手填。`,
    };
  }
}

export { parseRecipeDocument };
