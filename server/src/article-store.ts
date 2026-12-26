import { randomUUID, createHash } from 'node:crypto';
import { mkdirSync } from 'node:fs';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import type { ArticleDocument } from './article-document.js';

/** Identity of sanitized reader/translation content, independent of fetched page noise.
 * Keep parseArticle's default identity unchanged for captured X articles.
 */
export function articleContentHash(document: ArticleDocument): string {
  const mediaAttribute = /data-article-image-src="\/api\/articles\/__SILK_ARTICLE_ID__\/images\/(i\d{1,3})"/g;
  // Internal media IDs can shift when dropped/hidden images are added. Compare
  // only visible resources, in render order, while preserving their actual URLs.
  const mediaIds = new Map<string, string>();
  for (const match of document.originalHtml.matchAll(mediaAttribute)) {
    if (!mediaIds.has(match[1])) mediaIds.set(match[1], `i${mediaIds.size}`);
  }
  const normalizeMedia = (html: string) => html.replace(mediaAttribute, (attribute, id: string) =>
    mediaIds.has(id) ? `data-article-image-src="/api/articles/__SILK_ARTICLE_ID__/images/${mediaIds.get(id)}"` : attribute);
  const content = {
    title: document.title, template: normalizeMedia(document.template), originalHtml: normalizeMedia(document.originalHtml),
    segments: document.segments.map(segment => ({ id: segment.id, text: segment.text,
      tokens: Object.entries(segment.tokens).sort(([a], [b]) => a.localeCompare(b)).map(([key, value]) => [key, normalizeMedia(value)]) })),
    images: [...mediaIds].map(([id, normalized]) => [normalized, document.images?.[id]?.url ?? null]),
  };
  return createHash('sha256').update(JSON.stringify(content)).digest('hex');
}

export const ARTICLE_TRANSLATION_LEASE_MS = 120_000;
export const ARTICLE_TRANSLATION_MAX_LEASE_MS = 600_000;

export type ArticleSourceKey = { canonicalUrl: string; sourceHash: string; parserVersion: string };
export type StoredArticle = ArticleSourceKey & {
  id: number;
  document: ArticleDocument;
  createdAt: string;
  updatedAt: string;
  fetchedAt: number;
  checkedAt: number;
};
export type ArticleTranslationKey = {
  articleId: number;
  language: string;
  provider: string;
  model: string;
  promptVersion: string;
};
type TranslationBase = ArticleTranslationKey & { createdAt: string; updatedAt: string; completedAt: string | null; attemptCount: number; revision: number };
export type RunningArticleTranslation = TranslationBase & { status: 'running'; owner: string; leaseExpiresAt: number };
export type ArticleTranslationRecord = RunningArticleTranslation
  | (TranslationBase & { status: 'ready'; translations: Record<string, string> })
  | (TranslationBase & { status: 'failed'; errorCode: string });
export type ArticleTranslationClaim =
  | { claimed: true; owner: string; record: RunningArticleTranslation }
  | { claimed: false; record: ArticleTranslationRecord };

type SourceRow = {
  id: number; canonical_url: string; source_hash: string; parser_version: string;
  content_json: string; fetched_at: number; checked_at: number;
};
type TranslationRow = {
  article_id: number; target_language: string; provider: string; model: string; prompt_version: string;
  status: 'running' | 'ready' | 'failed'; translations_json: string | null; lease_owner: string | null;
  lease_expires_at: number | null; error_code: string | null; created_at: number; updated_at: number; completed_at: number | null; attempt_count: number; revision: number;
};
const translationWhere = 'article_id=? AND target_language=? AND provider=? AND model=? AND prompt_version=?';

