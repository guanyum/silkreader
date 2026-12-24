import type { DatabaseSync } from 'node:sqlite';

export function postSearchPredicate() {
  return `(instr(lower(COALESCE(p.author_name,'')),lower(?))>0 OR instr(lower(COALESCE(p.author_handle,'')),lower(?))>0 OR instr(lower(CASE WHEN json_valid(p.body_rich_json) THEN COALESCE(json_extract(p.body_rich_json,'$.text'),'') ELSE '' END),lower(?))>0 OR instr(lower(COALESCE(p.post_translation,'')),lower(?))>0)`;
}

// Store the exact existing SQLite expressions in a covering index. This avoids
// parsing wide JSON/full rows on every count and page without changing matching.
export const readerSearchIndexSql = `CREATE INDEX IF NOT EXISTS idx_posts_reader_search ON posts(
  context_only,COALESCE(published_at,collected_at) DESC,id DESC,
  lower(COALESCE(author_name,'')),lower(COALESCE(author_handle,'')),
  lower(CASE WHEN json_valid(body_rich_json) THEN COALESCE(json_extract(body_rich_json,'$.text'),'') ELSE '' END),
  lower(COALESCE(post_translation,'')),is_read,category,quality_score,source_ids_json
)`;
export function searchMatchSql(from: string, where: string) {
  return `FROM ${from} WHERE ${where} AND ${postSearchPredicate()}`;
}

type Cursor = { sortTime: string; id: number; qualityScore?: number };
type Options = {
  from: string; where: string; values: Array<string|number|null>; search: string;
  orderTime: string; unread: boolean; qualityMode: boolean; qualityRange?: [number,number];
  qualityStats: boolean; cursor: Cursor|null; limit: number;
};
export function searchTimeline(db: DatabaseSync, options: Options) {
  const {from,where,values,search,orderTime,unread,qualityMode,qualityRange,qualityStats,cursor,limit}=options;
  const filtered=qualityRange?'quality_score BETWEEN ? AND ?':'1=1';
  const args:Array<string|number|null>=[...values,search,search,search,search,...(qualityRange??[])];
  let after='1=1';
  if(cursor){
    if(qualityMode){after='(COALESCE(quality_score,-1) < ? OR (COALESCE(quality_score,-1) = ? AND (sort_time < ? OR (sort_time = ? AND id < ?))))';args.push(cursor.qualityScore!,cursor.qualityScore!,cursor.sortTime,cursor.sortTime,cursor.id);}
    else{after='(sort_time < ? OR (sort_time = ? AND id < ?))';args.push(cursor.sortTime,cursor.sortTime,cursor.id);}
  }
  args.push(limit+1);
  // Keep only matching metadata in the temporary CTE, not full post payloads.
  // Counts, histogram and page IDs consume the same body scan and snapshot.
  const sql=`WITH matches AS MATERIALIZED (
    SELECT p.id,p.is_read,p.quality_score,${orderTime} AS sort_time ${searchMatchSql(from,where)}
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
