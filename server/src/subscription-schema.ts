import type { DatabaseSync, SQLOutputValue } from 'node:sqlite'

const objects = `
CREATE TABLE subscriptions (
    id                INTEGER PRIMARY KEY,
    platform          TEXT NOT NULL CHECK (platform IN ('x','youtube','xyz')),
    external_id       TEXT,
    identifier        TEXT,
    name              TEXT,
    avatar_url        TEXT,
    category          TEXT DEFAULT NULL CHECK (category IS NULL OR length(trim(category)) > 0),
    uploads_id        TEXT,
    channel_checked_at TEXT,
    avatar_checked_at TEXT,
    created_at        TEXT NOT NULL,
    updated_at        TEXT NOT NULL,
    UNIQUE (platform, external_id),
    CHECK (
        (external_id IS NOT NULL AND length(trim(external_id)) > 0)
        OR (external_id IS NULL AND platform = 'youtube'
            AND identifier IS NOT NULL AND length(trim(identifier)) > 0)
    )
);
CREATE INDEX idx_subscriptions_identifier
    ON subscriptions(platform, identifier COLLATE NOCASE);
CREATE INDEX idx_subscriptions_category
    ON subscriptions(platform, category);
CREATE UNIQUE INDEX uq_youtube_pending_identifier
    ON subscriptions(identifier COLLATE NOCASE)
    WHERE platform = 'youtube' AND external_id IS NULL;`

const sources = `
CREATE TABLE crawl_sources (
    id                    INTEGER PRIMARY KEY AUTOINCREMENT,
    source_key            TEXT,
    kind                  TEXT NOT NULL,
    name                  TEXT NOT NULL,
    source_url            TEXT NOT NULL,
    x_list_id             TEXT NOT NULL,
    enabled               INTEGER NOT NULL DEFAULT 1 CHECK (enabled IN (0,1)),
    priority              INTEGER NOT NULL DEFAULT 1000,
    category              TEXT DEFAULT NULL CHECK (category IS NULL OR length(trim(category)) > 0),
    include_reposts       INTEGER NOT NULL DEFAULT 0,
    include_quotes        INTEGER NOT NULL DEFAULT 1,
    deleted_at            TEXT,
    created_at            TEXT NOT NULL,
    updated_at            TEXT NOT NULL,
    collector_instance_id INTEGER REFERENCES collector_instances(id),
    enabled_at            TEXT,
    source_version        INTEGER NOT NULL DEFAULT 1,
    subscription_id       INTEGER REFERENCES subscriptions(id) ON DELETE RESTRICT,
    manual                INTEGER NOT NULL DEFAULT 0 CHECK (manual IN (0,1)),
    from_account          INTEGER NOT NULL DEFAULT 0 CHECK (from_account IN (0,1)),
    start_on_resume       INTEGER NOT NULL DEFAULT 0 CHECK (start_on_resume IN (0,1)),
    CHECK (kind NOT IN ('author','youtube_channel','xiaoyuzhou_podcast')
           OR (collector_instance_id IS NOT NULL AND category IS NULL)),
    CHECK (kind NOT IN ('author','youtube_channel','xiaoyuzhou_podcast')
           OR deleted_at IS NOT NULL OR subscription_id IS NOT NULL),
    CHECK (subscription_id IS NULL OR kind IN ('author','youtube_channel','xiaoyuzhou_podcast')),
    CHECK ((manual = 0 AND from_account = 0)
           OR (deleted_at IS NULL AND subscription_id IS NOT NULL)),
    CHECK (from_account = 0 OR kind IN ('youtube_channel','xiaoyuzhou_podcast')),
    CHECK (start_on_resume = 0 OR
           (kind = 'author' AND enabled = 1 AND manual = 1 AND deleted_at IS NULL))
);`