/** Add only the article tables; importing this module never opens the application database. */
export function initArticleSchema(db: DatabaseSync): void {
  db.exec('SAVEPOINT silk_article_schema');
  try {
    db.exec(`
    CREATE TABLE IF NOT EXISTS web_articles (
      id INTEGER PRIMARY KEY,
      canonical_url TEXT NOT NULL,
      source_hash TEXT NOT NULL,
      parser_version TEXT NOT NULL,
      title TEXT NOT NULL,
      original_html TEXT NOT NULL,
      content_json TEXT NOT NULL CHECK(json_valid(content_json)),
      fetched_at INTEGER NOT NULL,
      checked_at INTEGER NOT NULL,
      UNIQUE(canonical_url, source_hash, parser_version)
    );
    CREATE INDEX IF NOT EXISTS web_articles_checked ON web_articles(canonical_url, checked_at DESC);
    CREATE TABLE IF NOT EXISTS web_article_translations (
      id INTEGER PRIMARY KEY,
      article_id INTEGER NOT NULL REFERENCES web_articles(id),
      target_language TEXT NOT NULL,
      provider TEXT NOT NULL,
      model TEXT NOT NULL,
      prompt_version TEXT NOT NULL,
      status TEXT NOT NULL CHECK(status IN ('running', 'ready', 'failed')),
      translations_json TEXT CHECK(translations_json IS NULL OR json_valid(translations_json)),
      lease_owner TEXT,
      lease_expires_at INTEGER,
      error_code TEXT,
      created_at INTEGER NOT NULL,
      updated_at INTEGER NOT NULL,
      completed_at INTEGER,
      attempt_count INTEGER NOT NULL DEFAULT 1 CHECK(attempt_count > 0),
      revision INTEGER NOT NULL DEFAULT 1 CHECK(revision > 0),
      UNIQUE(article_id, target_language, provider, model, prompt_version),
      CHECK (
        (status='running' AND translations_json IS NULL AND lease_owner IS NOT NULL
          AND lease_expires_at IS NOT NULL AND error_code IS NULL AND completed_at IS NULL)
        OR (status='ready' AND translations_json IS NOT NULL AND lease_owner IS NULL
          AND lease_expires_at IS NULL AND error_code IS NULL AND completed_at IS NOT NULL)
        OR (status='failed' AND translations_json IS NULL AND lease_owner IS NULL
          AND lease_expires_at IS NULL AND error_code IS NOT NULL AND completed_at IS NULL)
      )
    );
    `);
    db.exec('RELEASE SAVEPOINT silk_article_schema');
  } catch (error) {
    db.exec('ROLLBACK TO SAVEPOINT silk_article_schema; RELEASE SAVEPOINT silk_article_schema;');
    throw error;
  }
}

function requireText(value: string, field: string): void {
  if (typeof value !== 'string' || !value.trim()) throw new TypeError(`Invalid article ${field}`);
}
function keyValues(key: ArticleTranslationKey): [number, string, string, string, string] {
  if (!Number.isSafeInteger(key.articleId) || key.articleId <= 0) throw new TypeError('Invalid article ID');
  for (const field of ['language', 'provider', 'model', 'promptVersion'] as const) requireText(key[field], field);
  return [key.articleId, key.language, key.provider, key.model, key.promptVersion];
}
function sourceKeyValues(key: ArticleSourceKey): [string, string, string] {
  for (const field of ['canonicalUrl', 'sourceHash', 'parserVersion'] as const) requireText(key[field], field);
  return [key.canonicalUrl, key.sourceHash, key.parserVersion];
}
function leaseDuration(value: number): number {
  if (!Number.isSafeInteger(value) || value <= 0 || value > ARTICLE_TRANSLATION_MAX_LEASE_MS) {
    throw new RangeError('Article translation lease must be between 1 and 600000 milliseconds');
  }
  return value;
}
function safeErrorCode(value: string): string {
  // Error records contain identifiers only, never raw model responses, URLs, or exception text.
  return typeof value === 'string' && /^[a-z][a-z0-9_]{0,63}$/.test(value) ? value : 'translation_failed';
}
function checkedDocument(value: ArticleDocument): ArticleDocument {
  if (!value || typeof value !== 'object') throw new TypeError('Invalid article document');
  for (const field of ['sourceUrl', 'sourceHash'] as const) requireText(value[field], field);
  for (const field of ['title', 'template', 'originalHtml'] as const) {
    if (typeof value[field] !== 'string') throw new TypeError('Invalid article document');
  }
  if (value.images !== undefined && (!value.images || typeof value.images !== 'object' || Array.isArray(value.images) || Object.keys(value.images).length > 100 || Object.entries(value.images).some(([id, image]) => !/^i\d{1,3}$/.test(id) || !image || typeof image.url !== 'string' || image.url.length > 8192))) throw new TypeError('Invalid article images');
  if (!Array.isArray(value.segments) || !value.segments.length) throw new TypeError('Invalid article segments');
  const ids = new Set<string>();
  for (const segment of value.segments) {
    if (!segment || typeof segment.id !== 'string' || !segment.id || ids.has(segment.id)
      || typeof segment.text !== 'string' || !segment.tokens || typeof segment.tokens !== 'object'
      || Array.isArray(segment.tokens) || Object.values(segment.tokens).some(token => typeof token !== 'string')) {
      throw new TypeError('Invalid article segments');
    }
    ids.add(segment.id);
  }
  if (!ids.has('title')) throw new TypeError('Invalid article title segment');
  return value;
}
function checkedTranslations(value: unknown, document: ArticleDocument): Record<string, string> {
  if (!value || typeof value !== 'object' || Array.isArray(value)) throw new TypeError('Invalid article translations');
  const entries = Object.entries(value);
  if (entries.length !== document.segments.length) throw new TypeError('Incomplete article translations');
  const result: [string, string][] = [];
  for (const segment of document.segments) {
    const text = Object.hasOwn(value, segment.id) ? (value as Record<string, unknown>)[segment.id] : undefined;
    if (typeof text !== 'string' || !text.trim() || text.length > Math.max(4000, segment.text.length * 5)) {
      throw new TypeError('Invalid article translation text');
    }
    // Same protected-token invariant as restoreSegment; model HTML is kept as inert text.
    if (JSON.stringify(text.match(/⟦SILK_\d+⟧/g) ?? []) !== JSON.stringify(segment.text.match(/⟦SILK_\d+⟧/g) ?? [])) {
      throw new TypeError('Invalid article translation structure');
    }
    result.push([segment.id, text]);
  }
  return Object.fromEntries(result);
}

