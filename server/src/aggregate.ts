import { translationView } from './post-translation.js';
import { isPublicShortLink } from './article-fetch.js';
import { db, immediate } from './db.js';
import { refreshReaderTrees } from './reader-tree-index.ts';
import { rootFilter, entryFrom, contentFilter, type TimelineFilter } from './timeline-query.js';

const xPostIdPattern = /^\d{1,30}$/;

export function isXPostId(value: unknown): value is string {
  return typeof value === 'string' && xPostIdPattern.test(value);
}

export function quotedXPostIdOf(quote: { xPostId?: string | null } | null | undefined, selfId?: string | null) {
  const id = quote?.xPostId;
  if (!isXPostId(id) || id === selfId) return null;
  return id;
}

export function aggregateKeyFor(quotedXPostId: string | null | undefined, replyToXPostId: string | null | undefined, selfId?: string | null) {
  const quoted = isXPostId(quotedXPostId) && quotedXPostId !== selfId ? quotedXPostId : null;
  const reply = isXPostId(replyToXPostId) && replyToXPostId !== selfId ? replyToXPostId : null;
  return reply ?? quoted;
}

function nowIso() {
  return new Date().toISOString();
}

function json<T>(value: string | null | undefined, fallback: T): T {
  if (!value) return fallback;
  try { return JSON.parse(value) as T; } catch { return fallback; }
}

// Membership and counters are maintained by the posts transaction triggers.
export function writeQuotedXPostId(xPostId:string,quotedXPostId:string|null) {
  if(isXPostId(xPostId))db.prepare('UPDATE posts SET quoted_x_post_id=? WHERE x_post_id=?').run(quotedXPostId,xPostId);
}

type QuoteSnapshot = {
  xPostId?: string | null;
  sourceUrl?: string | null;
  authorName?: string | null;
  authorHandle?: string | null;
  authorAvatarUrl?: string | null;
  sourceLanguage?: string | null;
  publishedAt?: string | null;
  text?: string | null;
  truncated?: boolean | null;
  originalLength?: number | null;
  mediaItems?: Array<{
    type?: string | null;
    url?: string | null;
    hlsUrl?: string | null;
    posterUrl?: string | null;
    durationMs?: number | null;
  }>;
  links?: Array<{
    url?: string | null;
    displayUrl?: string | null;
    domain?: string | null;
    title?: string | null;
    description?: string | null;
    imageUrl?: string | null;
    cardType?: string | null;
  }>;
};

type AggregateMedia = {
  type: 'image' | 'video';
  url: string;
  hlsUrl?: string | null;
  posterUrl?: string | null;
  durationMs?: number | null;
};

type AggregateLink = {
  shortUrl?: string;
  url: string;
  displayUrl: string | null;
  domain: string;
  title: string | null;
  description: string | null;
  imageUrl: string | null;
  cardType: string | null;
};

type RootSnapshot = {
  version: 1;
  xPostId: string;
  sourceUrl: string | null;
  authorName: string | null;
  authorHandle: string | null;
  authorAvatarUrl: string | null;
  sourceLanguage: string | null;
  publishedAt: string | null;
  text: string;
  truncated: boolean;
  originalLength: number;
  mediaItems: AggregateMedia[];
  links: AggregateLink[];
};

function safeMediaUrl(value: unknown) {
  if (typeof value !== 'string') return null;
  try {
    const parsed = new URL(value);
    return parsed.protocol === 'http:' || parsed.protocol === 'https:' ? parsed.toString() : null;
  } catch {
    return null;
  }
}

