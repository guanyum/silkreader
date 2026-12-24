import { mediaTypes, parseContentFilter, selectedChannels, selectedMedia, type ReaderContentFilter } from '../shared/reader-content-filter.ts';
import { videoPredicate } from './post-media.ts';
import { refreshReaderTrees } from './reader-tree-index.ts';
import { createHash } from 'node:crypto';
import type { DatabaseSync } from 'node:sqlite';

export type Bind = string | number;
export type Plan = { sql:string; values:Bind[] };
export type TimelineFilter = ReaderContentFilter & { category?:string; sourceIds?:number[]; qualityMin?:number; qualityMax?:number; unread?:boolean; search?:string; dateCutoff?:string };
const rootsFrom=(table:string)=>`${table} e LEFT JOIN posts r INDEXED BY idx_posts_timeline_filter ON r.id=e.root_post_id`;
const membersFrom=(table:string)=>`${table} c JOIN posts m INDEXED BY idx_posts_timeline_filter ON m.id=c.root_post_id`;
export const entryFrom=rootsFrom('reader_entries');
const memberFrom=membersFrom('reader_entries');
const plan=(sql:string,...values:Bind[]):Plan=>({sql,values});
export const and=(...parts:Plan[]):Plan=>({sql:parts.length?parts.map(part=>`(${part.sql})`).join(' AND '):'1',values:parts.flatMap(part=>part.values)});

function oneOf(column:string, values:Bind[]):Plan {
  return values.length===1 ? plan(`${column}=?`,values[0])
    : plan(`${column} IN (${values.map(()=>'?').join(',')})`,...values);
}

function platformMediaClauses(alias:string, filter:ReaderContentFilter):Plan[] {
  const parts:Plan[]=[];
  if(filter.channel)parts.push(oneOf(`${alias}.platform`,selectedChannels(filter.channel)));
  if(filter.mediaType==='video')parts.push(plan(videoPredicate(`${alias}.media_type`)));
  else if(filter.mediaType) {
    const types=selectedMedia(filter.mediaType).map(type=>type==='standard' ? mediaTypes.video : mediaTypes[type]);
    parts.push(oneOf(`${alias}.media_type`,types));
  }
  return parts;
}

// X and unclassified video may cover a large fraction of the archive. Don't
// materialize all their historical card IDs just because a second chip is set.
export function contentIndex(filter:ReaderContentFilter) {
  if(filter.mediaType && !selectedMedia(filter.mediaType).includes('standard'))return 'idx_posts_media_platform';
  if(filter.channel && !selectedChannels(filter.channel).includes('x'))return 'idx_posts_platform';
}