const indexes = `
CREATE UNIQUE INDEX idx_crawl_sources_source_key ON crawl_sources(source_key);
CREATE INDEX idx_crawl_sources_active ON crawl_sources(enabled, deleted_at, priority);
CREATE INDEX idx_source_instance ON crawl_sources(collector_instance_id, kind, enabled);
CREATE INDEX idx_source_object ON crawl_sources(subscription_id)
    WHERE subscription_id IS NOT NULL;
CREATE UNIQUE INDEX uq_source_direct_live
    ON crawl_sources(collector_instance_id, kind, subscription_id)
    WHERE deleted_at IS NULL AND subscription_id IS NOT NULL
      AND (manual = 1 OR from_account = 1);
CREATE UNIQUE INDEX uq_source_following_live
    ON crawl_sources(collector_instance_id)
    WHERE kind = 'following' AND deleted_at IS NULL;
CREATE TRIGGER clear_stale_api_pending
AFTER UPDATE OF source_version, deleted_at ON crawl_sources
WHEN NEW.source_version <> OLD.source_version OR NEW.deleted_at IS NOT NULL
BEGIN
    DELETE FROM x_api_pending WHERE source_id = OLD.id;
END;`

const blocks = `
CREATE TABLE blocked_authors (
    id            INTEGER PRIMARY KEY,
    author_handle TEXT NOT NULL COLLATE NOCASE,
    author_name   TEXT,
    created_at    TEXT NOT NULL,
    x_user_id     TEXT CHECK (x_user_id IS NULL OR length(trim(x_user_id)) > 0)
);`

const blockIndexes = `
CREATE UNIQUE INDEX uq_blocked_author_id ON blocked_authors(x_user_id)
    WHERE x_user_id IS NOT NULL;
CREATE UNIQUE INDEX uq_blocked_author_handle ON blocked_authors(author_handle)
    WHERE x_user_id IS NULL;
CREATE INDEX idx_blocked_authors_created ON blocked_authors(created_at, author_handle);`

const jobs = `
CREATE TABLE author_fetch_jobs (
    id                    INTEGER PRIMARY KEY,
    author_handle         TEXT NOT NULL COLLATE NOCASE,
    status                TEXT NOT NULL,
    requested_at          TEXT NOT NULL,
    updated_at            TEXT NOT NULL,
    last_error            TEXT,
    observed_count        INTEGER NOT NULL DEFAULT 0,
    run_id                INTEGER REFERENCES crawl_runs(id),
    collector_instance_id INTEGER REFERENCES collector_instances(id),
    before_id             TEXT,
    x_user_id             TEXT CHECK (x_user_id IS NULL OR length(trim(x_user_id)) > 0)
);`

const jobIndexes = `
CREATE UNIQUE INDEX uq_author_fetch_id ON author_fetch_jobs(x_user_id)
    WHERE x_user_id IS NOT NULL;
CREATE UNIQUE INDEX uq_author_fetch_handle ON author_fetch_jobs(author_handle)
    WHERE x_user_id IS NULL;
CREATE INDEX idx_author_fetch_jobs_status ON author_fetch_jobs(status, updated_at);
CREATE INDEX idx_instance_author_jobs ON author_fetch_jobs(collector_instance_id, status);`

const episodes = `
CREATE TABLE podcast_episodes (
    post_id        INTEGER PRIMARY KEY REFERENCES posts(id) ON DELETE CASCADE,
    source_id      INTEGER NOT NULL REFERENCES crawl_sources(id),
    eid            TEXT NOT NULL UNIQUE,
    fixed_category INTEGER NOT NULL,
    title          TEXT NOT NULL,
    published_at   TEXT NOT NULL,
    notes_due_at   TEXT DEFAULT ''
);`

// Views expose platform-specific names only on reads. The timeline joins
// subscriptions by primary key directly and never needs progress or jobs.
const views = `
CREATE VIEW IF NOT EXISTS youtube_sources AS
  SELECT s.id source_id,s.manual,s.from_account,s.enabled_at,s.source_version revision,
    u.identifier,u.external_id channel_id,u.uploads_id,u.channel_checked_at,u.name,u.category,
    u.avatar_url,u.avatar_checked_at,p.pending_ids_json,p.checked_at last_check_at,p.last_error
  FROM crawl_sources s JOIN subscriptions u ON u.id=s.subscription_id AND u.platform='youtube'
  JOIN crawl_progress p ON p.source_id=s.id WHERE s.kind='youtube_channel';
CREATE VIEW IF NOT EXISTS podcast_sources AS
  SELECT s.id source_id,u.external_id pid,u.avatar_url,u.name,u.category,
    s.manual,s.from_account account,s.enabled_at since,s.source_version revision,
    p.committed_published_at watermark,p.checked_at,p.last_error error,p.refresh_id,p.refresh_status,p.refresh_count
  FROM crawl_sources s JOIN subscriptions u ON u.id=s.subscription_id AND u.platform='xyz'
  JOIN crawl_progress p ON p.source_id=s.id WHERE s.kind='xiaoyuzhou_podcast';`