function aggregateMediaItems(value: unknown): AggregateMedia[] {
  const input = typeof value === 'string' ? json<unknown[]>(value, []) : Array.isArray(value) ? value : [];
  return input.slice(0, 8).flatMap((item): AggregateMedia[] => {
    if (!item || typeof item !== 'object') return [];
    const media = item as Record<string, unknown>;
    const url = safeMediaUrl(media.url);
    if (!url) return [];
    if (media.type !== 'video') return [{ type: 'image', url }];
    return [{
      type: 'video',
      url,
      hlsUrl: safeMediaUrl(media.hlsUrl),
      posterUrl: safeMediaUrl(media.posterUrl),
      durationMs: typeof media.durationMs === 'number' && Number.isFinite(media.durationMs) ? Math.max(0, Math.min(86_400_000, Math.round(media.durationMs))) : null,
    }];
  });
}

function optionalString(value: unknown, maxLength: number) {
  if (typeof value !== 'string') return null;
  const trimmed = value.trim();
  return trimmed ? [...trimmed].slice(0, maxLength).join('') : null;
}

function aggregateLinks(value: unknown): AggregateLink[] {
  if (!Array.isArray(value)) return [];
  return value.slice(0, 4).flatMap((item): AggregateLink[] => {
    if (!item || typeof item !== 'object') return [];
    const link = item as Record<string, unknown>;
    const url = safeMediaUrl(link.url);
    if (!url) return [];
    let domain = optionalString(link.domain, 255);
    if (!domain) {
      try { domain = new URL(url).hostname; } catch { domain = ''; }
    }
    return [{
      url,
      ...(typeof link.shortUrl==='string'&&isPublicShortLink(link.shortUrl)?{shortUrl:link.shortUrl}:{}),
      displayUrl: optionalString(link.displayUrl, 256),
      domain: domain || '',
      title: optionalString(link.title, 300),
      description: optionalString(link.description, 1_000),
      imageUrl: safeMediaUrl(link.imageUrl),
      cardType: optionalString(link.cardType, 64),
    }];
  });
}

function normalizedRootSnapshot(input: QuoteSnapshot, xPostId: string): RootSnapshot {
  const text = typeof input.text === 'string' ? [...input.text].slice(0, 16_384).join('') : '';
  const originalLength = typeof input.originalLength === 'number' && Number.isFinite(input.originalLength)
    ? Math.max([...text].length, Math.round(input.originalLength))
    : [...text].length;
  return {
    version: 1,
    xPostId,
    sourceUrl: safeMediaUrl(input.sourceUrl) || `https://x.com/i/web/status/${xPostId}`,
    authorName: optionalString(input.authorName, 200),
    authorHandle: optionalString(input.authorHandle, 64),
    authorAvatarUrl: safeMediaUrl(input.authorAvatarUrl),
    sourceLanguage: optionalString(input.sourceLanguage, 16),
    publishedAt: optionalString(input.publishedAt, 64),
    text,
    truncated: input.truncated === true || originalLength > [...text].length,
    originalLength,
    mediaItems: aggregateMediaItems(input.mediaItems),
    links: aggregateLinks(input.links),
  };
}

function parsedRootSnapshot(value: string | null | undefined, xPostId: string) {
  const input = json<QuoteSnapshot | null>(value, null);
  return input ? normalizedRootSnapshot(input, xPostId) : null;
}

