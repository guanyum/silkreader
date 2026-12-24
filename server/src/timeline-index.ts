import type { DatabaseSync } from 'node:sqlite';
import { timelineChangesSchema,beginTimelineChange,finishTimelineChange,recordTimelineFilterChange,pruneTimelineChanges } from './timeline-changes.ts';

import {installReaderTrees,refreshReaderTrees} from './reader-tree-index.ts';
import {timelineParentSql,readerTreeVersion,READER_TREE_VERSION} from './timeline-parent.ts';
export {timelineParentSql} from './timeline-parent.ts';

export const TIMELINE_SCHEMA_VERSION = 1;

function tableExists(db: DatabaseSync, name: string) {
  return Boolean(db.prepare("SELECT 1 FROM sqlite_master WHERE type='table' AND name=?").get(name));
}

export function timelineReady(db: DatabaseSync) {
  if (!tableExists(db, 'timeline_index_state')) return false;
  const state = db.prepare('SELECT schema_version,ready FROM timeline_index_state WHERE slot=1').get() as {schema_version:number;ready:number}|undefined;
  return state?.schema_version === TIMELINE_SCHEMA_VERSION && state.ready === 1;
}

function createTimelineTables(db: DatabaseSync) {
  db.exec(`
    ${timelineChangesSchema}
    CREATE INDEX IF NOT EXISTS idx_posts_timeline_filter ON posts(id,context_only,is_read,category,quality_score,source_ids_json);
    CREATE TABLE IF NOT EXISTS timeline_entries(
      x_post_id TEXT PRIMARY KEY,
      root_post_id INTEGER UNIQUE,
      parent_x_post_id TEXT,
      self_eligible INTEGER NOT NULL DEFAULT 0 CHECK(self_eligible IN (0,1)),
      own_at TEXT,
      member_count INTEGER NOT NULL DEFAULT 0 CHECK(member_count>=0),
      activity_at TEXT,
      kind TEXT NOT NULL DEFAULT 'hidden' CHECK(kind IN ('single','group','hidden')),
      member_revision INTEGER NOT NULL DEFAULT 0
    );
    CREATE INDEX IF NOT EXISTS idx_timeline_members ON timeline_entries(parent_x_post_id,self_eligible,own_at DESC,x_post_id);
    CREATE INDEX IF NOT EXISTS idx_timeline_time ON timeline_entries(activity_at DESC,x_post_id DESC) WHERE kind<>'hidden';
    CREATE INDEX IF NOT EXISTS idx_timeline_quotes ON timeline_entries(member_count DESC,activity_at DESC,x_post_id DESC) WHERE kind<>'hidden';
    CREATE TABLE IF NOT EXISTS post_reference_snapshots(
      x_post_id TEXT PRIMARY KEY,
      root_snapshot_json TEXT,
      legacy_json TEXT,
      deleted INTEGER NOT NULL DEFAULT 0 CHECK(deleted IN (0,1)),
      updated_at TEXT NOT NULL
    );
    CREATE TABLE IF NOT EXISTS timeline_index_state(
      slot INTEGER PRIMARY KEY CHECK(slot=1),
      schema_version INTEGER NOT NULL,
      ready INTEGER NOT NULL DEFAULT 0,
      content_revision INTEGER NOT NULL DEFAULT 0,
      state_revision INTEGER NOT NULL DEFAULT 0,
      reader_tree_version INTEGER NOT NULL DEFAULT 1
    );
    INSERT OR IGNORE INTO timeline_index_state(slot,schema_version) VALUES(1,${TIMELINE_SCHEMA_VERSION});
  `);
}

const entryStats=`kind=CASE WHEN member_count>0 THEN 'group' WHEN root_post_id IS NOT NULL AND self_eligible=1 AND parent_x_post_id IS NULL THEN 'single' ELSE 'hidden' END,
      activity_at=CASE WHEN member_count>0 THEN (SELECT c.own_at FROM timeline_entries c WHERE c.parent_x_post_id=timeline_entries.x_post_id AND c.self_eligible=1 ORDER BY c.own_at DESC,c.x_post_id DESC LIMIT 1) ELSE own_at END`;

const triggerNames = ['posts_timeline_identity','posts_timeline_insert','posts_timeline_delete','posts_timeline_structure','posts_timeline_filter','posts_timeline_state'];
function dropTimelineTriggers(db: DatabaseSync) {
  for (const name of triggerNames) db.exec(`DROP TRIGGER IF EXISTS ${name}`);
}

