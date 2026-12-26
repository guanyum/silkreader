import type { DatabaseSync } from 'node:sqlite';
import { withoutTranslationNotice } from './post-translation.js';

type PostRow = Record<string, unknown>;

function quotedId(row: PostRow): string | undefined {
  try {
    const quote = JSON.parse(typeof row.quotePostJson === 'string' ? row.quotePostJson : 'null');
    return typeof quote?.xPostId === 'string' && /^\d{1,30}$/.test(quote.xPostId) ? quote.xPostId : undefined;
  } catch { return undefined; }
}

// Read canonical translations, never a wrapper's translation or a stale embedded
// snapshot. Batch IDs for the whole response, including shallow reply parents.
export function attachQuoteTranslations(db: DatabaseSync, rows: PostRow[]): PostRow[] {
  const ids = [...new Set(rows.map(quotedId).filter((id): id is string => Boolean(id)))];
  const translations = new Map<string, PostRow>();
  for (let offset = 0; offset < ids.length; offset += 500) {
    const batch = ids.slice(offset, offset + 500);
    const results = db.prepare(`SELECT id,x_post_id,post_translation,
      COALESCE(CASE WHEN json_valid(feature) THEN json_extract(feature,'$.translationTarget') END,'zh') AS target FROM posts WHERE x_post_id IN (${batch.map(() => '?').join(',')})`).all(...batch);
    for (const row of results) {
      if (typeof row.x_post_id !== 'string' || typeof row.post_translation !== 'string') continue;
      const translation = withoutTranslationNotice(row.post_translation);
      if (translation.trim()) translations.set(row.x_post_id, {quotePostTranslation:translation,quoteTranslationTarget:row.target,quoteTranslationPostId:row.id});
    }
  }
  return rows.map(row => ({ ...row, quotePostTranslation: null, ...translations.get(quotedId(row) || '') }));
}