function mergeRootSnapshots(existing: RootSnapshot | null, incoming: RootSnapshot, preferIncoming = false): RootSnapshot {
  if (!existing) return incoming;
  const useIncomingText = [...incoming.text].length > [...existing.text].length || (preferIncoming && incoming.text.length > 0 && !incoming.truncated && existing.truncated);
  const links = [...existing.links];
  for (const link of incoming.links) {
    const index = links.findIndex((item) => item.url === link.url);
    if (index < 0) { if (links.length < 4) links.push(link); continue; }
    const previous = links[index];
    links[index] = {
      url: link.url,
      ...((link.shortUrl||previous.shortUrl)?{shortUrl:link.shortUrl||previous.shortUrl}:{}),
      displayUrl: link.displayUrl || previous.displayUrl,
      domain: link.domain || previous.domain,
      title: link.title || previous.title,
      description: link.description || previous.description,
      imageUrl: link.imageUrl || previous.imageUrl,
      cardType: link.cardType || previous.cardType,
    };
  }
  if (preferIncoming) return {
    ...existing,
    ...incoming,
    text: useIncomingText ? incoming.text : existing.text,
    truncated: useIncomingText ? incoming.truncated : existing.truncated,
    originalLength: useIncomingText ? incoming.originalLength : existing.originalLength,
    sourceUrl: incoming.sourceUrl || existing.sourceUrl,
    authorName: incoming.authorName || existing.authorName,
    authorHandle: incoming.authorHandle || existing.authorHandle,
    authorAvatarUrl: incoming.authorAvatarUrl || existing.authorAvatarUrl,
    sourceLanguage: incoming.sourceLanguage || existing.sourceLanguage,
    publishedAt: incoming.publishedAt || existing.publishedAt,
    mediaItems: incoming.mediaItems.length > 0 ? incoming.mediaItems : existing.mediaItems,
    links,
  };
  return {
    ...existing,
    sourceUrl: incoming.sourceUrl || existing.sourceUrl,
    authorName: incoming.authorName || existing.authorName,
    authorHandle: incoming.authorHandle || existing.authorHandle,
    authorAvatarUrl: incoming.authorAvatarUrl || existing.authorAvatarUrl,
    sourceLanguage: incoming.sourceLanguage || existing.sourceLanguage,
    publishedAt: incoming.publishedAt || existing.publishedAt,
    text: useIncomingText ? incoming.text : existing.text,
    truncated: useIncomingText ? incoming.truncated : existing.truncated,
    originalLength: useIncomingText ? incoming.originalLength : existing.originalLength,
    mediaItems: incoming.mediaItems.length > 0 ? incoming.mediaItems : existing.mediaItems,
    links,
  };
}

function snapshotFromQuote(quote: QuoteSnapshot | null | undefined, xPostId: string) {
  if (!quote || quote.xPostId !== xPostId) return null;
  const root = normalizedRootSnapshot(quote, xPostId);
  const summary = [...root.text].slice(0, 280).join('');
  if (!root.authorName && !root.authorHandle && !summary && !root.sourceUrl && root.mediaItems.length === 0 && root.links.length === 0) return null;
  return {
    authorName: root.authorName,
    authorHandle: root.authorHandle,
    authorAvatarUrl: root.authorAvatarUrl,
    publishedAt: root.publishedAt,
    summary,
    sourceUrl: root.sourceUrl,
    mediaJson: JSON.stringify(root.mediaItems),
    rootSnapshotJson: JSON.stringify(root),
  };
}

type SnapshotPost = {
    authorName: string | null; authorHandle: string | null; authorAvatarUrl: string | null; sourceLanguage: string | null; publishedAt: string | null; sourceUrl: string | null; bodyRichJson: string; mediaJson: string;
  };
const snapshotFields = `author_name AS authorName,author_handle AS authorHandle,author_avatar_url AS authorAvatarUrl,source_language AS sourceLanguage,published_at AS publishedAt,source_url AS sourceUrl,body_rich_json AS bodyRichJson,media_json AS mediaJson`;
function snapshotFromPost(xPostId: string) {
  const row=db.prepare(`SELECT ${snapshotFields} FROM posts WHERE x_post_id=?`).get(xPostId) as SnapshotPost|undefined;
  return row ? snapshotFromRow(xPostId,row) : null;
}
function snapshotFromRow(xPostId:string,row:SnapshotPost) {
  const body = json<{ text?: string; truncated?: boolean; originalLength?: number; links?: QuoteSnapshot['links'] }>(row.bodyRichJson, {});
  const root = normalizedRootSnapshot({
    xPostId,
    sourceUrl: row.sourceUrl,
    authorName: row.authorName,
    authorHandle: row.authorHandle,
    authorAvatarUrl: row.authorAvatarUrl,
    sourceLanguage: row.sourceLanguage,
    publishedAt: row.publishedAt,
    text: body.text,
    truncated: body.truncated,
    originalLength: body.originalLength,
    mediaItems: json<QuoteSnapshot['mediaItems']>(row.mediaJson, []),
    links: body.links,
  }, xPostId);
  return {
    authorName: root.authorName,
    authorHandle: root.authorHandle,
    authorAvatarUrl: root.authorAvatarUrl,
    publishedAt: root.publishedAt,
    summary: [...root.text].slice(0, 280).join(''),
    sourceUrl: root.sourceUrl,
    mediaJson: JSON.stringify(root.mediaItems),
    rootSnapshotJson: JSON.stringify(root),
  };
}