export function contentFilter(alias:string, filter:TimelineFilter):Plan {
  const parts=platformMediaClauses(alias,filter);
  if(filter.hasAiDialogue)parts.push(plan(`${alias}.has_ai_dialogue=1`));
  if(filter.hasWebArticle)parts.push(plan(`${alias}.has_web_article=1`));
  if(filter.category)parts.push(plan(`${alias}.category=?`,filter.category));
  const min=filter.qualityMin??0,max=filter.qualityMax??10;
  if(min!==0||max!==10)parts.push(plan(`${alias}.quality_score BETWEEN ? AND ?`,min,max));
  if(filter.sourceIds?.length)parts.push(plan(`EXISTS(SELECT 1 FROM json_each(CASE WHEN json_valid(${alias}.source_ids_json) THEN ${alias}.source_ids_json ELSE '[]' END) source WHERE CAST(source.value AS INTEGER) IN (${filter.sourceIds.map(()=>'?').join(',')}))`,...filter.sourceIds));
  return and(...parts);
}
export function memberFilter(filter:TimelineFilter,unread=filter.unread===true):Plan {
  return and(plan('c.self_eligible=1 AND m.context_only=0'),contentFilter('m',filter),...(unread?[plan('m.is_read=0')]:[]));
}
export function memberOfEntry(filter:TimelineFilter,unread=filter.unread===true):Plan {
  return and(plan('c.parent_x_post_id=e.x_post_id'),memberFilter(filter,unread));
}
/** Root eligibility ignores group activity: only normal collected roots can qualify. */
export function rootFilter(filter:TimelineFilter,unread=filter.unread===true):Plan {
  return and(plan('e.self_eligible=1 AND r.context_only=0'),contentFilter('r',filter),
    ...(filter.dateCutoff?[plan('e.own_at>=?',filter.dateCutoff)]:[]),...(unread?[plan('r.is_read=0')]:[]));
}
export function groupDateFilter(filter:TimelineFilter):Plan {
  return filter.dateCutoff?plan('e.activity_at>=?',filter.dateCutoff):plan('1');
}
export function entryUnread(filter:TimelineFilter):Plan {
  const root=rootFilter(filter,true),member=and(groupDateFilter(filter),memberOfEntry(filter,true));
  return plan(`((${root.sql}) OR (e.kind='group' AND EXISTS(SELECT 1 FROM ${memberFrom} WHERE ${member.sql})))`,...root.values,...member.values);
}
// A match can be a standalone post, a member, or both at a shared boundary.
// Use compact rowids only inside this statement. Cursor identity stays on the stable post key.
function channelCardScope(filter: TimelineFilter): Plan {
  const index=contentIndex(filter);
  if(!index)return plan('1');
  const narrow=and(...platformMediaClauses('p',filter));
  return plan(`e.rowid IN (
    WITH matches AS MATERIALIZED (
      SELECT c.rowid AS card,c.parent_x_post_id FROM posts p INDEXED BY ${index}
        CROSS JOIN reader_entries c ON c.root_post_id=p.id WHERE ${narrow.sql}
    )
    SELECT card FROM matches UNION ALL
    SELECT parent.rowid FROM matches m CROSS JOIN reader_entries parent ON parent.x_post_id=m.parent_x_post_id
      WHERE m.parent_x_post_id IS NOT NULL
  )`,...narrow.values);
}
export function entryFilter(filter:TimelineFilter):Plan {
  if(filter.search?.trim())throw new Error('关键词搜索必须使用普通列表');
  if(filter.dateCutoff){
    // IN de-duplicates cards reached through several members or both paths.
    // Order and paginate only after finding all eligible cards.
    const matches=matchingContentRows(filter);
    return plan(`e.rowid IN (SELECT entry_key FROM (${matches.sql}))`,...matches.values);
  }
  return orderedEntryFilter(filter);
}