export type ArticleStoreOptions = {
  dbFile: string;
  now?: () => number;
  onReadableSource?: (db: DatabaseSync, requestedUrl: string, source: {
    articleId: number; url: string; sourcePostXId?: string
  }) => void;
};
type SourceWrite = { parserVersion: string; canonicalUrl?: string; reuseEquivalentContent?: boolean; requestedUrl?: string; sourcePostXId?: string };

/** Lazy, explicit-path storage. Pass sanitized parseArticle output, never raw fetched HTML. */
export class ArticleStore {
  private database: DatabaseSync | null = null;
  private readonly dbFile: string;
  private readonly now: () => number;

  private readonly onReadableSource: ArticleStoreOptions['onReadableSource'];

  constructor(options: ArticleStoreOptions) {
    this.onReadableSource = options.onReadableSource;
    requireText(options.dbFile, 'database path');
    this.dbFile = options.dbFile;
    this.now = options.now ?? Date.now;
  }

  private connection(): DatabaseSync {
    if (this.database) return this.database;
    if (this.dbFile !== ':memory:') mkdirSync(path.dirname(path.resolve(this.dbFile)), { recursive: true });
    const db = new DatabaseSync(this.dbFile);
    try {
      db.exec('PRAGMA busy_timeout=5000; PRAGMA foreign_keys=ON; PRAGMA journal_mode=WAL;');
      initArticleSchema(db);
      this.database = db;
      return db;
    } catch (error) {
      db.close();
      throw error;
    }
  }

  private timestamp(): number {
    const now = this.now();
    if (!Number.isSafeInteger(now) || now < 0 || now > 8_640_000_000_000_000 - ARTICLE_TRANSLATION_MAX_LEASE_MS) {
      throw new RangeError('Invalid article clock');
    }
    return now;
  }

  private sourceRecord(row: SourceRow): StoredArticle {
    return {
      id: row.id, canonicalUrl: row.canonical_url, sourceHash: row.source_hash, parserVersion: row.parser_version,
      document: checkedDocument(JSON.parse(row.content_json)), createdAt: new Date(row.fetched_at).toISOString(), updatedAt: new Date(row.checked_at).toISOString(),
      fetchedAt: row.fetched_at, checkedAt: row.checked_at,
    };
  }