export function rememberFollowUp(input: {
  xPostId:string; quotedXPostId?:string|null; replyToXPostId?:string|null;
  quotePost?:QuoteSnapshot|null; category?:string|null; firstSourceId?:number|null;
  publishedAt?:string|null; collectedAt?:string|null; contextOnly?:boolean;
}) {
  if(input.contextOnly)return;
  const key=aggregateKeyFor(input.quotedXPostId,input.replyToXPostId,input.xPostId);
  if(!key)return;
  const saved=db.prepare('SELECT root_snapshot_json AS snapshot,deleted FROM post_reference_snapshots WHERE x_post_id=?').get(key) as {snapshot:string|null;deleted:number}|undefined;
  if(saved?.deleted)return;
  const actual=snapshotFromPost(key),incoming=actual||snapshotFromQuote(input.quotePost,key);
  if(!incoming)return;
  const merged=mergeRootSnapshots(parsedRootSnapshot(saved?.snapshot,key),parsedRootSnapshot(incoming.rootSnapshotJson,key)!,Boolean(actual));
  db.prepare(`INSERT INTO post_reference_snapshots(x_post_id,root_snapshot_json,updated_at) VALUES(?,?,?)
    ON CONFLICT(x_post_id) DO UPDATE SET root_snapshot_json=excluded.root_snapshot_json,updated_at=excluded.updated_at`).run(key,JSON.stringify(merged),nowIso());
}

export function rememberFollowUpByXPostId(xPostId:string) {
  const row=db.prepare('SELECT x_post_id AS xPostId,quoted_x_post_id AS quotedXPostId,reply_to_x_post_id AS replyToXPostId,quote_post_json AS quotePostJson,context_only AS contextOnly FROM posts WHERE x_post_id=?').get(xPostId) as {xPostId:string;quotedXPostId:string|null;replyToXPostId:string|null;quotePostJson:string|null;contextOnly:number}|undefined;
  if(row)rememberFollowUp({...row,contextOnly:row.contextOnly===1,quotePost:json<QuoteSnapshot|null>(row.quotePostJson,null)});
}

export function upgradeAggregateHeader(xPostId:string) {
  const snapshot=snapshotFromPost(xPostId);if(!snapshot)return;
  const saved=db.prepare('SELECT root_snapshot_json AS snapshot FROM post_reference_snapshots WHERE x_post_id=?').get(xPostId) as {snapshot:string|null}|undefined;
  const merged=mergeRootSnapshots(parsedRootSnapshot(saved?.snapshot,xPostId),parsedRootSnapshot(snapshot.rootSnapshotJson,xPostId)!,true);
  db.prepare(`INSERT INTO post_reference_snapshots(x_post_id,root_snapshot_json,updated_at) VALUES(?,?,?)
    ON CONFLICT(x_post_id) DO UPDATE SET root_snapshot_json=excluded.root_snapshot_json,deleted=0,updated_at=excluded.updated_at`).run(xPostId,JSON.stringify(merged),nowIso());
}