function installTimelineTriggers(db: DatabaseSync) {
  const newParent = timelineParentSql('NEW'), oldParent = timelineParentSql('OLD');
  const setOwn = `INSERT INTO timeline_entries(x_post_id,root_post_id,parent_x_post_id,self_eligible,own_at)
    VALUES(NEW.x_post_id,NEW.id,${newParent},CASE WHEN NEW.context_only=0 THEN 1 ELSE 0 END,COALESCE(NEW.published_at,NEW.collected_at))
    ON CONFLICT(x_post_id) DO UPDATE SET root_post_id=excluded.root_post_id,parent_x_post_id=excluded.parent_x_post_id,self_eligible=excluded.self_eligible,own_at=excluded.own_at;
    INSERT OR IGNORE INTO timeline_entries(x_post_id) SELECT ${newParent} WHERE NEW.context_only=0 AND (${newParent}) IS NOT NULL;`;
  // Count deltas avoid a quadratic rescan when a large group is ingested in a batch.
  const addMember = `UPDATE timeline_entries SET member_count=member_count+1 WHERE x_post_id=(${newParent}) AND NEW.context_only=0;`;
  const removeMember = `UPDATE timeline_entries SET member_count=member_count-1 WHERE x_post_id=(${oldParent}) AND OLD.context_only=0;`;
  const finalize = (keys: string) => `UPDATE timeline_entries SET
      ${entryStats},
      member_revision=member_revision+1 WHERE x_post_id IN (${keys});
    DELETE FROM timeline_entries WHERE x_post_id IN (${keys}) AND root_post_id IS NULL AND member_count=0;
    ${finishTimelineChange(keys)}
    UPDATE timeline_index_state SET content_revision=content_revision+1,state_revision=state_revision+1 WHERE slot=1;
    ${pruneTimelineChanges}`;
  const structureColumns = ['quoted_x_post_id','reply_to_x_post_id','context_only','published_at','collected_at'];
  const filterColumns = ['category','quality_score','source_ids_json'];
  const changed = (columns:string[]) => columns.map(name=>`OLD.${name} IS NOT NEW.${name}`).join(' OR ');
  db.exec(`
    CREATE TRIGGER posts_timeline_identity BEFORE UPDATE OF id,x_post_id ON posts
    WHEN OLD.id IS NOT NEW.id OR OLD.x_post_id IS NOT NEW.x_post_id
    BEGIN SELECT RAISE(ABORT,'Post identity is immutable'); END;
    CREATE TRIGGER posts_timeline_insert AFTER INSERT ON posts BEGIN
      ${beginTimelineChange(`NEW.x_post_id,${newParent}`)}
      ${setOwn}
      ${addMember}
      UPDATE post_reference_snapshots SET deleted=0 WHERE x_post_id=NEW.x_post_id;
      ${finalize(`NEW.x_post_id,${newParent}`)}
    END;
    CREATE TRIGGER posts_timeline_delete AFTER DELETE ON posts BEGIN
      ${beginTimelineChange(`OLD.x_post_id,${oldParent}`)}
      ${removeMember}
      UPDATE timeline_entries SET root_post_id=NULL,parent_x_post_id=NULL,self_eligible=0,own_at=NULL WHERE x_post_id=OLD.x_post_id;
      INSERT INTO post_reference_snapshots(x_post_id,deleted,updated_at) VALUES(OLD.x_post_id,1,strftime('%Y-%m-%dT%H:%M:%fZ','now'))
        ON CONFLICT(x_post_id) DO UPDATE SET deleted=1,updated_at=excluded.updated_at;
      ${finalize(`OLD.x_post_id,${oldParent}`)}
    END;
    CREATE TRIGGER posts_timeline_structure AFTER UPDATE OF ${structureColumns.join(',')} ON posts
    WHEN ${changed(structureColumns)} BEGIN
      ${beginTimelineChange(`NEW.x_post_id,${oldParent},${newParent}`)}
      ${removeMember}
      ${setOwn}
      ${addMember}
      ${finalize(`NEW.x_post_id,${oldParent},${newParent}`)}
    END;
    CREATE TRIGGER posts_timeline_filter AFTER UPDATE OF ${filterColumns.join(',')},is_read ON posts
    WHEN ${changed(filterColumns)} OR (OLD.is_read<>0 AND NEW.is_read=0) BEGIN
      ${recordTimelineFilterChange(newParent)}
      UPDATE timeline_entries SET member_revision=member_revision+1 WHERE x_post_id IN (NEW.x_post_id,${newParent});
      UPDATE timeline_index_state SET content_revision=content_revision+1 WHERE slot=1;
      ${pruneTimelineChanges}
    END;
    CREATE TRIGGER posts_timeline_state AFTER UPDATE ON posts BEGIN
      UPDATE timeline_index_state SET state_revision=state_revision+1 WHERE slot=1;
    END;
  `);
}

