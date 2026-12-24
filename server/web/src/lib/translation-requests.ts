export type TranslationRequestResponse = {
  ok: boolean;
  status?: string;
  translation?: string;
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
      if (response.ok) succeeded.push({ target, response });
      else failed.push({ target, error: response.error || '翻译请求失败' });
    } catch (error) {
      failed.push({ target, error: error instanceof Error ? error.message : '翻译请求失败' });
    }
  }
  return { succeeded, failed };
}

export function summarizeTranslationFailures<T extends { id: string }>(failed: TranslationRequestFailure<T>[]) {
  if (failed.length === 0) return '';
  const details = failed.slice(0, 3).map(({ target, error }) => `#${target.id}：${error}`).join('；');
  const remainder = failed.length > 3 ? `；另有 ${failed.length - 3} 条失败` : '';
  return `${failed.length} 条帖子翻译请求失败：${details}${remainder}`;
}
