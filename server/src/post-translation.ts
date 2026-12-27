import type { Language } from '../shared/languages.js';
import { createHash } from 'node:crypto';
import type { DatabaseSync } from 'node:sqlite';
import { isYouTubePost } from '../shared/youtube.js';

// Guard against empty or untranslated output. The prompt specifies the language;
// script checks alone cannot distinguish languages sharing the Latin alphabet.
export function hasTargetScript(text:string, target:Language) {
  switch (target) {
    case 'zh': return /\p{Script=Han}/u.test(text);
    case 'ja': return /[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}]/u.test(text);
    case 'ko': return /\p{Script=Hangul}/u.test(text);
    case 'th': return /(?=\p{L})\p{Script=Thai}/u.test(text);
    case 'hi': return /(?=\p{L})\p{Script=Devanagari}/u.test(text);
    case 'fa':
    case 'ar': return /(?=\p{L})\p{Script=Arabic}/u.test(text);
    default: return /\p{Script=Latin}/u.test(text);
  }
}

export const translationBatchSize = 1_000;
export const maxTranslationChars = 4_096;
const minimumBreak = Math.ceil(translationBatchSize * 0.7);
const legacyNotice = /(?:…{1,2}|\.{3})?\s{0,16}[（(]原文过长[，,]\s*翻译仅覆盖前段[）)]\s*$/u;

type Source = {
  xPostId: unknown;
  bodyRichJson: unknown;
  postTranslation: unknown;
  translationOffset: unknown;
  translationTarget?: unknown;
};

export function withoutTranslationNotice(text: string) {
  return text.includes('原文过长') ? text.replace(legacyNotice, '').trimEnd() : text;
}

// Only the server chooses the next piece. An old list, duplicate tap or lost
// response cannot advance a second time, even after a new capture of the post.
export function translationProgress(row: Source) {
  const translation = row.postTranslation;
  if (typeof translation !== 'string' || !translation || isYouTubePost(row.xPostId)) return;
  const offset = row.translationOffset ?? (legacyNotice.test(translation.slice(-64)) ? translationBatchSize : null);
  if (typeof offset !== 'number' || !Number.isSafeInteger(offset) || offset <= 0 || typeof row.bodyRichJson !== 'string') return;
  let text: unknown;
  try { text = JSON.parse(row.bodyRichJson)?.text; } catch { return; }
  if (typeof text !== 'string' || text.length <= offset) return;
  const chars = [...text];
  let start = offset;
  while (start < chars.length && !chars[start].trim()) start++;
  if (start === chars.length) return;
  const prefix = withoutTranslationNotice(translation);
  if (!prefix) return;
  const cursor = createHash('sha256').update(JSON.stringify([row.xPostId, text, offset, translation, row.translationTarget ?? 'zh'])).digest('hex');
  // Keep inter-sentence whitespace unless it would fill an entire segment.
  return { cursor, offset:start-offset>minimumBreak?start:offset, chars, prefix };
}

export function translationView(row: Source) {
  // Old long posts need the original suffix to recover their continuation offset.
  const progress = translationProgress(row);
  if (progress) return { postTranslation: progress.prefix, translationCursor: progress.cursor };
  const text = row.postTranslation;
  if (typeof text !== 'string' || isYouTubePost(row.xPostId)) return {};
  const clean = withoutTranslationNotice(text);
  return clean === text ? {} : { postTranslation: clean };
}

// Prefer complete sentences, then word boundaries. Offsets always count Unicode
// code points in the original stored string, not bytes or translated characters.
export function nextTranslationText({chars, offset}: NonNullable<ReturnType<typeof translationProgress>>) {
  const part = chars.slice(offset, offset + translationBatchSize);
  if (offset + part.length < chars.length) {
    let whitespace = -1;
    for (let i=part.length-1; i>=minimumBreak; --i) {
      if (/[。！？\n]/u.test(part[i]) || (/[.!?]/u.test(part[i]) && /\s/u.test(chars[offset+i+1]))) {
        return part.slice(0,i+1).join('');
      }
      if (whitespace < 0 && /\s/u.test(part[i])) whitespace = i;
    }
    if (whitespace >= 0) return part.slice(0,whitespace+1).join('');
  }
  return part.join('');
}

// Write text and its offset atomically without replacing feature.scoring.
// The per-response cap must never be applied to the accumulated translation.
export function saveTranslation(db: DatabaseSync, key: string, translation: string, language: string,
  offset: number | null, stamp: string, target: Language = 'zh') {
  db.prepare(`UPDATE posts SET post_translation=?,translation_status='success',translation_language=?,
    translation_skip_reason=NULL,translation_error=NULL,updated_at=?,
    feature=json_set(json_remove(CASE WHEN json_valid(feature) THEN feature ELSE '{}' END,
      '$.translationRequestedTarget','$.translationOffset'),'$.translationTarget',?${offset === null ? '' : ",'$.translationOffset',?"})
    WHERE x_post_id=?`).run(translation,language,stamp,target,...(offset===null?[]:[offset]),key);
}