// Resolve canonical posts and embedded snapshots in two bounded lookups.
function aggregateSnapshots(keys:readonly string[]) {
  const ids=keys.map(()=>'?').join(',');
  const snapshots=db.prepare(`SELECT x_post_id AS key,root_snapshot_json AS snapshot,legacy_json AS legacy,deleted
    FROM post_reference_snapshots WHERE x_post_id IN (${ids})`).all(...keys) as
    {key:string;snapshot:string|null;legacy:string|null;deleted:number}[];
  const posts=db.prepare(`SELECT x_post_id AS key,extractor_version<>'quoted-snapshot' AS fetched,${snapshotFields}
    FROM posts WHERE x_post_id IN (${ids})`).all(...keys) as (SnapshotPost & {key:string;fetched:number})[];
  const savedById=new Map(snapshots.map(s=>[s.key,s]));
  const actualById=new Map(posts.map(p=>[p.key,p]));
  return new Map(keys.map(key=>{
    const actual=actualById.get(key);
    return [key,{root:resolveSnapshot(key,savedById.get(key),actual),fetched:Boolean(actual?.fetched)}];
  }));
}

export function getAggregateSnapshot(xPostId:string):RootSnapshot|null {
  return isXPostId(xPostId)?aggregateSnapshots([xPostId]).get(xPostId)!.root:null;
}

function resolveSnapshot(xPostId:string,saved:{snapshot:string|null;legacy:string|null;deleted:number}|undefined,row?:SnapshotPost) {
  if(saved?.deleted)return null;
  const legacy=json<Record<string,unknown>>(saved?.legacy,{});
  const reference=parsedRootSnapshot(saved?.snapshot,xPostId)||normalizedRootSnapshot({xPostId,
    authorName:legacy.author_name as string,authorHandle:legacy.author_handle as string,authorAvatarUrl:legacy.author_avatar_url as string,
    publishedAt:legacy.published_at as string,sourceUrl:legacy.source_url as string,text:legacy.summary as string,mediaItems:json(legacy.media_json as string,[])},xPostId);
  const actual=row?snapshotFromRow(xPostId,row):null;
  return actual?mergeRootSnapshots(reference,parsedRootSnapshot(actual.rootSnapshotJson,xPostId)!,true):reference;
}

export function getAggregate(xPostId:string,options:{counts?:boolean;topic?:boolean}={}) {
  return getAggregates([xPostId],options)[0]??null;
}

export function getAggregates(ids:readonly string[],{counts=true,topic=false}:{counts?:boolean;topic?:boolean}={}) {
  const keys=ids.filter(isXPostId);
  if(!keys.length)return [];
  refreshReaderTrees(db);
  const rows=db.prepare(`SELECT e.x_post_id AS key,e.member_count AS memberCount,e.activity_at AS lastQuotedAt,e.member_revision AS memberRevision,
    r.id AS localPostId,r.category,r.quality_score AS qualityScore,r.first_source_id AS firstSourceId,s.name AS sourceName,
    r.context_only AS rootContextOnly,r.is_read AS rootIsRead,r.is_favorite AS favorite,r.favorite_kind AS favoriteKind,r.source_language AS sourceLanguage,r.post_translation AS translation,
    CASE WHEN r.post_translation IS NOT NULL THEN r.body_rich_json END AS bodyRichJson,
    CASE WHEN r.post_translation IS NOT NULL AND json_valid(r.feature) THEN json_extract(r.feature,'$.translationOffset') END AS translationOffset,
    CASE WHEN r.post_translation IS NOT NULL THEN COALESCE(CASE WHEN json_valid(r.feature) THEN json_extract(r.feature,'$.translationTarget') END,'zh') END AS translationTarget,
    r.translation_status AS translationStatus,r.translation_manual AS translationManual,r.translation_error AS translationError,r.translation_skip_reason AS translationSkipReason,
    ${counts?'(SELECT count(*) FROM reader_entries c JOIN posts p ON p.id=c.root_post_id WHERE c.parent_x_post_id=e.x_post_id AND c.self_eligible=1 AND p.is_read=0)':'0'} AS unreadCount
    FROM reader_entries e LEFT JOIN posts r ON r.id=e.root_post_id LEFT JOIN crawl_sources s ON s.id=r.first_source_id
    WHERE e.x_post_id IN (${keys.map(()=>'?').join(',')}) AND (e.kind='group' OR ?)`).all(...keys,Number(topic)) as Record<string,unknown>[];
  const byId=new Map(rows.map(row=>[String(row.key),row]));
  const snapshots=aggregateSnapshots(keys);
  return keys.filter(key=>topic||byId.has(key)).map(key=>{
    const {root,fetched}=snapshots.get(key)!;
    return aggregateHeader(key,byId.get(key)??{},root,fetched);
  });
}

