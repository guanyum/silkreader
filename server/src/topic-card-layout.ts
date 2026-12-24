import type {DatabaseSync} from 'node:sqlite';
import {cutDiscussionTrees,type DiscussionCard} from './discussion-tree.ts';
import {timelineParentSql} from './timeline-index.ts';
import {refreshReaderTrees} from './reader-tree-index.ts';
import type {TopicPostLink} from './topic-group-assignment.js';

export function installTopicCardSchema(db:DatabaseSync){
  db.exec(`CREATE TABLE IF NOT EXISTS topic_card_nodes(
    job_id TEXT NOT NULL REFERENCES topic_compaction_jobs(id) ON DELETE CASCADE,
    topic_id INTEGER NOT NULL,card_key TEXT NOT NULL,node_key TEXT NOT NULL,parent_key TEXT,
    depth INTEGER NOT NULL,position INTEGER NOT NULL,is_owner INTEGER NOT NULL,shared_root INTEGER NOT NULL,
    appended INTEGER NOT NULL DEFAULT 0,was_group INTEGER NOT NULL DEFAULT 0,
    PRIMARY KEY(job_id,topic_id,card_key,node_key)) WITHOUT ROWID;
    CREATE INDEX IF NOT EXISTS idx_topic_card_node ON topic_card_nodes(node_key,job_id);
    CREATE UNIQUE INDEX IF NOT EXISTS idx_topic_card_owner ON topic_card_nodes(job_id,node_key) WHERE is_owner=1;
    CREATE INDEX IF NOT EXISTS idx_topic_card_children ON topic_card_nodes(job_id,topic_id,card_key,parent_key,position);
    CREATE TABLE IF NOT EXISTS topic_card_additions(
      job_id TEXT NOT NULL REFERENCES topic_compaction_jobs(id) ON DELETE CASCADE,node_key TEXT NOT NULL,
      topic_id INTEGER NOT NULL,post_id INTEGER NOT NULL,PRIMARY KEY(job_id,node_key),UNIQUE(job_id,post_id)) WITHOUT ROWID;
    CREATE INDEX IF NOT EXISTS idx_topic_card_additions_topic ON topic_card_additions(job_id,topic_id,post_id);
    CREATE TABLE IF NOT EXISTS topic_card_growth(
      job_id TEXT NOT NULL REFERENCES topic_compaction_jobs(id) ON DELETE CASCADE,node_key TEXT NOT NULL,
      observed_at TEXT NOT NULL,PRIMARY KEY(job_id,node_key)) WITHOUT ROWID;
    CREATE TABLE IF NOT EXISTS topic_read_actions(
      job_id TEXT NOT NULL REFERENCES topic_compaction_jobs(id) ON DELETE CASCADE,topic_id INTEGER NOT NULL,
      view_token TEXT NOT NULL,action_key TEXT NOT NULL,affected INTEGER NOT NULL,expires_at INTEGER NOT NULL,
      PRIMARY KEY(job_id,topic_id,view_token,action_key)) WITHOUT ROWID;
    CREATE INDEX IF NOT EXISTS idx_topic_read_action_expiry ON topic_read_actions(expires_at);
    CREATE TABLE IF NOT EXISTS topic_card_layouts(job_id TEXT PRIMARY KEY REFERENCES topic_compaction_jobs(id) ON DELETE CASCADE);`);
}

// Restrict a snapshot to the ordinary cards containing the selected posts.
// Include the whole parent path, including context-only hops.
export function candidateCards(db:DatabaseSync,links:TopicPostLink[]):DiscussionCard[]{
  if(!db.prepare("SELECT 1 FROM sqlite_master WHERE name='reader_entries'").get()){
    return cutDiscussionTrees(links.map(p=>({key:p.postKey,parent:p.parentKey})));
  }
  refreshReaderTrees(db);
  const rows=db.prepare(`WITH RECURSIVE nodes(card,key) AS (
      SELECT COALESCE(e.parent_x_post_id,e.x_post_id),e.x_post_id FROM json_each(?) q JOIN reader_entries e ON e.x_post_id=q.value
      UNION SELECT n.card,e.direct_parent FROM nodes n JOIN reader_entries e ON e.x_post_id=n.key
        WHERE n.key<>n.card AND e.direct_parent IS NOT NULL
    ) SELECT n.card,n.key,e.direct_parent AS parent,e.tree_depth AS depth,e.tree_position AS position,
      root.parent_x_post_id IS NOT NULL AS shared
      FROM nodes n JOIN reader_entries e ON e.x_post_id=n.key JOIN reader_entries root ON root.x_post_id=n.card
      ORDER BY n.card,CASE WHEN n.card=n.key THEN 0 ELSE e.tree_position END`).all(JSON.stringify(links.map(l=>l.postKey))) as
      {card:string;key:string;parent:string|null;depth:number;position:number;shared:number}[];
  const cards=new Map<string,DiscussionCard>();
  for(const row of rows){
    let card=cards.get(row.card);
    if(!card){card={key:row.card,sharedRoot:!!row.shared,members:[]};cards.set(row.card,card);}
    const root=row.key===row.card;
    card.members.push({key:row.key,parent:root?null:row.parent,depth:root?0:row.depth,position:root?0:row.position});
  }
  return [...cards.values()];
}