  storeSource(document: ArticleDocument, options: SourceWrite): StoredArticle {
    if (!this.onReadableSource) return this.writeSource(document, options);
    const db = this.connection();
    db.exec('SAVEPOINT readable_source');
    try {
      const article = this.writeSource(document, options);
      this.onReadableSource(db, options.requestedUrl ?? article.canonicalUrl, {
        articleId: article.id, url: article.canonicalUrl, sourcePostXId: options.sourcePostXId,
      });
      db.exec('RELEASE readable_source');
      return article;
    } catch (error) {
      db.exec('ROLLBACK TO readable_source; RELEASE readable_source');
      throw error;
    }
  }

  private writeSource(document: ArticleDocument, options: SourceWrite): StoredArticle {
    checkedDocument(document);
    const values = sourceKeyValues({ canonicalUrl: options.canonicalUrl ?? document.sourceUrl, sourceHash: document.sourceHash, parserVersion: options.parserVersion });
    const db = this.connection();
    const now = this.timestamp();
    // Opt-in only for web previews. Reuse legacy byte-hash rows without rewriting
    // their IDs, hashes or translations. Bound compatibility work to the newest
    // 20 versions of this URL/parser; older records remain accessible by ID.
    if (options.reuseEquivalentContent && !this.getSource({
      canonicalUrl: values[0], sourceHash: values[1], parserVersion: values[2],
    })) {
      const fingerprint = articleContentHash(document);
      const candidates = db.prepare(`SELECT * FROM web_articles
        WHERE canonical_url=? AND parser_version=? ORDER BY checked_at DESC,id DESC LIMIT 20`)
        .iterate(values[0], values[2]);
      for (const candidate of candidates) {
        let existing: StoredArticle;
        try { existing = this.sourceRecord(candidate as SourceRow); } catch { continue; }
        if (articleContentHash(existing.document) !== fingerprint) continue;
        db.prepare('UPDATE web_articles SET checked_at=? WHERE id=?').run(now, existing.id);
        return { ...existing, checkedAt: now, updatedAt: new Date(now).toISOString() };
      }
    }
    // Snapshot only parsed content. An identical source version is immutable apart from last-seen time.
    const content = JSON.stringify({ title: document.title, sourceUrl: document.sourceUrl, sourceHash: document.sourceHash,
      template: document.template, segments: document.segments, originalHtml: document.originalHtml, images: document.images });
    const row = db.prepare(`
      INSERT INTO web_articles(canonical_url,source_hash,parser_version,title,original_html,content_json,fetched_at,checked_at)
      VALUES(?,?,?,?,?,?,?,?)
      ON CONFLICT(canonical_url,source_hash,parser_version) DO UPDATE SET checked_at=excluded.checked_at
      RETURNING *
    `).get(...values, document.title, document.originalHtml, content, now, now) as SourceRow;
    return this.sourceRecord(row);
  }

  getSource(key: ArticleSourceKey): StoredArticle | undefined {
    const values = sourceKeyValues(key);
    const row = this.connection().prepare('SELECT * FROM web_articles WHERE canonical_url=? AND source_hash=? AND parser_version=?').get(...values) as SourceRow | undefined;
    return row ? this.sourceRecord(row) : undefined;
  }

  getLatestSource(canonicalUrl: string, parserVersion: string): StoredArticle | undefined {
    const row = this.connection().prepare('SELECT * FROM web_articles WHERE canonical_url=? AND parser_version=? ORDER BY checked_at DESC,id DESC LIMIT 1').get(canonicalUrl, parserVersion) as SourceRow | undefined;
    return row ? this.sourceRecord(row) : undefined;
  }

  getSourceById(articleId: number): StoredArticle | undefined {
    if (!Number.isSafeInteger(articleId) || articleId <= 0) throw new TypeError('Invalid article ID');
    const row = this.connection().prepare('SELECT * FROM web_articles WHERE id=?').get(articleId) as SourceRow | undefined;
    return row ? this.sourceRecord(row) : undefined;
  }