function aggregateHeader(xPostId:string,details:Record<string,unknown>,snapshot:RootSnapshot|null,fetched:boolean) {
  const view=translationView({xPostId,bodyRichJson:details.bodyRichJson,postTranslation:details.translation,translationOffset:details.translationOffset,translationTarget:details.translationTarget});
  const root=snapshot||normalizedRootSnapshot({xPostId},xPostId),media=root.mediaItems;
  const rootUnread=details.localPostId!=null&&details.rootIsRead===0;
  return {xPostId,authorName:root.authorName,authorHandle:root.authorHandle,avatarAvailable:root.authorAvatarUrl?1:0,
    publishedAt:root.publishedAt,summary:[...root.text].slice(0,280).join(''),text:root.text,contentTruncated:root.truncated,originalLength:root.originalLength,
    sourceLanguage:details.sourceLanguage||root.sourceLanguage,translation:view.postTranslation??details.translation,translationTarget:details.translationTarget,translationCursor:view.translationCursor,translationStatus:details.translationStatus,translationManual:details.translationManual===1,
    translationError:details.translationError,translationSkipReason:details.translationSkipReason,favorite:details.favorite===1,favoriteKind:details.favoriteKind,sourceUrl:root.sourceUrl,
    mediaCount:media.length,mediaTypes:media.map(item=>item.type),mediaVideoUrls:media.map(item=>item.type==='video'?item.url:null),mediaVideoHlsUrls:media.map(item=>item.type==='video'?item.hlsUrl||null:null),
    links:root.links.map((link,index)=>({...link,imageUrl:link.imageUrl?`/api/aggregate-posts/${xPostId}/links/${index}/image`:undefined})),
    fetched,category:details.category??'未分类',firstSourceId:details.firstSourceId,sourceName:details.sourceName,
    lastQuotedAt:details.lastQuotedAt,memberCount:Number(details.memberCount),unreadCount:Number(details.unreadCount),qualityScore:details.qualityScore,localPostId:details.localPostId,
    rootUnread,rootParticipates:details.localPostId!=null&&details.rootContextOnly===0,entryUnread:Number(details.unreadCount)>0||(details.rootContextOnly===0&&rootUnread),memberRevision:Number(details.memberRevision)};
}
// Score the complete card by its indexed membership, before any list filters or pagination.
export function aggregateGroupQualityScores(keys: readonly string[]) {
  if (!keys.length) return new Map<string, number | null>();
  const rows = db.prepare(`SELECT e.x_post_id AS key,
    NULLIF(MAX(COALESCE(r.quality_score,-1),COALESCE(MAX(p.quality_score),-1)),-1) AS score
    FROM reader_entries e
    LEFT JOIN posts r ON r.id=e.root_post_id
    LEFT JOIN reader_entries m ON m.parent_x_post_id=e.x_post_id AND m.self_eligible=1
    LEFT JOIN posts p ON p.id=m.root_post_id
    WHERE e.x_post_id IN (${keys.map(() => '?').join(',')})
    GROUP BY e.x_post_id`).all(...keys) as Array<{key: string; score: number | null}>;
  return new Map(rows.map(({key, score}) => [key, score]));
}

