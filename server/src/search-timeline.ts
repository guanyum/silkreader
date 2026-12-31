import type { DatabaseSync } from 'node:sqlite';
import { searchFields, searchIndexReady } from './reader-search-index.ts';
import { shortKeyword } from '../shared/reader-search.ts';

// Search the unified directory, including authors observed outside manual subscriptions.
// Pending YouTube handles have no stable channel to filter on yet.
export function suggestAuthors(db: DatabaseSync, input: string) {
  const query = input.trim().replace(/^@/, '').trim();
  if (!query) return [];
  return db.prepare(`
    WITH directory AS (
      SELECT id,platform,external_id,identifier,avatar_url,
        CASE WHEN platform='youtube' AND (name IS NULL OR trim(name)='' OR name=external_id)
          THEN COALESCE((SELECT trim(p.author_name) FROM youtube_videos v JOIN posts p ON p.id=v.post_id
            WHERE v.channel_id=u.external_id AND trim(p.author_name)<>'' AND trim(p.author_name)<>u.external_id
            ORDER BY v.post_id DESC LIMIT 1),identifier,external_id)
          ELSE COALESCE(NULLIF(name,''),identifier,external_id) END AS name
      FROM subscriptions u
    ), matches AS MATERIALIZED (
      SELECT u.* FROM directory u
      WHERE u.external_id IS NOT NULL AND
        (instr(lower(u.name),lower($q))>0 OR instr(lower(u.identifier),lower($q))>0)
      ORDER BY CASE
        WHEN lower(u.name)=lower($q) OR lower(ltrim(u.identifier,'@'))=lower($q) THEN 0
        WHEN instr(lower(u.name),lower($q))=1 OR instr(lower(ltrim(u.identifier,'@')),lower($q))=1 THEN 1
        ELSE 2 END,
        EXISTS(SELECT 1 FROM crawl_sources s WHERE s.subscription_id=u.id AND s.enabled=1 AND s.deleted_at IS NULL) DESC,
        u.id DESC LIMIT 6
    )
    SELECT m.id,m.platform,m.name,m.identifier,
      CASE WHEN m.platform='x' THEN (
        SELECT '/api/posts/' || p.id || '/avatar?size=200' FROM posts p INDEXED BY idx_x_author_id
        WHERE p.x_author_id=m.external_id AND p.author_avatar_url IS NOT NULL AND p.author_avatar_url<>''
        ORDER BY p.published_at DESC LIMIT 1
      ) WHEN m.avatar_url IS NOT NULL THEN (
        SELECT '/api/' || CASE m.platform WHEN 'youtube' THEN 'youtube' ELSE 'podcast' END || '-sources/' || s.id || '/avatar'
        FROM crawl_sources s WHERE s.subscription_id=m.id AND s.deleted_at IS NULL LIMIT 1
      ) END AS avatarUrl
    FROM matches m
  `).all({ $q: query });
}

export function postSearchPredicate(contentOnly = false) {
  const fields = searchFields('p').slice(contentOnly ? 2 : 0);
  return '(' + fields.map(field => `instr(${field},lower(?))>0`).join(' OR ') + ')';
}

// Store the exact existing SQLite expressions in a covering index. This avoids
// parsing wide JSON/full rows on every count and page without changing matching.
export const readerSearchIndexSql = `CREATE INDEX IF NOT EXISTS idx_posts_reader_search ON posts(
  context_only,COALESCE(published_at,collected_at) DESC,id DESC,
  lower(COALESCE(author_name,'')),lower(COALESCE(author_handle,'')),
  lower(CASE WHEN json_valid(body_rich_json) THEN COALESCE(json_extract(body_rich_json,'$.text'),'') ELSE '' END),
  lower(COALESCE(post_translation,'')),is_read,category,quality_score,source_ids_json
)`;

