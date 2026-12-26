import { defaultPostCategories, maxPostCategories, postCategoryLabel } from '../shared/post-categories.js';
import { podcastIdFromKey } from '../shared/xiaoyuzhou.js';
import { registered } from './collector-lifecycle.js';
import { db } from './db.js';

export function configuredPostCategories() {
  const row = db.prepare("SELECT value_json AS value FROM app_settings WHERE key='post_categories'").get() as {value:string} | undefined;
  try {
    const configured = JSON.parse(row?.value ?? '{}').labels;
    if (Array.isArray(configured)) {
      const labels = Array.from(new Set(configured.map(postCategoryLabel).filter((label): label is string => label !== null)));
      if (labels.length) return labels.slice(0,maxPostCategories);
    }
  } catch {}
  return [...defaultPostCategories] as string[];
}

export function sourceFallback(category: unknown, labels: readonly string[] = configuredPostCategories()) {
  if (typeof category === 'string' && labels.includes(category)) return category;
  return labels.includes('其他') ? '其他' : labels[0];
}

export function podcastFallback(postKey: string, labels: readonly string[]) {
  const eid = podcastIdFromKey(postKey);
  if (!eid) return null;
  const source = db.prepare(`SELECT u.category FROM podcast_episodes e
    JOIN crawl_sources s ON s.id=e.source_id JOIN subscriptions u ON u.id=s.subscription_id WHERE e.eid=?`).get(eid);
  return sourceFallback(source?.category, labels);
}

// Keep paused sources in sync with active ones across all registered instances.
const categorySources = `category=? AND kind<>'context' AND deleted_at IS NULL AND collector_instance_id IN (
  SELECT id FROM collector_instances WHERE deleted_at IS NULL AND ${registered}
)`;

export function savePostCategories(input: Record<string, unknown>) {
  const old = configuredPostCategories();
  if (input.baseLabels!==undefined && JSON.stringify(input.baseLabels)!==JSON.stringify(old))
    return {status:409 as const,error:'分类已被更新，请刷新后重试'};
  if (!Array.isArray(input.labels) || !input.labels.length || input.labels.length>maxPostCategories)
    return {status:400 as const,error:'分类列表须有 1–40 个名称'};
  const labels = input.labels.map(postCategoryLabel).filter((label): label is string => label!==null);
  if (labels.length!==input.labels.length || new Set(labels).size!==labels.length)
    return {status:400 as const,error:'分类名称无效或重复。每个名称最多 24 个字符，且不能叫「全部」或「待分类」'};

  const previous = new Set(old);
  const next = new Set(labels);
  const renames = new Map<string,string>();
  const renamedTo = new Set<string>();
  if (input.renames!==undefined && (!Array.isArray(input.renames)||input.renames.length>maxPostCategories))
    return {status:400 as const,error:'分类重命名无效'};
  for (const row of (input.renames ?? []) as unknown[]) {
    const entry = row as {from?:unknown;to?:unknown}|null;
    const from = postCategoryLabel(entry?.from);
    const to = postCategoryLabel(entry?.to);
    if (!from || !to || !previous.has(from) || next.has(from) || !next.has(to) || previous.has(to) || renames.has(from) || renamedTo.has(to))
      return {status:400 as const,error:'分类重命名无效'};
    renames.set(from,to);
    renamedTo.add(to);
  }

  const stamp = new Date().toISOString();
  const updateSource = db.prepare(`UPDATE crawl_sources SET category=?,updated_at=? WHERE ${categorySources}`);
  for (const from of old) {
    if (next.has(from)) continue;
    const to = renames.get(from);
    if (to) db.prepare('UPDATE posts SET category=?,updated_at=? WHERE category=?').run(to,stamp,from);
    // An empty default is the existing unassigned state. Only a rename rewrites posts.
    updateSource.run(to ?? null, stamp, from);
    db.prepare('UPDATE subscriptions SET category=?,updated_at=? WHERE category=?').run(to??null,stamp,from);
  }
  db.prepare(`INSERT INTO app_settings(key,value_json,updated_at) VALUES('post_categories',?,?)
    ON CONFLICT(key) DO UPDATE SET value_json=excluded.value_json,updated_at=excluded.updated_at`).run(JSON.stringify({labels}),stamp);
  return {status:200 as const,categories:labels};
}

export function postFallback(postKey:string,labels:readonly string[]) {
  const podcast=podcastFallback(postKey,labels)
  if(podcast)return podcast
  const row=db.prepare(`SELECT s.category AS source,u.category AS author FROM posts p
    LEFT JOIN crawl_sources s ON s.id=p.first_source_id AND s.kind IN ('following','list')
    LEFT JOIN subscriptions u ON u.platform='x' AND u.external_id=p.x_author_id
    WHERE p.platform='x' AND p.x_post_id=?`).get(postKey)
  return row ? sourceFallback(labels.includes(String(row.source)) ? row.source : row.author,labels) : null
}
