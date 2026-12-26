import { t, locale } from '../i18n.ts';
import type { Language } from '../../../shared/languages';

export type TranslationRequestResponse = {
  ok: boolean;
  status?: string;
  translation?: string;
  translationTarget?: Language;
  error?: string;
  reason?: string;
};

export type TranslationRequestSuccess<T> = { target: T; response: TranslationRequestResponse };
export type TranslationRequestFailure<T> = { target: T; error: string };

export async function queueTranslationRequests<T extends { id: string }>(
  targets: T[],
  request: (target: T) => Promise<TranslationRequestResponse>,
): Promise<{ succeeded: TranslationRequestSuccess<T>[]; failed: TranslationRequestFailure<T>[] }> {
  const succeeded: TranslationRequestSuccess<T>[] = [];
  const failed: TranslationRequestFailure<T>[] = [];
  for (const target of targets) {
    try {
      const response = await request(target);
      if (response.ok && response.status !== 'failed') succeeded.push({ target, response });
      else failed.push({ target, error: t(response.error || '翻译请求失败') });
    } catch (error) {
      failed.push({ target, error: error instanceof Error ? t(error.message) : t('翻译请求失败') });
    }
  }
  return { succeeded, failed };
}

export function summarizeTranslationFailures<T extends { id: string }>(failed: TranslationRequestFailure<T>[]) {
  if (failed.length === 0) return '';
  const chinese = locale() === 'zh-CN';
  const details = failed.slice(0, 3).map(({ target, error }) => `#${target.id}${chinese ? '：' : ': '}${error}`).join(chinese ? '；' : ', ');
  const remainder = failed.length > 3 ? `${t('；另有')} ${failed.length - 3} ${t('条失败')}` : '';
  return `${failed.length} ${t('条帖子翻译请求失败：')}${details}${remainder}`;
}
