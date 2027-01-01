/** 食材输入只在保存时拆开。输入过程中保留逗号、空格和换行，避免中文输入法被打断。 */
export function splitIngredients(text: string): string[] {
  return text
    .split(/[\n\r,，、]+|\s+/)
    .map((item) => item.trim())
    .filter(Boolean);
}

export function joinIngredients(items: string[]): string {
  return items.join('、');
}
