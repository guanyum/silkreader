export const translationLanguages = ['en', 'ja', 'ko', 'fr', 'es', 'de', 'pt', 'ru', 'ar', 'hi'] as const;
export const translationSkipReasons = ['chinese', 'mixed', 'unsupported', 'undetermined', 'empty'] as const;

export function normalizeLanguage(value: unknown): string {
  if (typeof value !== 'string' || !value.trim()) return 'und';
  return value.trim().toLowerCase().replaceAll('_', '-').split('-')[0];
}

export function isTranslationLanguage(value: unknown): boolean {
  return (translationLanguages as readonly string[]).includes(normalizeLanguage(value));
}

// Only X supplies a language for the post itself. Keep unknown, multiple
// and private-use tags on the existing language detection path.
export function xPostLanguage(xPostId: unknown, value: unknown): string | undefined {
  if (typeof xPostId !== 'string' || !/^\d{1,30}$/.test(xPostId)) return;
  const language = normalizeLanguage(value);
  if (!/^[a-z]{2,3}$/.test(language) || /^(und|mul|zxx|mis|q[a-t][a-z])$/.test(language)) return;
  return language;
}

export function hasTranslationText(text: string): boolean {
  return /\p{L}/u.test(text.replace(/(?:https?:\/\/|www\.)\S+/giu, ''));
}

export function isTranslationCandidate(value: unknown, xPostId?: string): boolean {
  const marked = xPostLanguage(xPostId, value);
  if (marked) return marked !== 'zh';
  const language = normalizeLanguage(value);
  return isTranslationLanguage(language) || language === 'und' || language === 'mul';
}

export function canRequestTranslation(post: {
  xPostId?: string;
  sourceLanguage?: string | null;
  translationStatus?: string | null;
  translationSkipReason?: string | null;
}): boolean {
  const marked = xPostLanguage(post.xPostId, post.sourceLanguage);
  if (marked) return marked !== 'zh' && post.translationSkipReason !== 'empty';
  if (post.translationStatus === 'skipped') return post.translationSkipReason === 'undetermined';
  return isTranslationCandidate(post.sourceLanguage);
}

export function translationSkipLabel(reason?: string | null): string {
  return ({ chinese: '中文无需翻译', mixed: '中外文混合，不翻译', unsupported: '暂不支持该语言', undetermined: '无法识别语言，可手动重试', empty: '没有可翻译的正文' } as Record<string, string>)[reason || ''] || '无需翻译';
}
