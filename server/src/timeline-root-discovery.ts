import type { DatabaseSync } from 'node:sqlite';
import { setImmediate as yieldToReader } from 'node:timers/promises';

type Entry = { id:string; rootId:number|null; kind:string; activityAt:string };
export const ROOT_SCAN_BATCH = 512;
// Limit the index walk BEFORE looking up roots/jobs. A global join with LIMIT
// can still scan every group (and every job) when few roots need fetching.
export function createTimelineRootDiscovery(db:DatabaseSync) {
  let cursor:Entry|undefined;
  let running=false;
  const page=(after?:Entry)=>db.prepare(`SELECT x_post_id AS id,root_post_id AS rootId,kind,activity_at AS activityAt
    FROM timeline_entries INDEXED BY idx_timeline_time
    WHERE kind<>'hidden' AND activity_at IS NOT NULL ${after?'AND (activity_at,x_post_id)<(?,?)':''}
    ORDER BY activity_at DESC,x_post_id DESC LIMIT ${ROOT_SCAN_BATCH}`).all(...(after?[after.activityAt,after.id]:[])) as Entry[];
  const root=db.prepare('SELECT extractor_version AS extractorVersion,context_only AS contextOnly FROM posts WHERE id=?');
  const job=db.prepare('SELECT status,updated_at AS updatedAt FROM post_fetch_jobs WHERE x_post_id=?');
  return async (retryBefore:string,active:()=>boolean=()=>true):Promise<string[]>=>{
    if(running||!active())return [];
    running=true;
    try {
      let rows=page(cursor);
      if(!rows.length&&cursor){cursor=undefined;rows=page();}
      const ids=new Set<string>(),contexts:string[]=[];
      const consider=(id:string)=>{
        const pending=job.get(id) as {status:string;updatedAt:string}|undefined;
        if(!pending||(pending.status==='failed'&&Number.isFinite(Date.parse(pending.updatedAt))&&pending.updatedAt<retryBefore))ids.add(id);
      };
      for(let i=0;i<rows.length;i++){
        // Yield between small batches, including when every candidate is skipped.
        if(i%8===0){await yieldToReader();if(!active())break;}
        const entry=rows[i];cursor=entry;
        if(entry.kind!=='group')continue;
        const existing=entry.rootId===null?undefined:root.get(entry.rootId);
        if(!existing||existing.extractorVersion==='quoted-snapshot')consider(entry.id);
        else if(existing.contextOnly)contexts.push(entry.id);
        if(ids.size===20)break;
      }
      // A bundled context parent may have a successful job of its own even
      // though a higher reply was missed. Reuse the same bounded scan.
      if(contexts.length&&ids.size<20&&active()){
        for(const id of missingPostReferences(db,contexts).ids){
          consider(id);
          if(ids.size===20)break;
        }
      }
      if(rows.length<ROOT_SCAN_BATCH&&cursor===rows.at(-1))cursor=undefined;
      return [...ids];
    } finally {running=false;}
  };
}

const incomplete=`(p.extractor_version='quoted-snapshot' OR
  CASE WHEN json_valid(p.raw_capture_json) THEN json_extract(p.raw_capture_json,'$.extractionMethod') IS 'repost_original' ELSE 0 END)`;

type ReferenceRow = { id:string; reply:string|null; quote:string|null };
type MissingReferences = { ids:string[]; parent:string|null };

function findMissingReferences(db:DatabaseSync,keys:string[]):MissingReferences {
  // Drive both lookups from the small input. With ANALYZE statistics SQLite
  // could otherwise choose a scan of posts for the quote branch of a UNION.
  // UNION bounds cycles. Only complete replies become ancestors, never quotes.
  const rows=db.prepare(`WITH RECURSIVE chain(id,reply,quote) AS (
      SELECT p.x_post_id,p.reply_to_x_post_id,p.quoted_x_post_id
      FROM json_each(?) j CROSS JOIN posts p ON p.x_post_id=j.value
      UNION
      SELECT p.x_post_id,p.reply_to_x_post_id,p.quoted_x_post_id
      FROM chain c CROSS JOIN posts p ON p.x_post_id=c.reply
      WHERE NOT ${incomplete}
    ) SELECT id,reply,quote FROM chain`).all(JSON.stringify(keys)) as ReferenceRow[];

  const targets=new Map<string,'reply'|'quote'>();
  const validId=/^\d{1,30}$/;
  for(const {id,reply,quote} of rows){
    if(reply && reply!==id && validId.test(reply))targets.set(reply,'reply');
    if(quote && quote!==id && validId.test(quote) && !targets.has(quote))targets.set(quote,'quote');
  }
  if(!targets.size)return {ids:[],parent:null};

  const missing=db.prepare(`SELECT j.value AS id FROM json_each(?) j
    LEFT JOIN posts p ON p.x_post_id=j.value
    WHERE p.id IS NULL OR ${incomplete}`).all(JSON.stringify([...targets.keys()])) as {id:string}[];
  const replies:string[]=[],quotes:string[]=[];
  for(const {id} of missing){
    if(targets.get(id)==='reply')replies.push(id);
    else quotes.push(id);
  }
  // X IDs are decimal strings. Preserve the previous binary text order.
  replies.sort();
  quotes.sort();
  return {ids:replies.concat(quotes),parent:replies[0]??null};
}

export function missingPostReferences(db:DatabaseSync,keys:string[]):MissingReferences {
  if(!keys.length)return {ids:[],parent:null};
  // Ingest already holds a transaction. Background discovery needs its own
  // read snapshot so a concurrent capture cannot change the second lookup.
  if(db.isTransaction)return findMissingReferences(db,keys);
  db.exec('BEGIN DEFERRED');
  try {
    const refs=findMissingReferences(db,keys);
    db.exec('COMMIT');
    return refs;
  } catch(error) {
    if(db.isTransaction)db.exec('ROLLBACK');
    throw error;
  }
}