const hasTable=(db:DatabaseSync,table:string)=>!!db.prepare("SELECT 1 FROM sqlite_master WHERE type='table' AND name=?").get(table)

export function createSubscriptionTables(db:DatabaseSync) {
  // A new database goes directly to the new schema. Keep existing source
  // tables intact until after the older collector migrations have run.
  if (!hasTable(db,'crawl_sources')) {
    db.exec('BEGIN IMMEDIATE')
    try {
      db.exec(objects+sources+indexes)
      db.exec('COMMIT')
    } catch(error) {
      db.exec('ROLLBACK')
      throw error
    }
  }
  if (!hasTable(db,'blocked_authors')) db.exec(blocks+blockIndexes)
  if (!hasTable(db,'author_fetch_jobs')) db.exec(jobs+jobIndexes)
}

function extendProgress(db:DatabaseSync) {
  const progress=new Set(db.prepare('PRAGMA table_info(crawl_progress)').all().map(row=>row.name))
  for(const [name,type] of Object.entries({
    pending_ids_json:"TEXT NOT NULL DEFAULT '[]'",last_error:'TEXT',refresh_id:'TEXT',
    refresh_status:'TEXT', refresh_count:'INTEGER NOT NULL DEFAULT 0',
  })) if(!progress.has(name)) db.exec(`ALTER TABLE crawl_progress ADD COLUMN ${name} ${type}`)
  db.exec("CREATE INDEX IF NOT EXISTS idx_podcast_refresh_pending ON crawl_progress(source_id) WHERE refresh_status='queued'")
}

