import type {DatabaseSync} from 'node:sqlite';
import {readerTreeVersion,READER_TREE_VERSION,timelineParentSql} from './timeline-parent.ts';
import {cutDiscussionTrees} from './discussion-tree.ts';

type NodeRow={key:string;parent:string|null;id:number|null;eligible:number;time:string|null};
const fields='e.x_post_id AS key,e.parent_x_post_id AS parent,e.root_post_id AS id,e.self_eligible AS eligible,e.own_at AS time';

function createProjectionTables(db:DatabaseSync,temporary:boolean){
  db.exec(`CREATE ${temporary?'TEMP ':''}TABLE IF NOT EXISTS reader_entries(
    x_post_id TEXT PRIMARY KEY,root_post_id INTEGER UNIQUE,parent_x_post_id TEXT,direct_parent TEXT,
    self_eligible INTEGER NOT NULL,own_at TEXT,member_count INTEGER NOT NULL,activity_at TEXT,
    kind TEXT NOT NULL,tree_depth INTEGER NOT NULL,tree_position INTEGER NOT NULL,tree_path TEXT NOT NULL,member_revision INTEGER NOT NULL);
    CREATE INDEX IF NOT EXISTS ${temporary?'temp.':''}idx_reader_members ON reader_entries(parent_x_post_id,self_eligible,tree_position);
    CREATE INDEX IF NOT EXISTS ${temporary?'temp.':''}idx_reader_tree_order ON reader_entries(parent_x_post_id,tree_path);
    CREATE INDEX IF NOT EXISTS ${temporary?'temp.':''}idx_reader_time ON reader_entries(activity_at DESC,x_post_id DESC) WHERE kind<>'hidden';
    CREATE INDEX IF NOT EXISTS ${temporary?'temp.':''}idx_reader_quotes ON reader_entries(member_count DESC,activity_at DESC,x_post_id DESC) WHERE kind<>'hidden';
    CREATE ${temporary?'TEMP ':''}TABLE IF NOT EXISTS reader_tree_dirty(key TEXT PRIMARY KEY) WITHOUT ROWID;`);
}

// A dated summary can see a recent root, a recently active group (even without
// a root post), and any eligible member of such a group, including old replies.
// Dirty components are rebuilt in full below, so new links can cross the cutoff.
const datedSnapshot=`WHERE rowid IN (
  WITH groups_in_range AS MATERIALIZED (
    SELECT rowid AS card,x_post_id FROM main.reader_entries
    WHERE kind<>'hidden' AND kind='group' AND activity_at>=?
  )
  SELECT e.rowid FROM posts p CROSS JOIN main.reader_entries e ON e.root_post_id=p.id
    WHERE p.context_only=0 AND COALESCE(p.published_at,p.collected_at)>=? AND e.kind<>'hidden'
  UNION ALL SELECT card FROM groups_in_range
  UNION ALL SELECT c.rowid FROM groups_in_range g CROSS JOIN main.reader_entries c
    ON c.parent_x_post_id=g.x_post_id WHERE c.self_eligible=1
)`;

// Readers during maintenance, and a worker racing an ingest, cannot repair the
// persistent index. Keep any such repair in this connection's read snapshot.
export function prepareReadOnlyReaderTrees(db:DatabaseSync,cutoff?:string){
  const legacy=readerTreeVersion(db)<READER_TREE_VERSION;
  const installed=!legacy&&db.prepare("SELECT 1 FROM main.sqlite_master WHERE name='reader_entries'").get();
  if(installed&&!db.prepare('SELECT 1 FROM main.reader_tree_dirty LIMIT 1').get())return;
  createProjectionTables(db,true);
  if(installed){
    const copy='INSERT INTO temp.reader_entries SELECT * FROM main.reader_entries';
    if(cutoff)db.prepare(`${copy} ${datedSnapshot}`).run(cutoff,cutoff);
    else db.exec(copy);
    db.exec('INSERT INTO temp.reader_tree_dirty SELECT key FROM main.reader_tree_dirty');
  }else db.exec('INSERT INTO temp.reader_tree_dirty SELECT x_post_id FROM timeline_entries');
  refreshReaderTrees(db,!installed,legacy);
}