/** Offline only. Caller owns an exclusive, stopped-writer migration transaction. */
export function rebuildTimelineIndex(db: DatabaseSync) {
  createTimelineTables(db);
  dropTimelineTriggers(db);
  db.exec('UPDATE timeline_index_state SET ready=0 WHERE slot=1; DELETE FROM timeline_entries; DELETE FROM timeline_changes;');
  if (tableExists(db, 'aggregate_posts')) {
    const columns=(db.prepare('PRAGMA table_info(aggregate_posts)').all() as {name:string}[]).map(row=>row.name);
    const legacyJson=`json_object(${columns.flatMap(name=>[`'${name}'`,`"${name}"`]).join(',')})`;
    db.exec(`INSERT INTO post_reference_snapshots(x_post_id,root_snapshot_json,legacy_json,updated_at)
      SELECT x_post_id,${columns.includes('root_snapshot_json')?'root_snapshot_json':'NULL'},${legacyJson},COALESCE(updated_at,strftime('%Y-%m-%dT%H:%M:%fZ','now')) FROM aggregate_posts
      WHERE 1 ON CONFLICT(x_post_id) DO UPDATE SET root_snapshot_json=COALESCE(excluded.root_snapshot_json,post_reference_snapshots.root_snapshot_json),legacy_json=excluded.legacy_json,updated_at=excluded.updated_at;`);
  }
  db.exec(`INSERT INTO timeline_entries(x_post_id,root_post_id,parent_x_post_id,self_eligible,own_at)
    SELECT p.x_post_id,p.id,${timelineParentSql('p')},CASE WHEN p.context_only=0 THEN 1 ELSE 0 END,COALESCE(p.published_at,p.collected_at) FROM posts p;
    INSERT OR IGNORE INTO timeline_entries(x_post_id)
      SELECT DISTINCT parent_x_post_id FROM timeline_entries WHERE self_eligible=1 AND parent_x_post_id IS NOT NULL;
    INSERT OR IGNORE INTO post_reference_snapshots(x_post_id,root_snapshot_json,updated_at)
      SELECT e.parent_x_post_id,p.quote_post_json,p.updated_at FROM timeline_entries e JOIN posts p ON p.id=e.root_post_id
      WHERE e.self_eligible=1 AND e.parent_x_post_id IS NOT NULL AND json_valid(p.quote_post_json)
        AND CAST(json_extract(p.quote_post_json,'$.xPostId') AS TEXT)=e.parent_x_post_id
      ORDER BY length(p.quote_post_json) DESC,p.id;
    UPDATE timeline_entries SET member_count=(SELECT count(*) FROM timeline_entries c WHERE c.parent_x_post_id=timeline_entries.x_post_id AND c.self_eligible=1);
    UPDATE timeline_entries SET
      ${entryStats};
  `);
  installTimelineTriggers(db);
  verifyTimelineIndex(db);
  installReaderTrees(db,true);
  markReaderVersion(db);
  db.exec(`DROP TABLE IF EXISTS aggregate_dirty; DROP TABLE IF EXISTS aggregate_posts;
    UPDATE timeline_index_state SET schema_version=${TIMELINE_SCHEMA_VERSION},ready=1,content_revision=content_revision+1,state_revision=state_revision+1 WHERE slot=1;`);
}

export function verifyTimelineIndex(db: DatabaseSync) {
  const failures = db.prepare(`SELECT
    (SELECT count(*) FROM posts p LEFT JOIN timeline_entries e ON e.root_post_id=p.id WHERE e.x_post_id IS NOT p.x_post_id OR e.parent_x_post_id IS NOT (${timelineParentSql('p')}) OR e.self_eligible<>(p.context_only=0) OR e.own_at IS NOT COALESCE(p.published_at,p.collected_at)) AS posts,
    (SELECT count(*) FROM timeline_entries e LEFT JOIN posts p ON p.id=e.root_post_id WHERE e.root_post_id IS NOT NULL AND p.id IS NULL) AS orphans,
    (SELECT count(*) FROM timeline_entries e WHERE e.member_count<>(SELECT count(*) FROM timeline_entries c WHERE c.parent_x_post_id=e.x_post_id AND c.self_eligible=1)) AS members,
    (SELECT count(*) FROM timeline_entries e WHERE e.kind<>CASE WHEN e.member_count>0 THEN 'group' WHEN e.root_post_id IS NOT NULL AND e.self_eligible=1 AND e.parent_x_post_id IS NULL THEN 'single' ELSE 'hidden' END
      OR e.activity_at IS NOT CASE WHEN e.member_count>0 THEN (SELECT c.own_at FROM timeline_entries c WHERE c.parent_x_post_id=e.x_post_id AND c.self_eligible=1 ORDER BY c.own_at DESC,c.x_post_id DESC LIMIT 1) ELSE e.own_at END) AS entries,
    (SELECT count(*) FROM timeline_entries c LEFT JOIN timeline_entries e ON e.x_post_id=c.parent_x_post_id WHERE c.self_eligible=1 AND c.parent_x_post_id IS NOT NULL AND e.x_post_id IS NULL) AS missingParents
  `).get() as Record<string,number>;
  if(Object.values(failures).some(count=>count!==0))throw new Error(`Timeline index validation failed: ${JSON.stringify(failures)}`);
  return failures;
}