export function recomputeAggregate(xPostId:string) {
  const group=getAggregate(xPostId);
  return group?{xPostId,memberCount:group.memberCount,memberRevision:group.memberRevision,unreadCount:group.unreadCount,qualityScore:group.qualityScore,rootUnread:group.rootUnread,rootParticipates:group.rootParticipates,deleted:false}:{xPostId,memberCount:0,unreadCount:0,qualityScore:null,rootUnread:false,deleted:true};
}

export type AggregateMemberFilters=TimelineFilter;
export function aggregateMemberFilterPlan(query:AggregateMemberFilters,alias='p') {
  const content=contentFilter(alias,query),clauses=[`${alias}.context_only=0`,content.sql],values=[...content.values];
  if(query.unread)clauses.push(`${alias}.is_read=0`);
  if(query.search){clauses.push(`(instr(lower(COALESCE(${alias}.author_name,'')),lower(?))>0 OR instr(lower(COALESCE(${alias}.author_handle,'')),lower(?))>0 OR instr(lower(CASE WHEN json_valid(${alias}.body_rich_json) THEN COALESCE(json_extract(${alias}.body_rich_json,'$.text'),'') ELSE '' END),lower(?))>0 OR instr(lower(COALESCE(${alias}.post_translation,'')),lower(?))>0)`);values.push(...Array<string>(4).fill(query.search));}
  return {clauses,values};
}
export function listAggregateMembers(xPostId:string,limit:number,cursor:{sortTime:string;id:number}|null,filters:AggregateMemberFilters={}) {
  if(!isXPostId(xPostId))return null;
  refreshReaderTrees(db);
  const plan=aggregateMemberFilterPlan(filters);
  const baseClauses=[...plan.clauses,`p.id IN (SELECT root_post_id FROM reader_entries WHERE parent_x_post_id=? AND self_eligible=1)`];
  const baseValues=[...plan.values,xPostId];
  if(filters.dateCutoff){baseClauses.push('EXISTS(SELECT 1 FROM reader_entries e WHERE e.x_post_id=? AND e.activity_at>=?)');baseValues.push(xPostId,filters.dateCutoff);}
  const clauses=[...baseClauses],values=[...baseValues];
  if(cursor){clauses.push('(COALESCE(p.published_at,p.collected_at)<? OR (COALESCE(p.published_at,p.collected_at)=? AND p.id<?))');values.push(cursor.sortTime,cursor.sortTime,cursor.id);}
  return {clauses,values,baseClauses,baseValues,repaired:false};
}
// Drive from the requested cards, then look up each eligible post by id.
// A global unread/score scan for each card is very expensive on large archives.
export function matchingMembers(keys:readonly string[],filters:AggregateMemberFilters) {
  const {clauses,values}=aggregateMemberFilterPlan(filters);
  if(filters.dateCutoff){clauses.push('g.activity_at>=?');values.push(filters.dateCutoff);}
  return {
    sql:`SELECT g.x_post_id AS card,c.x_post_id AS key,p.id,p.is_read AS isRead
      FROM json_each(?) k CROSS JOIN reader_entries g ON g.x_post_id=k.value
      CROSS JOIN reader_entries c INDEXED BY idx_reader_members ON c.parent_x_post_id=g.x_post_id AND c.self_eligible=1
      CROSS JOIN posts p NOT INDEXED ON p.id=c.root_post_id WHERE ${clauses.join(' AND ')}`,
    values:[JSON.stringify(keys),...values],
  };
}