function orderedEntryFilter(filter:TimelineFilter,scope=channelCardScope(filter)):Plan {
  const root=rootFilter(filter),member=and(groupDateFilter(filter),memberOfEntry(filter));
  return and(scope,plan("e.kind<>'hidden'"),plan(`((${root.sql}) OR (e.kind='group' AND EXISTS(SELECT 1 FROM ${memberFrom} WHERE ${member.sql})))`,...root.values,...member.values));
}
// Saved v1 and v2 jobs retain their original candidate semantics. New v3
// jobs include independently eligible normal roots as well as matching members.
export function topicCandidatePlan(filter:TimelineFilter,legacy=false,includeRoots=false,multilevel=false):Plan {
  const table=multilevel?'reader_entries':'timeline_entries';
  const roots=rootsFrom(table),children=membersFrom(table);
  if(!legacy){
    if(filter.search?.trim())throw new Error('关键词搜索必须使用普通列表');
    const date=filter.dateCutoff?plan('e.activity_at>=?',filter.dateCutoff):plan('1');
    const single=includeRoots?and(plan("e.kind<>'hidden'"),rootFilter(filter,true)):and(plan("e.kind<>'hidden' AND e.kind='single' AND r.is_read=0"),date,contentFilter('r',filter));
    const member=and(plan("e.kind<>'hidden' AND e.kind='group'"),date,memberOfEntry(filter,true));
    // Each matching unread member proves its group's eligibility. Read only
    // the covering metadata index here; materializing post bodies for a count
    // can block all HTTP requests on a large personal archive.
    return {sql:`SELECT r.id AS post_id,0 AS allow_context_root FROM ${roots} WHERE ${single.sql}
      UNION SELECT m.id AS post_id,0 AS allow_context_root FROM ${table} e
      JOIN ${table} c ON c.parent_x_post_id=e.x_post_id
      JOIN posts m INDEXED BY idx_posts_timeline_filter ON m.id=c.root_post_id WHERE ${member.sql}`,
      values:[...single.values,...member.values]};
  }
  const members=memberOfEntry(filter,true);
  const oldUnread=plan(`(r.is_read=0 OR EXISTS(SELECT 1 FROM ${children} WHERE ${members.sql}))`,...members.values);
  const entries=and(plan("e.kind<>'hidden'"),contentFilter('r',filter),...(filter.dateCutoff?[plan('e.activity_at>=?',filter.dateCutoff)]:[]),...(filter.unread?[oldUnread]:[]));
  return {sql:`WITH eligible AS (
      SELECT e.x_post_id,e.root_post_id,e.kind FROM ${roots} WHERE ${entries.sql}
    ),input_roles AS (
      SELECT r.id AS post_id,CASE WHEN r.context_only=1 THEN 1 ELSE 0 END AS allow_context_root
      FROM eligible e JOIN posts r ON r.id=e.root_post_id WHERE r.is_read=0
      UNION ALL
      SELECT m.id AS post_id,0 AS allow_context_root
      FROM eligible e JOIN ${table} c ON c.parent_x_post_id=e.x_post_id JOIN posts m ON m.id=c.root_post_id WHERE ${members.sql}
    ) SELECT post_id,MAX(allow_context_root) AS allow_context_root FROM input_roles GROUP BY post_id`,values:[...entries.values,...members.values]};
}

function matchingContentRows(filter:TimelineFilter):Plan {
  const date=groupDateFilter(filter);
  const scope=filter.dateCutoff ? plan('1') : channelCardScope(filter);
  // own_at is COALESCE(published_at,collected_at), independent of the
  // discussion's last activity. Seek it on posts, then check the covering
  // metadata index before looking up the card. Never read post bodies here.
  const cutoff=filter.dateCutoff;
  const rootScope=cutoff ? and(plan('d.context_only=0 AND COALESCE(d.published_at,d.collected_at)>=?',cutoff),
    ...(filter.unread?[plan('d.is_read=0')]:[]),...(filter.category?[plan('d.category=?',filter.category)]:[])) : scope;
  const roots=cutoff ? `posts d CROSS JOIN posts r INDEXED BY idx_posts_timeline_filter ON r.id=d.id
    CROSS JOIN reader_entries e ON e.root_post_id=d.id` : entryFrom;
  const single=and(rootScope,plan("e.kind<>'hidden'"),rootFilter(filter));
  // For dated content stats, visit recent groups before their members. SQLite
  // needs the explicit partial-index predicate to use idx_reader_time.
  const recentContent=Boolean(cutoff);
  const group=recentContent ? plan("e.kind<>'hidden' AND e.kind='group'") : plan("e.kind='group'");
  const members=and(scope,group,memberOfEntry(filter),date);
  return {sql:`SELECT e.rowid AS entry_key,r.id,r.category,r.quality_score FROM ${roots} WHERE ${single.sql}
    UNION ALL SELECT e.rowid AS entry_key,m.id,m.category,m.quality_score FROM reader_entries e${recentContent?' INDEXED BY idx_reader_time':''}
    ${recentContent?'CROSS JOIN':'JOIN'} reader_entries c ON c.parent_x_post_id=e.x_post_id ${recentContent?'CROSS JOIN':'JOIN'} posts m INDEXED BY idx_posts_timeline_filter ON m.id=c.root_post_id WHERE ${members.sql}`,
    values:[...single.values,...members.values]};
}