export function saveTopicCards(db:DatabaseSync,job:string,cards:DiscussionCard[],topics:Map<string,number>){
  const insert=db.prepare('INSERT INTO topic_card_nodes(job_id,topic_id,card_key,node_key,parent_key,depth,position,is_owner,shared_root) VALUES(?,?,?,?,?,?,?,?,?)');
  for(const card of cards){
    const member=card.members.find(m=>!(m.depth===0&&card.sharedRoot)&&topics.has(m.key));
    if(!member)continue;
    const topic=topics.get(member.key)!;
    for(const m of card.members){
      const shared=m.depth===0&&card.sharedRoot;
      insert.run(job,topic,card.key,m.key,m.parent,m.depth,m.position,Number(!shared&&topics.has(m.key)),Number(shared&&topics.has(m.key)));
    }
  }
  db.prepare('INSERT INTO topic_card_layouts VALUES(?)').run(job);
}

// Old releases stored assignments but rendered the then-current direct links.
// Freeze exactly those direct cards before accepting any new collector writes.
export function freezeHistoricalCards(db:DatabaseSync){
  const schema=db.prepare("SELECT 1 FROM sqlite_master WHERE name='timeline_entries'").get();
  if(!schema && !db.prepare("SELECT 1 FROM pragma_table_info('posts') WHERE name='reply_to_x_post_id'").get())return;
  db.exec('SAVEPOINT freeze_historical_cards');
  try{
    const jobs=schema?db.prepare(`SELECT id FROM topic_compaction_jobs j WHERE status='succeeded'
      AND NOT EXISTS(SELECT 1 FROM topic_card_layouts l WHERE l.job_id=j.id)`).all() as {id:string}[]:[];
    const rows=jobs.length?db.prepare(`SELECT m.topic_id topic,e.x_post_id key,e.parent_x_post_id parent,e.kind
      FROM topic_compaction_members m JOIN posts p ON p.id=m.post_id JOIN timeline_entries e ON e.root_post_id=p.id
      WHERE m.job_id=? AND m.excluded_reason IS NULL AND m.topic_id IS NOT NULL
      ORDER BY e.own_at DESC,p.id DESC`):null;
    const insert=db.prepare(`INSERT INTO topic_card_nodes(job_id,topic_id,card_key,node_key,parent_key,depth,position,is_owner,shared_root,was_group)
      VALUES(?,?,?,?,?,?,?,?,?,?)`);
    for(const job of jobs){
      const members=rows!.all(job.id) as {topic:number;key:string;parent:string|null;kind:string}[];
      const byKey=new Map(members.map(m=>[m.key,m]));
      const roots=new Map<number,Set<string>>();
      const addRoot=(topic:number,key:string)=>{
        let keys=roots.get(topic);
        if(!keys){keys=new Set();roots.set(topic,keys);}
        keys.add(key);
      };
      for(const [i,m] of members.entries()){
        if(m.parent){
          addRoot(m.topic,m.parent);
          insert.run(job.id,m.topic,m.parent,m.key,m.parent,1,i+1,1,0,0);
        }
        if(!m.parent||m.kind==='group')addRoot(m.topic,m.key);
      }
      for(const [topic,keys] of roots)for(const key of keys){
        const m=byKey.get(key),owner=!!m&&!m.parent&&m.topic===topic;
        insert.run(job.id,topic,key,key,null,0,0,Number(owner),Number(!!m&&!owner),Number(m?.kind==='group'));
      }
      db.prepare('INSERT INTO topic_card_layouts VALUES(?)').run(job.id);
    }
    const parent=timelineParentSql('NEW');
    // Replace old quote-first growth rules without touching frozen layouts.
    if(db.prepare("SELECT 1 FROM sqlite_master WHERE type='trigger' AND name IN ('posts_topic_card_insert','posts_topic_card_link') AND instr(sql,?)=0").get(parent)){
      db.exec('DROP TRIGGER IF EXISTS posts_topic_card_insert; DROP TRIGGER IF EXISTS posts_topic_card_link');
    }
    const schedule=`INSERT INTO topic_card_growth(job_id,node_key,observed_at)
      SELECT DISTINCT n.job_id,NEW.x_post_id,strftime('%Y-%m-%dT%H:%M:%fZ','now')
      FROM topic_card_nodes n WHERE n.node_key=(${parent}) OR (n.node_key=NEW.x_post_id AND n.appended=1)
      ON CONFLICT(job_id,node_key) DO NOTHING;`;
    db.exec(`CREATE TRIGGER IF NOT EXISTS posts_topic_card_insert AFTER INSERT ON posts BEGIN ${schedule} END;
      CREATE TRIGGER IF NOT EXISTS posts_topic_card_link AFTER UPDATE OF quoted_x_post_id,reply_to_x_post_id,context_only ON posts
      WHEN OLD.quoted_x_post_id IS NOT NEW.quoted_x_post_id OR OLD.reply_to_x_post_id IS NOT NEW.reply_to_x_post_id
        OR OLD.context_only<>NEW.context_only BEGIN ${schedule} END;`);
    db.exec('RELEASE freeze_historical_cards');
  }catch(error){db.exec('ROLLBACK TO freeze_historical_cards; RELEASE freeze_historical_cards');throw error;}
}