  private translationRecord(row: TranslationRow): ArticleTranslationRecord {
    const base: TranslationBase = { articleId: row.article_id, language: row.target_language, provider: row.provider,
      model: row.model, promptVersion: row.prompt_version, createdAt: new Date(row.created_at).toISOString(), updatedAt: new Date(row.updated_at).toISOString(),
      completedAt: row.completed_at === null ? null : new Date(row.completed_at).toISOString(), attemptCount: row.attempt_count, revision: row.revision };
    if (row.status === 'running') return { ...base, status: 'running', owner: row.lease_owner!, leaseExpiresAt: row.lease_expires_at! };
    if (row.status === 'failed') return { ...base, status: 'failed', errorCode: row.error_code! };
    const article = this.getSourceById(row.article_id);
    if (!article) throw new Error('Stored article is unavailable');
    return { ...base, status: 'ready', translations: checkedTranslations(JSON.parse(row.translations_json!), article.document) };
  }

  previousTranslationKey(key: ArticleTranslationKey): ArticleTranslationKey | undefined {
    const row = this.connection().prepare(`SELECT target_language AS language,provider,model,prompt_version AS promptVersion
      FROM web_article_translations WHERE article_id=? AND target_language<>? AND status='ready'
      ORDER BY completed_at DESC,id DESC LIMIT 1`).get(key.articleId,key.language) as Omit<ArticleTranslationKey,'articleId'> | undefined;
    if (row) return {articleId:key.articleId,...row};
  }

  getTranslation(key: ArticleTranslationKey): ArticleTranslationRecord | undefined {
    const values = keyValues(key);
    const db = this.connection();
    // Heal a damaged ready cache with CAS; no partial or unchecked translations escape this layer.
    for (let attempt = 0; attempt < 2; attempt++) {
      const row = db.prepare(`SELECT * FROM web_article_translations WHERE ${translationWhere}`).get(...values) as TranslationRow | undefined;
      if (!row) return undefined;
      try { return this.translationRecord(row); }
      catch (error) {
        if (row.status !== 'ready') throw error;
        this.invalidateTranslation(key, row.revision);
      }
    }
    throw new Error('Stored article translation changed while reading');
  }

  claimTranslation(key: ArticleTranslationKey, options: { leaseMs?: number } = {}): ArticleTranslationClaim {
    const values = keyValues(key);
    const leaseMs = leaseDuration(options.leaseMs ?? ARTICLE_TRANSLATION_LEASE_MS);
    const db = this.connection();
    // Also permits recovery when a previous ready record has been damaged on disk.
    this.getTranslation(key);
    const now = this.timestamp();
    const owner = randomUUID();
    const row = db.prepare(`
      INSERT INTO web_article_translations(article_id,target_language,provider,model,prompt_version,status,lease_owner,lease_expires_at,created_at,updated_at)
      VALUES(?,?,?,?,?,'running',?,?,?,?)
      ON CONFLICT(article_id,target_language,provider,model,prompt_version) DO UPDATE SET
        status='running',translations_json=NULL,lease_owner=excluded.lease_owner,lease_expires_at=excluded.lease_expires_at,
        error_code=NULL,completed_at=NULL,attempt_count=web_article_translations.attempt_count+1,
        updated_at=excluded.updated_at,revision=web_article_translations.revision+1
      WHERE web_article_translations.status='failed'
        OR (web_article_translations.status='running' AND web_article_translations.lease_expires_at<=?)
      RETURNING *
    `).get(...values, owner, now + leaseMs, now, now, now) as TranslationRow | undefined;
    if (row) return { claimed: true, owner, record: this.translationRecord(row) as RunningArticleTranslation };
    const record = this.getTranslation(key);
    if (!record) throw new Error('Article translation claim is unavailable');
    return { claimed: false, record };
  }

  /** Atomic database-wide admission; joins and ready cache never consume another slot. */
  claimTranslationWithinLimit(key: ArticleTranslationKey, options: { leaseMs?: number; maxConcurrent: number }): ArticleTranslationClaim | undefined {
    if (!Number.isSafeInteger(options.maxConcurrent) || options.maxConcurrent < 1) throw new TypeError('Invalid translation concurrency');
    const db = this.connection();
    db.exec('BEGIN IMMEDIATE');
    try {
      const existing = this.getTranslation(key);
      const now = this.timestamp();
      let result: ArticleTranslationClaim | undefined;
      if (existing?.status === 'ready' || (existing?.status === 'running' && existing.leaseExpiresAt > now)) {
        result = { claimed: false, record: existing };
      } else {
        const active = db.prepare("SELECT COUNT(*) AS count FROM web_article_translations WHERE status='running' AND lease_expires_at>?").get(now) as { count: number };
        if (active.count < options.maxConcurrent) result = this.claimTranslation(key, { leaseMs: options.leaseMs });
      }
      db.exec('COMMIT');
      return result;
    } catch (error) { db.exec('ROLLBACK'); throw error; }
  }