export class TimelineQueryError extends Error {
  code:string;
  status:400|409;
  constructor(code:string, message:string, status:400|409=400){super(message);this.code=code;this.status=status;}
}
type State={schema_version:number;ready:number;content_revision:number;state_revision:number};
export type TimelineRow={xPostId:string;rootPostId:number|null;kind:'single'|'group';activityAt:string;memberCount:number;memberRevision:number;rootUnread:number;entryUnread:number};
export type TimelineListQuery=TimelineFilter&{videoQueue?:boolean;sort?:'time'|'quotes'|'quality';dateRange?:'all'|'1d'|'5d'|'30d';limit:number;cursor?:string|null;includeSummary?:boolean;qualityStats?:boolean};
type Cursor={version:1;query:string;revision:number;cutoff:string|null;time:string;id:string;members:number;score?:number};

function memberIdentity(key:string,filter:TimelineFilter) {
  return createHash('sha256').update(JSON.stringify({key,...parseContentFilter(filter),category:filter.category||'',sources:[...new Set(filter.sourceIds??[])].sort((a,b)=>a-b),min:filter.qualityMin??0,max:filter.qualityMax??10,unread:filter.unread===true,cutoff:filter.dateCutoff??null})).digest('hex');
}
export function encodeMemberCursor(key:string,filter:TimelineFilter,revision:number,last:{sortTime:string;id:number;treePath?:string}) {
  // A long chain of context posts can exceed the cursor length bound.
  // Retain the stable path for ordinary pages and resolve deep anchors by ID.
  const treePath=last.treePath&&last.treePath.length>1200?'@':last.treePath;
  return Buffer.from(JSON.stringify({version:1,query:memberIdentity(key,filter),revision,...last,treePath})).toString('base64url');
}
export function decodeMemberCursor(raw:string|undefined,key:string,filter:TimelineFilter,revision:number) {
  if(!raw)return null;
  let cursor:{version:number;query:string;revision:number;sortTime:string;id:number;treePath?:string};
  try {
    if(raw.length>2048)throw Error();
    cursor=JSON.parse(Buffer.from(raw,'base64url').toString());
    if(cursor.version!==1||cursor.query!==memberIdentity(key,filter)||!Number.isSafeInteger(cursor.revision)||cursor.revision<0||typeof cursor.sortTime!=='string'||!Number.isFinite(Date.parse(cursor.sortTime))||!Number.isSafeInteger(cursor.id)||cursor.id<=0)throw Error();
  }catch{throw new TimelineQueryError('INVALID_CURSOR','跟帖分页游标无效，请刷新列表');}
  if(cursor.revision>revision)throw new TimelineQueryError('TIMELINE_REFRESH_REQUIRED','跟帖版本已变化，请刷新列表',409);
  // A live feed continues below the captured ordering tuple. Members that
  // arrive/move ahead wait for refresh; normal updates do not expire a page.
  return {sortTime:cursor.sortTime,id:cursor.id,treePath:cursor.treePath,updatesAvailable:cursor.revision!==revision};
}

function queryHash(query:TimelineListQuery) {
  return createHash('sha256').update(JSON.stringify({v:4,...parseContentFilter(query),category:query.category||'',sourceIds:[...new Set(query.sourceIds??[])].sort((a,b)=>a-b),min:query.qualityMin??0,max:query.qualityMax??10,unread:query.unread===true,sort:query.sort??'time',dateRange:query.dateRange??'all',explicitCutoff:query.dateCutoff??null})).digest('hex');
}

export function summaryContext(query:TimelineListQuery,result:{contentRevision:number;filter:TimelineFilter}) {
  return Buffer.from(JSON.stringify({version:1,query:queryHash(query),revision:result.contentRevision,cutoff:result.filter.dateCutoff??null})).toString('base64url');
}
export function decodeSummaryContext(raw:string,query:TimelineListQuery):{revision:number;cutoff:string|null} {
  try {
    if(raw.length>2048)throw Error();
    const value=JSON.parse(Buffer.from(raw,'base64url').toString());
    if(value.version!==1||value.query!==queryHash(query)||!Number.isSafeInteger(value.revision)||(value.cutoff!==null&&(typeof value.cutoff!=='string'||!Number.isFinite(Date.parse(value.cutoff)))))throw Error();
    return value;
  }catch {throw new TimelineQueryError('INVALID_SUMMARY_CONTEXT','统计上下文已失效，请刷新列表');}
}