export function aggregateCountsByKey(keys:readonly string[],filters:AggregateMemberFilters) {
  const plan=matchingMembers(keys,filters),root=rootFilter(filters,false);
  const rows=db.prepare(`WITH matched AS (${plan.sql}),
    totals AS (SELECT card,count(*) AS n,sum(isRead=0) AS unread FROM matched GROUP BY card)
    SELECT e.x_post_id AS key,COALESCE(t.n,0) AS matchedCount,COALESCE(t.unread,0) AS matchedUnreadCount,
      CASE WHEN ${root.sql} THEN 1 ELSE 0 END AS rootMatches,r.is_read AS isRead
    FROM ${entryFrom} LEFT JOIN totals t ON t.card=e.x_post_id
    WHERE e.x_post_id IN (${keys.map(()=>'?').join(',')})`).all(...plan.values,...root.values,...keys) as
    {key:string;matchedCount:number;matchedUnreadCount:number;rootMatches:number;isRead:number|null}[];
  const byKey=new Map(rows.map(row=>[row.key,row]));
  return new Map(keys.map(key=>{
    const row=byKey.get(key),rootMatches=Boolean(row?.rootMatches),matchedUnreadCount=row?.matchedUnreadCount??0;
    return [key,{matchedCount:row?.matchedCount??0,matchedUnreadCount,rootMatches,dateCutoff:filters.dateCutoff??null,
      entryUnread:matchedUnreadCount>0||(rootMatches&&row?.isRead===0)}];
  }));
}

export function aggregateMatchingCounts(xPostId:string,filters:AggregateMemberFilters) {
  refreshReaderTrees(db);
  return aggregateCountsByKey([xPostId],filters).get(xPostId)!;
}

export function aggregateReadScope(xPostId:string,filters:AggregateMemberFilters) {
  const member=listAggregateMembers(xPostId,1,null,filters)!,root=rootFilter(filters);
  return db.prepare(`SELECT p.id,p.is_read AS isRead,0 AS isRoot FROM posts p NOT INDEXED WHERE ${member.baseClauses.join(' AND ')}
    UNION SELECT r.id,r.is_read,1 FROM ${entryFrom} WHERE e.x_post_id=? AND e.kind='group' AND ${root.sql}
    ORDER BY id LIMIT 5001`).all(...member.baseValues,xPostId,...root.values) as Array<{id:number;isRead:number;isRoot:number}>;
}

export function markAggregateRead(xPostId:string,isRead:boolean,filters:AggregateMemberFilters,ids?:number[]) {
  return immediate(()=>{
    refreshReaderTrees(db);
    const values=ids??aggregateReadScope(xPostId,filters).map(row=>row.id);
    if(values.length>5000)throw new Error('标记范围超过 5000 条');
    const where=values.length?`p.id IN (${values.map(()=>'?').join(',')})`:'0';
    const targets=db.prepare(`SELECT p.id,p.x_post_id AS selfId,e.parent_x_post_id AS parent,e.self_eligible AS eligible,e.kind FROM posts p JOIN reader_entries e ON e.root_post_id=p.id WHERE ${where} ORDER BY p.id`).all(...values) as {id:number;selfId:string;parent:string|null;eligible:number;kind:string}[];
    const stamp=nowIso(),value=isRead?1:0;
    const result=db.prepare(`UPDATE posts SET is_read=?,read_at=CASE WHEN ?=1 THEN COALESCE(read_at,?) ELSE NULL END,updated_at=? WHERE is_read<>? AND id IN (SELECT p.id FROM posts p WHERE ${where})`).run(value,value,stamp,stamp,value,...values);
    const keys=[...new Set([xPostId,...targets.flatMap(row=>[...(row.kind==='group'?[row.selfId]:[]),...(row.eligible&&row.parent?[row.parent]:[])])])];
    const groups=keys.map(key=>({...recomputeAggregate(key),...aggregateMatchingCounts(key,filters)}));
    return {changed:Number(result.changes),isRead,aggregate:groups[0],ids:targets.map(row=>row.id),unreadIds:isRead?[]:targets.map(row=>row.id),memberships:targets.map(row=>({id:row.id,xPostId:row.eligible?row.parent:null})),groups};
  });
}
