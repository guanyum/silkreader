import { baseLanguage, languages, type Language } from './languages.ts';

// Russian remains a supported source. Chinese is handled separately by the
// legacy translation protocol and is never duplicated in the model schema.
export const translationLanguages = [...languages.filter(code => code !== 'zh'), 'ru'] as const;
export const translationSkipReasons = ['chinese', 'same_language', 'mixed', 'unsupported', 'undetermined', 'empty'] as const;

export function normalizeLanguage(value: unknown): string {
  if (typeof value !== 'string' || !value.trim()) return 'und';
  return baseLanguage(value);
}

export function isTranslationLanguage(value: unknown, target: Language = 'zh'): boolean {
  const language = normalizeLanguage(value);
  return language !== target && (language === 'zh' || (translationLanguages as readonly string[]).includes(language));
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

export function isTranslationCandidate(value: unknown, xPostId?: string, target: Language = 'zh'): boolean {
  const marked = xPostLanguage(xPostId, value);
  if (marked) return marked !== target;
  const language = normalizeLanguage(value);
  return isTranslationLanguage(language, target) || language === 'und' || language === 'mul';
}

export function canRequestTranslation(post: {
  xPostId?: string;
  sourceLanguage?: string | null;
  translationStatus?: string | null;
  translationSkipReason?: string | null;
}, target: Language = 'zh'): boolean {
  const marked = xPostLanguage(post.xPostId, post.sourceLanguage);
  if (marked) return marked !== target && post.translationSkipReason !== 'empty';
  if (post.translationStatus === 'skipped' && post.translationSkipReason === 'chinese') return target !== 'zh';
  if (post.translationStatus === 'skipped' && post.translationSkipReason !== 'same_language') return post.translationSkipReason === 'undetermined';
  return isTranslationCandidate(post.sourceLanguage, post.xPostId, target);
}

export function translationSkipLabel(reason?: string | null): string {
  return ({ chinese: '中文无需翻译', same_language: '原文与翻译语言相同', mixed: '中外文混合，不翻译', unsupported: '暂不支持该语言', undetermined: '无法识别语言，可手动重试', empty: '没有可翻译的正文' } as Record<string, string>)[reason || ''] || '无需翻译';
}