function timelineState(db:DatabaseSync) {
  const state=db.prepare('SELECT * FROM timeline_index_state WHERE slot=1').get() as State;
  if(!state?.ready||state.schema_version!==1)throw new TimelineQueryError('TIMELINE_NOT_READY','列表索引尚未准备好，请稍后重试',409);
  refreshReaderTrees(db);
  return state;
}

export function timelineCutoff(query:TimelineListQuery,at:number) {
  return query.dateCutoff??(query.dateRange&&query.dateRange!=='all'?new Date(at-Number(query.dateRange.slice(0,-1))*86400000).toISOString():null);
}

/** Summaries describe the entire filter, even when requested from a later page. */
export function queryTimelineSummary(db:DatabaseSync,query:TimelineListQuery,at=Date.now()) {
  const state=timelineState(db);
  const filter={...query,cursor:undefined,includeSummary:true,dateCutoff:timelineCutoff(query,at)??undefined};
  return {...timelineStats(db,filter,entryFilter(filter)),updatesAvailable:false,
    contentRevision:state.content_revision,stateRevision:state.state_revision,filter};
}

type PageRow=TimelineRow & {sortScore?:number};
const pageColumns=`e.x_post_id AS xPostId,e.root_post_id AS rootPostId,e.kind,e.activity_at AS activityAt,e.member_count AS memberCount,e.member_revision AS memberRevision,
    CASE WHEN r.id IS NOT NULL AND r.is_read=0 THEN 1 ELSE 0 END AS rootUnread`;

function videoCandidates(filter:TimelineFilter,scoped=false):Plan {
  const videos=selectedMedia(filter.mediaType ?? 'video').filter(type=>type!=='audio');
  if(!videos.length)return plan('0');
  const videoFilter:TimelineFilter={...filter,mediaType:videos.length===3?'video':videos};
  return scoped?orderedEntryFilter(videoFilter,plan('1')):entryFilter(videoFilter);
}

// Without a cutoff, grouping every historical match before LIMIT blocks the
// reader. Seek one grade at a time, stopping as soon as we have a lookahead.
function archiveScorePage(db:DatabaseSync,filter:TimelineListQuery,cursor:Cursor|null):PageRow[] {
  const min=filter.qualityMin??0,max=filter.qualityMax??10;
  const floor=min===0&&max===10?-1:min;
  const root=rootFilter(filter),member=memberOfEntry(filter),unread=entryUnread(filter);
  // -2 means no match. An eligible unscored post (-1) sorts after zero.
  // Recheck the whole card so that a lower scoring reply cannot return a
  // previously emitted group. Video continuation keeps the original rank.
  const rank=plan(`MAX(CASE WHEN ${root.sql} THEN COALESCE(r.quality_score,-1) ELSE -2 END,
    CASE WHEN e.kind='group' THEN COALESCE((SELECT MAX(COALESCE(m.quality_score,-1))
      FROM ${memberFrom} WHERE ${member.sql}),-2) ELSE -2 END)`,...root.values,...member.values);
  const video=filter.videoQueue?videoCandidates(filter,true):plan('1');
  const extra=contentFilter('p',{...filter,qualityMin:0,qualityMax:10});
  const metadata=extra.sql==='1'?'':'CROSS JOIN posts p INDEXED BY idx_posts_timeline_filter ON p.id=d.id';
  const probeLimit=1536;
  const probe=db.prepare(`SELECT d.id FROM posts d ${metadata}
    WHERE d.context_only=0 ${filter.unread?'AND d.is_read=0':''} AND d.quality_score IS ? AND ${extra.sql} LIMIT ?`);
  const rows:PageRow[]=[];
  for(let score=cursor?.score??max;score>=floor&&rows.length<=filter.limit;score--){
    const hits=probe.all(score===-1?null:score,...extra.values,probeLimit+1);
    if(!hits.length)continue;
    // Sparse grades: seek just the candidate rowids, both self and parent.
    // Dense grades: discard the partial probe and walk the activity index.
    const sparse=hits.length<=probeLimit;
    const scope=sparse?plan(`e.rowid IN (
      WITH hits AS MATERIALIZED (
        SELECT c.rowid AS card,c.parent_x_post_id AS parent FROM json_each(?) j
          CROSS JOIN reader_entries c ON c.root_post_id=j.value WHERE c.self_eligible=1
      )
      SELECT card FROM hits UNION ALL SELECT g.rowid FROM hits h
        CROSS JOIN reader_entries g ON g.x_post_id=h.parent WHERE h.parent IS NOT NULL AND g.kind='group'
    )`,JSON.stringify(hits.map(hit=>hit.id))):plan('1');
    const after=cursor?.score===score?plan('(e.activity_at,e.x_post_id)<(?,?)',cursor.time,cursor.id):plan('1');
    const page=and(plan("e.kind<>'hidden'"),scope,after,plan(`${rank.sql}=?`,...rank.values,score),video);
    const batch=db.prepare(`SELECT ${pageColumns},${unread.sql} AS entryUnread,? AS sortScore
      FROM ${entryFrom} WHERE ${page.sql} ORDER BY e.activity_at DESC,e.x_post_id DESC LIMIT ?`)
      .all(...unread.values,score,...page.values,filter.limit+1-rows.length) as PageRow[];
    rows.push(...batch);
  }
  return rows;
}