type Row=Record<string,SQLOutputValue>
const clean=(v:unknown)=>typeof v==='string'?v.trim()||null:null
function moveSources(db:DatabaseSync) {
  const sequence=Number(db.prepare("SELECT seq FROM sqlite_sequence WHERE name='crawl_sources'").get()?.seq??0)
  const lookup=(table:string)=>hasTable(db,table)?db.prepare(`SELECT * FROM ${table} WHERE source_id=?`):null
  const youtube=lookup('youtube_subscriptions'), podcast=lookup('podcast_subscriptions')
  db.exec(objects+sources.replace('TABLE crawl_sources','TABLE crawl_sources_new'))
  const existing=db.prepare('SELECT id,category FROM subscriptions WHERE platform=? AND external_id=?')
  const unresolved=db.prepare("SELECT id,category FROM subscriptions WHERE platform='youtube' AND external_id IS NULL AND identifier=? COLLATE NOCASE")
  const insert=db.prepare(`INSERT INTO subscriptions(platform,external_id,identifier,name,category,avatar_url,uploads_id,
    channel_checked_at,avatar_checked_at,created_at,updated_at) VALUES(?,?,?,?,?,?,?,?,?,?,?)`)
  const merge=db.prepare(`UPDATE subscriptions SET category=coalesce(category,?),avatar_url=coalesce(avatar_url,?),
    uploads_id=coalesce(uploads_id,?),channel_checked_at=coalesce(channel_checked_at,?),avatar_checked_at=coalesce(avatar_checked_at,?)
    WHERE id=?`)
  const conflicts:string[]=[]
  function object(s:Row,platform:string,externalId:string|null,identifier:string|null,detail?:Row) {
    const prior=externalId?existing.get(platform,externalId):unresolved.get(identifier)
    const category=clean(s.category)
    const meta = [category,detail?.avatar_url??null,detail?.uploads_id??null,
      detail?.channel_checked_at??null,detail?.avatar_checked_at??null]
    if (prior) {
      if(category && prior.category && category!==prior.category)
        conflicts.push(`来源 #${s.id}，对象 #${prior.id}，${prior.category} / ${category}`)
      merge.run(...meta,prior.id)
      return prior.id
    }
    return insert.run(platform,externalId,identifier,s.name,...meta,s.created_at,s.updated_at).lastInsertRowid
  }
  const create=db.prepare(`INSERT INTO crawl_sources_new(id,source_key,kind,name,source_url,x_list_id,enabled,priority,category,
    include_reposts,include_quotes,deleted_at,created_at,updated_at,collector_instance_id,enabled_at,source_version,
    subscription_id,manual,from_account) VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`)
  const update=db.prepare(`INSERT INTO crawl_progress(source_id,updated_at,checked_at,last_error,pending_ids_json,
    committed_published_at,refresh_id,refresh_status,refresh_count) VALUES(?,?,?,?,?,?,?,?,?)
    ON CONFLICT(source_id) DO UPDATE SET checked_at=excluded.checked_at,last_error=excluded.last_error,
      pending_ids_json=excluded.pending_ids_json,committed_published_at=coalesce(excluded.committed_published_at,committed_published_at),
      refresh_id=excluded.refresh_id,refresh_status=excluded.refresh_status,refresh_count=excluded.refresh_count`)
  for(const row of db.prepare('SELECT * FROM crawl_sources ORDER BY deleted_at IS NOT NULL,updated_at DESC,id').all()) {
    const y=youtube?.get(row.id), p=podcast?.get(row.id)
    const live=row.deleted_at===null
    let sub:SQLOutputValue=null
    let category=clean(row.category)
    if(y && row.kind!=='youtube_channel'||p && row.kind!=='xiaoyuzhou_podcast')
      throw Error('旧订阅平台不匹配，来源 #'+row.id)
    if(row.kind==='author') {
      if(live) {
        if(typeof row.x_user_id!=='string'||!/^[1-9]\d{0,24}$/.test(row.x_user_id))
          throw Error('X 作者缺少可靠用户 ID，来源 #'+row.id)
        sub=object(row,'x',row.x_user_id,/^@\w{1,15}$/.test(String(row.x_list_id))?String(row.x_list_id):null)
      }
      category=null
    } else if(y||p) {
      const identifier=clean(y?.identifier)
      const channel=clean(y?.channel_id)??(identifier?.startsWith('UC')?identifier:null)
      const pid=clean(p?.pid)
      if(p&&!pid || y&&!identifier) throw Error('订阅标识缺失，来源 #'+row.id)
      sub=p?object(row,'xyz',pid,null,p):object(row,'youtube',channel,channel?identifier:identifier!.toLowerCase(),y)
      category=null
      update.run(row.id,row.updated_at,y?.last_check_at??p?.checked_at??null,y?.last_error??p?.error??null,
        y?.pending_ids_json??'[]',p?.watermark??null,p?.refresh_id??null,p?.refresh_status??null,p?.refresh_count??0)
    }
    create.run(row.id,row.source_key,row.kind,row.name,row.source_url,row.x_list_id,row.enabled,row.priority,
      category,row.include_reposts,row.include_quotes,row.deleted_at,row.created_at,row.updated_at,row.collector_instance_id,
      y?.enabled_at??p?.since??row.enabled_at,y?.revision??p?.revision??row.source_version,sub,
      live?(y?.manual??p?.manual??Number(!!y||row.kind==='author')):0,live?(y?.from_account??p?.account??0):0)
  }
  if(conflicts.length)throw Error('旧分类冲突，未切换。请先确认差异 '+conflicts.join('、'))
  for(const table of ['youtube_subscriptions','podcast_subscriptions']) {
    if(hasTable(db,table)&&db.prepare(`SELECT 1 FROM ${table} t LEFT JOIN crawl_sources_new n ON n.id=t.source_id
      WHERE n.subscription_id IS NULL LIMIT 1`).get())throw Error('旧订阅来源缺失')
  }
  if(db.prepare("PRAGMA table_info(crawl_sources)").all().some(c=>c.name==='x_user_id')&&db.prepare(`
    SELECT 1 FROM crawl_sources old LEFT JOIN crawl_sources_new n ON old.id=n.id
    LEFT JOIN subscriptions u ON u.id=n.subscription_id LEFT JOIN crawl_progress p ON p.source_id=n.id
    WHERE old.kind='author' AND old.deleted_at IS NULL AND (u.platform IS NOT 'x' OR u.external_id IS NOT old.x_user_id
      OR n.collector_instance_id IS NOT old.collector_instance_id OR n.enabled IS NOT old.enabled OR n.manual IS NOT 1
      OR p.source_id IS NULL) LIMIT 1`).get())throw Error('X 作者身份或进度不匹配')
  // Unchanged tables (including posts) still reference the original source IDs.
  // Compare both directions, including retired sources, before replacing the table.
  const identity='id,source_key,kind,collector_instance_id,enabled,deleted_at'
  if(db.prepare(`SELECT ${identity} FROM crawl_sources EXCEPT SELECT ${identity} FROM crawl_sources_new LIMIT 1`).get() ||
     db.prepare(`SELECT ${identity} FROM crawl_sources_new EXCEPT SELECT ${identity} FROM crawl_sources LIMIT 1`).get())
    throw Error('订阅迁移前后来源不一致')
  db.exec('DROP TABLE crawl_sources; ALTER TABLE crawl_sources_new RENAME TO crawl_sources;'+indexes)
  db.prepare("UPDATE sqlite_sequence SET seq=max(seq,?) WHERE name='crawl_sources'").run(sequence)
  if(sequence)db.prepare("INSERT INTO sqlite_sequence(name,seq) SELECT 'crawl_sources',? WHERE NOT EXISTS (SELECT 1 FROM sqlite_sequence WHERE name='crawl_sources')").run(sequence)
}

