import { createHash } from 'node:crypto';
import { topicCandidatePlan } from './timeline-query.js';
import { postSearchPredicate } from './search-timeline.js';

export type TopicFilter = { inputScopeVersion?:'ordinary-v1'|'unified-v1'|'unified-v2'|'unified-v3'|'unified-v4'; schemaVersion: 1; category: string; sourceIds: number[]; qualityMin: number; qualityMax: number; search: string; dateRange: 'all' | '1d' | '5d' | '30d' };
export function normalizeTopicFilter(raw: Record<string, unknown>): TopicFilter {
  const sources = raw.sourceIds ?? raw.sourceId ?? [];
  if (typeof sources !== 'string' && !Array.isArray(sources)) throw Error('来源 ID 无效');
  if (typeof sources === 'string' && sources && !/^\d+(?:,\d+)*$/.test(sources)) throw Error('来源 ID 无效');
  const sourceIds = [...new Set((typeof sources === 'string' ? sources ? sources.split(',') : [] : sources).map(Number))].sort((a,b)=>a-b);
  const qualityMin = Number(raw.qualityMin ?? 0), qualityMax = Number(raw.qualityMax ?? 10);
  const search = String(raw.q ?? raw.search ?? '').trim(), category = String(raw.category ?? '');
  const dateRange = String(raw.dateRange ?? 'all');
  if (sourceIds.length > 50 || sourceIds.some(id=>!Number.isSafeInteger(id)||id<=0)) throw Error('来源 ID 无效');
  if (!Number.isInteger(qualityMin)||!Number.isInteger(qualityMax)||qualityMin<0||qualityMax>10||qualityMin>qualityMax) throw Error('质量分数区间无效');
  if ([...search].length>100 || category.length>100) throw Error('筛选条件过长');
  if (!['all','1d','5d','30d'].includes(dateRange)) throw Error('日期范围无效');
  if(raw.inputScopeVersion!==undefined&&!['ordinary-v1','unified-v1','unified-v2','unified-v3','unified-v4'].includes(String(raw.inputScopeVersion)))throw Error('主题输入版本无效');
  return {schemaVersion:1,category,sourceIds,qualityMin,qualityMax,search,dateRange:dateRange as TopicFilter['dateRange'],...(!search&&(raw.inputScopeVersion==='unified-v1'||raw.inputScopeVersion==='unified-v2'||raw.inputScopeVersion==='unified-v3'||raw.inputScopeVersion==='unified-v4')?{inputScopeVersion:raw.inputScopeVersion}:{})};
}
export const topicFilterKey = (filter: TopicFilter) => createHash('sha256').update(JSON.stringify(filter)).digest('hex');

// Scan the selected unread category even for unbounded historical topic results.
// Otherwise SQLite may scan scores across all categories before applying is_read.
// Bounded queries without a category still range-scan recent unread rows.
export function recentUnreadPostsFrom(filter: TopicFilter) {
  if(filter.search)return 'posts p INDEXED BY idx_posts_reader_search';
  if(filter.dateRange==='all'&&!filter.category)return 'posts p';
  return `posts p INDEXED BY ${filter.category?'idx_posts_reader_category_unread':'idx_posts_reader_unread'}`;
}

// The ordinary timeline and compaction share these exact content predicates.
export function timelineFilterPlan(filter: TopicFilter, at = Date.now(), unread = true, allowContextRoot = false) {
  const clauses = [allowContextRoot?'(p.context_only=0 OR m.allow_context_root=1)':'p.context_only=0'], values: Array<string|number> = [];
  if(unread) clauses.push('p.is_read=0');
  if(filter.category){clauses.push('p.category=?');values.push(filter.category);}
  if(filter.sourceIds.length){clauses.push(`EXISTS(SELECT 1 FROM json_each(CASE WHEN json_valid(p.source_ids_json) THEN p.source_ids_json ELSE '[]' END) source_ids WHERE CAST(source_ids.value AS INTEGER) IN (${filter.sourceIds.map(()=>'?').join(',')}))`);values.push(...filter.sourceIds);}
  if(filter.dateRange!=='all'){clauses.push('COALESCE(p.published_at,p.collected_at)>=?');values.push(new Date(at-Number(filter.dateRange.slice(0,-1))*86400000).toISOString());}
  if(filter.qualityMin!==0||filter.qualityMax!==10){clauses.push('p.quality_score BETWEEN ? AND ?');values.push(filter.qualityMin,filter.qualityMax);}
  if(filter.search){clauses.push(postSearchPredicate());values.push(filter.search,filter.search,filter.search,filter.search);}
  return {sql:clauses.join(' AND '),values};
}

// The same full-range candidates power offers, budgets and frozen input snapshots.
export function topicInputPlan(filter:TopicFilter,at=Date.now()) {
  if(filter.inputScopeVersion==='unified-v1'||filter.inputScopeVersion==='unified-v2'||filter.inputScopeVersion==='unified-v3'||filter.inputScopeVersion==='unified-v4'){
    const dateCutoff=filter.dateRange==='all'?undefined:new Date(at-Number(filter.dateRange.slice(0,-1))*86400000).toISOString();
    const candidates=topicCandidatePlan({...filter,unread:true,dateCutoff},filter.inputScopeVersion==='unified-v1',filter.inputScopeVersion==='unified-v3'||filter.inputScopeVersion==='unified-v4',filter.inputScopeVersion==='unified-v4');
    return {from:`(${candidates.sql}) candidate JOIN posts p INDEXED BY idx_posts_timeline_filter ON p.id=candidate.post_id`,sql:"p.x_post_id NOT GLOB 'yt:*'",values:candidates.values,contextProjection:'candidate.allow_context_root'};
  }
  const plan=timelineFilterPlan(filter,at);
  return {...plan,sql:plan.sql+" AND p.x_post_id NOT GLOB 'yt:*'",from:recentUnreadPostsFrom(filter),contextProjection:'0'};
}
