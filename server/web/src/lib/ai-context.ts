import { t } from '../i18n.ts';
export const DEFAULT_AI_PROMPT = '请用中文解释';
const AI_BODY_MAX_CHARS = 1_000;
const AI_QUOTE_MAX_CHARS = 500;

function clipAiText(value: string, maximum: number) {
  const characters = [...value];
  if (characters.length <= maximum) return { text: value, truncated: false };
  return { text: characters.slice(0, maximum).join(''), truncated: true };
}

function identityLine(author?: string, handle?: string) {
  const name = (author ?? '').trim();
  const account = (handle ?? '').trim();
  if (name && account) return `${name} (${account})`;
  return name || account;
}

function blockWithClip(text: string, maximum: number, alreadyTruncated: boolean) {
  const clipped = clipAiText(text, maximum);
  const marker = alreadyTruncated || clipped.truncated ? '\n' + t('（已截断）') : '';
  return `${clipped.text}${marker}`;
}

export function formatAiPostContext(input: {
  author?: string;
  handle?: string;
  text: string;
  contentTruncated?: boolean;
  quote?: { author?: string; handle?: string; text: string; contentTruncated?: boolean } | null;
}) {
  const identity = identityLine(input.author, input.handle);
  const body = blockWithClip(input.text ?? '', AI_BODY_MAX_CHARS, input.contentTruncated === true);
  const lines = [identity ? `${t('作者：')}${identity}` : '', body].filter(Boolean);
  if (input.quote && (input.quote.text || input.quote.author || input.quote.handle)) {
    const quoteIdentity = identityLine(input.quote.author, input.quote.handle);
    const quote = blockWithClip(input.quote.text ?? '', AI_QUOTE_MAX_CHARS, input.quote.contentTruncated === true);
    lines.push('', quoteIdentity ? t('引用 {author}：', { author: quoteIdentity }) : t('引用：'), quote);
  }
  return lines.join('\n').trim();
}