/** Caller must keep this and public row/member hydration in one read transaction. */
export function queryTimeline(db:DatabaseSync,query:TimelineListQuery,at=Date.now()) {
  const state=timelineState(db);
  const identity=queryHash(query);
  let cursor:Cursor|null=null;
  if(query.cursor){
    try{
      if(query.cursor.length>2048)throw Error();
      const c=JSON.parse(Buffer.from(query.cursor,'base64url').toString()) as Cursor;
      if(c.version!==1||c.query!==identity||!Number.isSafeInteger(c.revision)||c.revision<0||typeof c.time!=='string'||!Number.isFinite(Date.parse(c.time))||typeof c.id!=='string'||!c.id||c.id.length>128||!Number.isSafeInteger(c.members)||c.members<0||(c.cutoff!==null&&(typeof c.cutoff!=='string'||!Number.isFinite(Date.parse(c.cutoff)))))throw Error();
      if(query.sort==='quality'&&(typeof c.score!=='number'||!Number.isInteger(c.score)||c.score< -1||c.score>10))throw Error();
      cursor=c;
    }catch{throw new TimelineQueryError('INVALID_CURSOR','分页游标无效，请刷新列表');}
    // No cross-request result snapshot: query the current tail, including new
    // tail candidates and excluding removed/read candidates. Forward moves
    // remain unread until refresh. The client deduplicates backward moves.
    if(cursor.revision>state.content_revision)throw new TimelineQueryError('TIMELINE_REFRESH_REQUIRED','列表版本已变化，请刷新后继续',409);
  }
  const cutoff=cursor?cursor.cutoff:timelineCutoff(query,at);
  const filter={...query,dateCutoff:cutoff??undefined};
  const base=entryFilter(filter);
  const rows=query.sort==='quality'&&!cutoff?archiveScorePage(db,filter,cursor):orderedPage(db,filter,base,cursor);
  const hasMore=rows.length>query.limit,entries=rows.slice(0,query.limit),last=entries.at(-1);
  const nextCursor=hasMore&&last?Buffer.from(JSON.stringify({version:1,query:identity,revision:state.content_revision,cutoff,time:last.activityAt,id:last.xPostId,members:last.memberCount,score:last.sortScore} satisfies Cursor)).toString('base64url'):null;
  return {entries,...timelineStats(db,filter,base),nextCursor,updatesAvailable:Boolean(cursor&&cursor.revision!==state.content_revision),contentRevision:state.content_revision,stateRevision:state.state_revision,filter};
}