function markReaderVersion(db:DatabaseSync){
  if(!db.prepare("SELECT 1 FROM pragma_table_info('timeline_index_state') WHERE name='reader_tree_version'").get())
    db.exec('ALTER TABLE timeline_index_state ADD COLUMN reader_tree_version INTEGER NOT NULL DEFAULT 1');
  db.prepare('UPDATE timeline_index_state SET reader_tree_version=? WHERE slot=1').run(READER_TREE_VERSION);
}

// Upgrade the derived links only. The reader triggers dirty both sides of a
// moved edge. Old depth-three shared roots seed other components whose card
// boundaries may move when context-only ancestors stop consuming levels.
function upgradeReplyPriority(db:DatabaseSync){
  const parent=timelineParentSql('p');
  dropTimelineTriggers(db);
  db.exec(`CREATE TEMP TABLE moved_links AS
      SELECT e.x_post_id AS key,e.parent_x_post_id AS previous,${parent} AS parent,e.self_eligible
      FROM posts p JOIN timeline_entries e ON e.root_post_id=p.id
      WHERE p.reply_to_x_post_id IS NOT NULL AND p.quoted_x_post_id IS NOT NULL
        AND e.parent_x_post_id IS NOT (${parent});
    CREATE TEMP TABLE touched_links AS
      SELECT key FROM moved_links UNION SELECT previous FROM moved_links UNION SELECT parent FROM moved_links;
    INSERT OR IGNORE INTO timeline_entries(x_post_id)
      SELECT parent FROM moved_links WHERE self_eligible=1 AND parent IS NOT NULL;
    UPDATE timeline_entries SET parent_x_post_id=m.parent FROM moved_links m WHERE x_post_id=m.key;
    UPDATE timeline_entries SET member_count=(SELECT count(*) FROM timeline_entries c
        WHERE c.parent_x_post_id=timeline_entries.x_post_id AND c.self_eligible=1)
      WHERE x_post_id IN (SELECT key FROM touched_links);
    UPDATE timeline_entries SET ${entryStats},member_revision=member_revision+1
      WHERE x_post_id IN (SELECT key FROM touched_links);
    DELETE FROM timeline_entries WHERE root_post_id IS NULL AND member_count=0 AND x_post_id IN (SELECT key FROM touched_links);
    DROP TABLE temp.moved_links;
    DROP TABLE temp.touched_links;
    INSERT INTO timeline_changes(revision,kind,before_json,after_json)
      SELECT content_revision+1,'opaque','[]','[]' FROM timeline_index_state WHERE slot=1;
    UPDATE timeline_index_state SET content_revision=content_revision+1,state_revision=state_revision+1 WHERE slot=1;
    ${pruneTimelineChanges}`);
  installTimelineTriggers(db);
  if(tableExists(db,'reader_entries')){
    db.exec("INSERT OR IGNORE INTO reader_tree_dirty SELECT x_post_id FROM reader_entries WHERE tree_depth=3 AND kind='group'");
    refreshReaderTrees(db);
  }
  markReaderVersion(db);
}

export function initializeEmptyTimeline(db: DatabaseSync) {
  if(timelineReady(db)){
    db.exec('SAVEPOINT install_reader_trees');
    try{
      if(readerTreeVersion(db)<READER_TREE_VERSION)upgradeReplyPriority(db);
      installReaderTrees(db);
      db.exec('RELEASE install_reader_trees');
    }
    catch(error){db.exec('ROLLBACK TO install_reader_trees; RELEASE install_reader_trees');throw error;}
    return;
  }
  if(db.prepare('SELECT 1 FROM posts LIMIT 1').get())throw new Error('Timeline migration required: stop writers and run the offline migration before starting this version');
  db.exec('BEGIN IMMEDIATE');
  try { rebuildTimelineIndex(db); db.exec('COMMIT'); } catch(error) { db.exec('ROLLBACK'); throw error; }
}