// Only arrivals beneath a frozen node can extend a card. Draining downwards
// also catches a grandchild that was collected before its connecting parent.
export function appendTopicDescendants(db:DatabaseSync,job:string){
  if(!db.prepare('SELECT 1 FROM topic_card_growth WHERE job_id=? LIMIT 1').get(job))return;
  db.exec('SAVEPOINT append_topic_descendants');
  try{
    const pending=db.prepare('SELECT node_key key,observed_at at FROM topic_card_growth WHERE job_id=? ORDER BY observed_at,node_key').all(job) as {key:string;at:string}[];
    const seen=new Set<string>();
    const config=db.prepare('SELECT filter_json FROM topic_compaction_jobs WHERE id=?').get(job) as {filter_json:string};
    const filter=JSON.parse(config.filter_json) as {dateRange:string;inputScopeVersion?:string};
    const windowDays=parseInt(filter.dateRange,10);
    const node=db.prepare('SELECT root_post_id id,parent_x_post_id parent,own_at time FROM timeline_entries WHERE x_post_id=?');
    const existing=db.prepare('SELECT topic_id topic,appended FROM topic_card_nodes WHERE job_id=? AND node_key=? LIMIT 1');
    const destination=db.prepare(`SELECT n.topic_id topic,n.card_key card,n.depth FROM topic_card_nodes n
      WHERE job_id=? AND node_key=? ORDER BY (card_key=node_key) DESC,
      EXISTS(SELECT 1 FROM topic_compaction_members m JOIN posts p ON p.id=m.post_id WHERE m.job_id=n.job_id AND m.topic_id=n.topic_id AND p.x_post_id=n.node_key) DESC,
      is_owner DESC,topic_id,card_key LIMIT 1`);
    const addNode=db.prepare(`INSERT INTO topic_card_nodes(job_id,topic_id,card_key,node_key,parent_key,depth,position,is_owner,shared_root,appended)
      VALUES(?,?,?,?,?,?,(SELECT COALESCE(MAX(position),0)+1 FROM topic_card_nodes WHERE job_id=? AND topic_id=? AND card_key=? AND parent_key=?),1,0,1)`);
    const addMember=db.prepare(`INSERT INTO topic_card_additions(job_id,node_key,topic_id,post_id) VALUES(?,?,?,?)
      ON CONFLICT(job_id,node_key) DO UPDATE SET post_id=excluded.post_id`);
    const children=db.prepare('SELECT x_post_id key FROM timeline_entries WHERE parent_x_post_id=? AND root_post_id IS NOT NULL');
    function withinDateWindow(key:string,time:string|null,at:string){
      if(!Number.isFinite(windowDays))return true;
      const cutoff=Date.parse(at)-windowDays*86400000;
      if(Date.parse(time??'')>=cutoff)return true;
      // A matching follow-up can qualify via recent card activity even when
      // its own publication is older than the job's original time window.
      if(!filter.inputScopeVersion?.startsWith('unified-'))return false;
      const multilevel=filter.inputScopeVersion==='unified-v4';
      if(multilevel)refreshReaderTrees(db);
      const entries=multilevel?'reader_entries':'timeline_entries';
      return Boolean(db.prepare(`SELECT 1 FROM ${entries} child JOIN ${entries} card ON card.x_post_id=child.parent_x_post_id
        WHERE child.x_post_id=? AND card.activity_at>=?`).get(key,new Date(cutoff).toISOString()));
    }
    for(let i=0;i<pending.length;i++){
      const {key,at}=pending[i];
      if(seen.has(key))continue;
      const info=node.get(key) as {id:number|null;parent:string|null;time:string|null}|undefined;
      if(!info?.id)continue;
      let known=existing.get(job,key) as {topic:number;appended:number}|undefined;
      if(!known){
        if(!info.parent)continue;
        const parent=destination.get(job,info.parent) as {topic:number;card:string;depth:number}|undefined;
        if(!parent)continue;
        addNode.run(job,parent.topic,parent.card,key,info.parent,parent.depth+1,job,parent.topic,parent.card,info.parent);
        known={topic:parent.topic,appended:1};
        for(const child of children.all(key) as {key:string}[])pending.push({key:child.key,at});
      }
      seen.add(key);
      if(known.appended&&withinDateWindow(key,info.time,at)){
        addMember.run(job,key,known.topic,info.id);
      }
    }
    db.prepare('DELETE FROM topic_card_growth WHERE job_id=?').run(job);
    db.exec('RELEASE append_topic_descendants');
  }catch(error){db.exec('ROLLBACK TO append_topic_descendants; RELEASE append_topic_descendants');throw error;}
}