function orderedPage(db:DatabaseSync,filter:TimelineListQuery,base:Plan,cursor:Cursor|null):PageRow[] {
  const unread=entryUnread(filter);
  // Rank each card once using only qualifying posts. An unscored card
  // follows a real zero. Video continuation must retain this same rank.
  const matches=filter.sort==='quality'?matchingContentRows(filter):null;
  const scoreJoin=matches?` JOIN (
    SELECT entry_key,COALESCE(MAX(quality_score),-1) AS score
    FROM (${matches.sql}) GROUP BY entry_key
  ) ranked ON ranked.entry_key=e.rowid`:'';
  const candidates=filter.videoQueue?videoCandidates(filter):matches?plan('1'):base;
  let page=candidates;
  if(cursor){
    const time=plan('(e.activity_at<? OR (e.activity_at=? AND e.x_post_id<?))',cursor.time,cursor.time,cursor.id);
    const after=matches?plan('(ranked.score,e.activity_at,e.x_post_id)<(?,?,?)',cursor.score!,cursor.time,cursor.id)
      :filter.sort==='quotes'?plan(`(e.member_count<? OR (e.member_count=? AND ${time.sql}))`,cursor.members,cursor.members,...time.values):time;
    page=and(candidates,after);
  }
  const primary=matches?'ranked.score DESC,':filter.sort==='quotes'?'e.member_count DESC,':'';
  return db.prepare(`SELECT ${pageColumns},${unread.sql} AS entryUnread${matches?',ranked.score AS sortScore':''}
    FROM ${entryFrom}${scoreJoin} WHERE ${page.sql}
    ORDER BY ${primary}e.activity_at DESC,e.x_post_id DESC LIMIT ?`)
    .all(...unread.values,...(matches?.values??[]),...page.values,filter.limit+1) as PageRow[];
}

function timelineStats(db:DatabaseSync,filter:TimelineListQuery,base:Plan) {
  let totalEntries:number|undefined,unreadEntries:number|undefined,categoryStats:{category:string;count:number}[]|undefined,qualityStats:{score:number;count:number}[]|undefined,unscoredCount:number|undefined;
  if(filter.includeSummary!==false){
    // With unread-only enabled, every qualifying card is already unread.
    // Otherwise evaluate the unread predicate in the same pass as the total.
    const unread=filter.unread ? null : entryUnread(filter);
    const countUnread=unread ? `, count(*) FILTER (WHERE ${unread.sql}) AS unread` : '';
    const counts=db.prepare(`SELECT count(*) AS total${countUnread} FROM ${entryFrom} WHERE ${base.sql}`)
      .get(...(unread?.values??[]),...base.values) as {total:number;unread?:number};
    totalEntries=Number(counts.total);
    unreadEntries=Number(counts.unread??counts.total);
    // Ignore only the category picker. Each root or member must meet the score
    // range itself before its card counts once in that category.
    const categoryPlan=matchingContentRows({...filter,category:undefined});
    categoryStats=db.prepare(`SELECT COALESCE(NULLIF(TRIM(category),''),'其他') AS category,count(DISTINCT entry_key) AS count FROM (${categoryPlan.sql}) GROUP BY COALESCE(NULLIF(TRIM(category),''),'其他') ORDER BY count DESC,category`).all(...categoryPlan.values) as typeof categoryStats;
  }
  if(filter.qualityStats){
    const qualityPlan=matchingContentRows({...filter,qualityMin:0,qualityMax:10});
    const histogram=db.prepare(`SELECT quality_score AS score,count(DISTINCT id) AS count FROM (${qualityPlan.sql}) GROUP BY quality_score`).all(...qualityPlan.values) as {score:number|null;count:number}[];
    qualityStats=Array.from({length:11},(_,score)=>({score,count:histogram.find(row=>row.score===score)?.count??0}));
    unscoredCount=histogram.find(row=>row.score===null)?.count??0;
  }
  return {totalEntries,unreadEntries,categoryStats,qualityStats,unscoredCount};
}