function upgradeIdentity(db:DatabaseSync,table:string,definition:string,indices:string) {
  const cols=db.prepare('PRAGMA table_info('+table+')').all().map(r=>r.name)
  if(cols.includes('x_user_id'))return
  const keys=cols.join(',')
  db.exec(definition.replace('TABLE '+table,'TABLE '+table+'_new')+
    `INSERT INTO ${table}_new(${keys}) SELECT ${keys} FROM ${table};
     DROP TABLE ${table}; ALTER TABLE ${table}_new RENAME TO ${table};`+indices)
}

export function migrateSubscriptions(db:DatabaseSync) {
  if(hasTable(db,'subscriptions')) {
    extendProgress(db)
    db.exec(views)
    return
  }
  // SQLite only changes foreign_keys outside a transaction. No source id
  // changes, including retired rows. Roll back the entire cutover on errors.
  db.exec('PRAGMA foreign_keys=OFF; PRAGMA legacy_alter_table=ON')
  try {
    db.exec('BEGIN IMMEDIATE')
    db.exec('DROP INDEX IF EXISTS idx_podcast_refresh_pending')
    extendProgress(db)
    moveSources(db)
    upgradeIdentity(db,'blocked_authors',blocks,blockIndexes)
    upgradeIdentity(db,'author_fetch_jobs',jobs,jobIndexes)
    db.exec(episodes.replace('TABLE podcast_episodes','TABLE podcast_episodes_new')+`
      INSERT INTO podcast_episodes_new(post_id,source_id,eid,fixed_category,title,published_at,notes_due_at)
        SELECT post_id,source_id,eid,fixed_category,title,published_at,notes_due_at FROM podcast_episodes;
      DROP TABLE podcast_episodes;
      ALTER TABLE podcast_episodes_new RENAME TO podcast_episodes;
      CREATE INDEX idx_podcast_recent ON podcast_episodes(source_id,published_at DESC,post_id DESC);
      CREATE INDEX idx_podcast_notes_due ON podcast_episodes(notes_due_at,post_id DESC) WHERE notes_due_at IS NOT NULL;
      DROP TABLE IF EXISTS youtube_subscriptions;
      DROP TABLE IF EXISTS podcast_subscriptions;`+views)
    // Run database-wide checks on the isolated upgrade copy. Keep the live
    // write transaction bounded to tables rebuilt or updated by this cutover.
    for(const table of ['subscriptions','crawl_sources','crawl_progress','blocked_authors','author_fetch_jobs','podcast_episodes']) {
      if(db.prepare(`PRAGMA foreign_key_check(${table})`).get() ||
         db.prepare(`PRAGMA integrity_check(${table})`).get()?.integrity_check!=='ok')
        throw Error('订阅迁移完整性检查失败 '+table)
    }
    db.exec('COMMIT')
  } catch(error) {
    if(db.isTransaction)db.exec('ROLLBACK')
    throw error
  } finally {
    db.exec('PRAGMA legacy_alter_table=OFF; PRAGMA foreign_keys=ON')
  }
}