  renewLease(key: ArticleTranslationKey, owner: string, leaseMs = ARTICLE_TRANSLATION_LEASE_MS): boolean {
    const values = keyValues(key);
    requireText(owner, 'translation owner');
    leaseDuration(leaseMs);
    const db = this.connection();
    const now = this.timestamp();
    return db.prepare(`UPDATE web_article_translations SET lease_expires_at=?,updated_at=?,revision=revision+1
      WHERE ${translationWhere} AND status='running' AND lease_owner=? AND lease_expires_at>?`)
      .run(now + leaseMs, now, ...values, owner, now).changes === 1;
  }

  completeTranslation(key: ArticleTranslationKey, owner: string, translations: Record<string, string>): boolean {
    const values = keyValues(key);
    requireText(owner, 'translation owner');
    const db = this.connection();
    if (!db.prepare(`SELECT 1 FROM web_article_translations WHERE ${translationWhere} AND status='running' AND lease_owner=? AND lease_expires_at>?`)
      .get(...values, owner, this.timestamp())) return false;
    const article = this.getSourceById(key.articleId);
    if (!article) throw new Error('Stored article is unavailable');
    const json = JSON.stringify(checkedTranslations(translations, article.document));
    const now = this.timestamp();
    // Text and ready status become visible together; a stale or expired worker can never publish.
    db.exec('BEGIN IMMEDIATE');
    try {
      const saved = db.prepare(`UPDATE web_article_translations SET status='ready',translations_json=?,lease_owner=NULL,
        lease_expires_at=NULL,error_code=NULL,updated_at=?,completed_at=?,revision=revision+1
        WHERE ${translationWhere} AND status='running' AND lease_owner=? AND lease_expires_at>?`)
        .run(json, now, now, ...values, owner, now).changes === 1;
      // Keep the previous language available until the replacement is complete.
      if (saved) db.prepare("DELETE FROM web_article_translations WHERE article_id=? AND target_language<>? AND status='ready'")
        .run(key.articleId,key.language);
      db.exec('COMMIT');
      return saved;
    } catch (error) { db.exec('ROLLBACK'); throw error; }
  }

  failTranslation(key: ArticleTranslationKey, owner: string, errorCode = 'translation_failed'): boolean {
    const values = keyValues(key);
    requireText(owner, 'translation owner');
    const db = this.connection();
    const now = this.timestamp();
    return db.prepare(`UPDATE web_article_translations SET status='failed',translations_json=NULL,lease_owner=NULL,
      lease_expires_at=NULL,error_code=?,updated_at=?,completed_at=NULL,revision=revision+1
      WHERE ${translationWhere} AND status='running' AND lease_owner=? AND lease_expires_at>?`)
      .run(safeErrorCode(errorCode), now, ...values, owner, now).changes === 1;
  }

  invalidateTranslation(key: ArticleTranslationKey, expectedRevision: number, errorCode = 'invalid_cache'): boolean {
    const values = keyValues(key);
    if (!Number.isSafeInteger(expectedRevision) || expectedRevision < 1) throw new TypeError('Invalid article translation revision');
    const db = this.connection();
    return db.prepare(`UPDATE web_article_translations SET status='failed',translations_json=NULL,lease_owner=NULL,
      lease_expires_at=NULL,error_code=?,updated_at=?,completed_at=NULL,revision=revision+1
      WHERE ${translationWhere} AND status='ready' AND revision=?`)
      .run(safeErrorCode(errorCode), this.timestamp(), ...values, expectedRevision).changes === 1;
  }

  close(): void {
    this.database?.close();
    this.database = null;
  }
}