// The direct-link index is also used by collection and by old topic snapshots.
// Keep the reader's bounded cards separately; only structural changes dirty them.
export function installReaderTrees(db:DatabaseSync,rebuild=false){
  const exists=db.prepare("SELECT 1 FROM sqlite_master WHERE name='reader_entries'").get();
  if(exists&&!rebuild)return;
  createProjectionTables(db,false);
  db.exec(`    CREATE TRIGGER IF NOT EXISTS reader_tree_insert AFTER INSERT ON timeline_entries BEGIN
      INSERT INTO reader_tree_dirty VALUES(NEW.x_post_id) ON CONFLICT(key) DO NOTHING;
    END;
    CREATE TRIGGER IF NOT EXISTS reader_tree_change AFTER UPDATE OF root_post_id,parent_x_post_id,self_eligible,own_at ON timeline_entries
      WHEN NEW.root_post_id IS NOT OLD.root_post_id OR NEW.parent_x_post_id IS NOT OLD.parent_x_post_id OR NEW.self_eligible<>OLD.self_eligible OR NEW.own_at IS NOT OLD.own_at BEGIN
      INSERT INTO reader_tree_dirty VALUES(NEW.x_post_id) ON CONFLICT(key) DO NOTHING;
      INSERT INTO reader_tree_dirty SELECT OLD.parent_x_post_id WHERE OLD.parent_x_post_id IS NOT NULL ON CONFLICT(key) DO NOTHING;
    END;
    CREATE TRIGGER IF NOT EXISTS reader_tree_delete AFTER DELETE ON timeline_entries BEGIN
      INSERT INTO reader_tree_dirty VALUES(OLD.x_post_id) ON CONFLICT(key) DO NOTHING;
      INSERT INTO reader_tree_dirty SELECT OLD.parent_x_post_id WHERE OLD.parent_x_post_id IS NOT NULL ON CONFLICT(key) DO NOTHING;
    END;
    CREATE TRIGGER IF NOT EXISTS reader_tree_filter AFTER UPDATE OF category,quality_score,source_ids_json,is_read ON posts
      WHEN OLD.category IS NOT NEW.category OR OLD.quality_score IS NOT NEW.quality_score OR OLD.source_ids_json IS NOT NEW.source_ids_json OR (OLD.is_read<>0 AND NEW.is_read=0) BEGIN
      UPDATE reader_entries SET member_revision=member_revision+1 WHERE x_post_id IN
        (NEW.x_post_id,(SELECT parent_x_post_id FROM reader_entries WHERE x_post_id=NEW.x_post_id));
    END;
    DELETE FROM reader_entries;
    INSERT OR IGNORE INTO reader_tree_dirty SELECT x_post_id FROM timeline_entries;`);
  refreshReaderTrees(db,true);
}

export function refreshReaderTrees(db:DatabaseSync,initial=false,legacyReadOnly=false) {
  if(!db.prepare('SELECT 1 FROM reader_tree_dirty LIMIT 1').get())return;
  db.exec('SAVEPOINT refresh_reader_trees');
  try {
    // UNION also stops malformed cycles. Seed both sides of a removed edge so
    // a split, deletion or newly discovered ancestor repairs both components.
    if(!initial)db.exec(`WITH RECURSIVE connected(key) AS (
        SELECT key FROM reader_tree_dirty UNION SELECT e.parent_x_post_id FROM connected n
        JOIN timeline_entries e ON e.x_post_id=n.key WHERE e.parent_x_post_id IS NOT NULL
        UNION SELECT e.x_post_id FROM connected n JOIN timeline_entries e ON e.parent_x_post_id=n.key
      ) INSERT OR IGNORE INTO reader_tree_dirty SELECT key FROM connected`);
    const source=initial?'timeline_entries e':'reader_tree_dirty d CROSS JOIN timeline_entries e ON e.x_post_id=d.key';
    const rows=db.prepare(legacyReadOnly
      ? `SELECT p.x_post_id AS key,${timelineParentSql('p')} AS parent,p.id AS id,p.context_only=0 AS eligible,
          COALESCE(p.published_at,p.collected_at) AS time FROM posts p`
      : `SELECT ${fields} FROM ${source}`).all() as NodeRow[];
    const byKey=new Map(rows.map(row=>[row.key,row]));
    const cards=cutDiscussionTrees(rows.map(row=>({key:row.key,parent:row.parent,time:row.time??'',id:row.id??0,contextOnly:row.id!==null&&!row.eligible})));
    const anchors=new Map(cards.map(card=>[card.key,card]));
    db.exec('DELETE FROM reader_entries WHERE x_post_id IN (SELECT key FROM reader_tree_dirty)');
    const version=Number(db.prepare('SELECT content_revision FROM timeline_index_state WHERE slot=1').get()!.content_revision)+1;
    const write=db.prepare('INSERT INTO reader_entries VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?)');
    const paths=new Map<string,string>();
    const descending=(n:number)=>(Number.MAX_SAFE_INTEGER-n).toString().padStart(17,'0');
    for(const card of cards)for(const member of card.members){
      if(card.sharedRoot&&member.depth===0)continue;
      const row=byKey.get(member.key),anchor=anchors.get(member.key);
      const descendants=anchor?.members.slice(1)??[];
      let count=0,activity:string|null=null;
      for(const child of descendants){
        const info=byKey.get(child.key);
        if(!info?.eligible)continue;
        count++;
        if(info.time&&(!activity||info.time>activity))activity=info.time;
      }
      const kind=descendants.length?'group':anchor&&row?.eligible?'single':'hidden';
      const path=member.depth?(member.parent===card.key?'':paths.get(member.parent!)??'')+'/'+descending(Date.parse(row?.time??'')||0)+descending(row?.id??0):'';
      paths.set(member.key,path);
      write.run(member.key,row?.id??null,member.depth?card.key:null,member.parent,row?.eligible??0,row?.time??null,
        count,activity??row?.time??null,kind,member.depth,member.position,path,version);
    }
    db.exec('DELETE FROM reader_tree_dirty; RELEASE refresh_reader_trees');
  }catch(error){db.exec('ROLLBACK TO refresh_reader_trees; RELEASE refresh_reader_trees');throw error;}
}
