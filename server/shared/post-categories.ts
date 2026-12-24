export const defaultPostCategories = ['AI', '科技', '投资', '创业', '设计', '独立开发', '其他'] as const;
export const maxPostCategories = 40;
export const maxCategoryLabelLength = 24;

export function postCategoryLabel(value: unknown): string | null {
  if (typeof value !== 'string') return null;
  const label = value.trim();
  if (!label || label === '全部' || label === '待分类') return null;
  if ([...label].length > maxCategoryLabelLength || /[\u0000-\u001f\u007f]/.test(label)) return null;
  return label;
}