type Cursor = { sortTime: string; id: number; qualityScore?: number };
type Options = {
  from: string; where: string; values: Array<string|number|null>; search: string; contentOnly?: boolean;
  orderTime: string; unread: boolean; qualityMode: boolean; qualityRange?: [number,number];
  timelineOrder?: boolean; favorites?: boolean; qualityStats: boolean; cursor: Cursor|null; limit: number;
};
// Bind a single quoted phrase, including operators and punctuation as literals.
// Select by rowid for sparse hits. For common words, seek in timeline order
// and stop at the lookahead row, without fetching every matching post.
function keywordPage(db: DatabaseSync, options: Options) {
  const {where, values, search, orderTime, qualityMode, qualityRange, cursor, limit, contentOnly} = options;
  const clauses = [where];
  const args = [...values];
  let from = options.from;
  if (!shortKeyword(search) && !search.includes('\0') && searchIndexReady(db)) {
    const fields = contentOnly ? '{body translation}' : '{name handle body translation}';
    const phrase = (options.favorites ? 'bookmark : "fav" ' : '') + fields + ' : "' + search.replaceAll('"', '""') + '"';
    const hits = 'SELECT rowid FROM reader_fts WHERE reader_fts MATCH lower(?)';
    const frequent = options.timelineOrder && !qualityMode &&
      db.prepare(hits + ' LIMIT 1 OFFSET 512').get(phrase);
    // Other scopes already have a narrower membership or author access path.
    if (options.timelineOrder) from = frequent ? 'posts p INDEXED BY idx_posts_reader_timeline' : 'posts p NOT INDEXED';
    // For a forced membership/time index, an id constraint can make SQLite
    // skip-scan every timestamp per match. Keep it as an integer membership test.
    const ordered = frequent || options.favorites;
    clauses.push(`${ordered ? '+' : ''}p.id IN (${hits})`);
    args.push(phrase);
  } else {
    clauses.push(postSearchPredicate(contentOnly));
    args.push(...Array(contentOnly ? 2 : 4).fill(search));
  }
  if (qualityRange) {
    clauses.push('p.quality_score BETWEEN ? AND ?');
    args.push(...qualityRange);
  }
  const score = 'COALESCE(p.quality_score,-1)';
  if (cursor) {
    if (qualityMode) {
      clauses.push(`(${score},${orderTime},p.id) < (?,?,?)`);
      args.push(cursor.qualityScore!,cursor.sortTime,cursor.id);
    } else {
      // The explicit bound also enables an SQLite expression-index range seek.
      clauses.push(`${orderTime}<=? AND (${orderTime},p.id) < (?,?)`);
      args.push(cursor.sortTime,cursor.sortTime,cursor.id);
    }
  }
  const order = (qualityMode ? score + ' DESC,' : '') + orderTime + ' DESC,p.id DESC';
  const rows = db.prepare(`SELECT p.id,p.is_read FROM ${from} WHERE ${clauses.join(' AND ')}
    ORDER BY ${order} LIMIT ?`).all(...args,limit+1) as {id:number;is_read:number}[];
  const complete = !cursor && rows.length <= limit;
  return {
    ids: rows.map(row => row.id),
    total: complete ? rows.length : undefined,
    unreadTotal: complete ? rows.filter(row => row.is_read===0).length : undefined,
    qualityStats: undefined, unscoredCount: undefined,
  };
}

export function searchTimeline(db: DatabaseSync, options: Options) {
  const {from,where,values,search,orderTime,unread,qualityMode,qualityRange,qualityStats,cursor,limit}=options;
  if (search && !qualityStats) return keywordPage(db, options);
  const filtered=qualityRange?'quality_score BETWEEN ? AND ?':'1=1';
  const predicate = search ? ' AND ' + postSearchPredicate(options.contentOnly) : '';
  const terms = search ? Array(options.contentOnly ? 2 : 4).fill(search) : [];
  const args:Array<string|number|null>=[...values,...terms,...(qualityRange??[])];
  let after='1=1';
  if(cursor){
    if(qualityMode){after='(COALESCE(quality_score,-1) < ? OR (COALESCE(quality_score,-1) = ? AND (sort_time < ? OR (sort_time = ? AND id < ?))))';args.push(cursor.qualityScore!,cursor.qualityScore!,cursor.sortTime,cursor.sortTime,cursor.id);}
    else{after='(sort_time < ? OR (sort_time = ? AND id < ?))';args.push(cursor.sortTime,cursor.sortTime,cursor.id);}
  }
  args.push(limit+1);
  // Keep only matching metadata in the temporary CTE, not full post payloads.
  // Counts, histogram and page IDs consume the same body scan and snapshot.
  const sql=`WITH matches AS MATERIALIZED (
    SELECT p.id,p.is_read,p.quality_score,${orderTime} AS sort_time FROM ${from} WHERE ${where}${predicate}
  ), filtered AS MATERIALIZED (SELECT * FROM matches WHERE ${filtered})
  SELECT (SELECT count(*) FROM filtered) AS total,
    (SELECT count(*) FROM filtered${unread?'':' WHERE is_read=0'}) AS unreadTotal,
    (SELECT json_group_array(id) FROM (SELECT id FROM filtered WHERE ${after} ORDER BY ${qualityMode?'COALESCE(quality_score,-1) DESC,':''}sort_time DESC,id DESC LIMIT ?)) AS ids
    ${qualityStats?`,(SELECT json_group_array(json_object('score',score,'count',n)) FROM (SELECT quality_score AS score,count(*) AS n FROM matches WHERE quality_score BETWEEN 0 AND 10 GROUP BY quality_score)) AS histogram,
    (SELECT count(*) FROM matches WHERE quality_score IS NULL) AS unscoredCount`:''}`;
  const row=db.prepare(sql).get(...args) as {total:number;unreadTotal:number;ids:string;histogram?:string;unscoredCount?:number};
  const counts=new Map((row.histogram?JSON.parse(row.histogram) as Array<{score:number;count:number}>:[]).map(item=>[item.score,item.count]));
  return {...row,ids:JSON.parse(row.ids) as number[],qualityStats:qualityStats?Array.from({length:11},(_,score)=>({score,count:counts.get(score)??0})):undefined};
}
