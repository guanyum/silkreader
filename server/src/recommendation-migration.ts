import { DatabaseSync } from 'node:sqlite';
import { randomUUID, createHash } from 'node:crypto';
import { mkdirSync, copyFileSync, chmodSync, statSync, writeFileSync, constants, openSync, readSync, closeSync, fsyncSync, writeSync } from 'node:fs';
import { dirname, join } from 'node:path';

const version = 'topic-recommendation-v1';
const additions = [
  ['topic_compaction_jobs','profile_json','TEXT'],
  ['topic_compaction_jobs','profile_version','TEXT'],
  ['topic_compaction_jobs','profile_hash','TEXT'],
  ['topic_compaction_jobs','recommendation_order','INTEGER'],
  ['posts','is_recommended','INTEGER CHECK(is_recommended IN (0,1))'],
  ['posts','recommendation_job_id','TEXT REFERENCES topic_compaction_jobs(id) ON DELETE SET NULL'],
] as const;
const columns = (db:DatabaseSync, table:string) => new Set(db.prepare(`PRAGMA table_info(${table})`).all().map(row=>String(row.name)));
const pending = (db:DatabaseSync) => additions.some(([table,name])=>!columns(db,table).has(name)) || !db.prepare("SELECT 1 FROM sqlite_master WHERE type='index' AND name='idx_topic_recommendation_order'").get();
const integrity = (db:DatabaseSync) => {
  const result=db.prepare('PRAGMA integrity_check').all();
  if(result.length!==1||Object.values(result[0])[0]!=='ok')throw new Error('Recommendation migration integrity check failed');
};
function backupHash(file:string) {
  const fd=openSync(file,'r'),hash=createHash('sha256'),buffer=Buffer.alloc(1024*1024);
  try{fsyncSync(fd);let bytes:number;while((bytes=readSync(fd,buffer,0,buffer.length,null))>0)hash.update(buffer.subarray(0,bytes));return hash.digest('hex');}finally{closeSync(fd);}
}
function phase(stage:string,started:number) {
  // Synchronous stderr makes the bounded, data-free checkpoint visible even during SQLite work.
  try{writeSync(2,JSON.stringify({event:'recommendation-schema-migration',stage,at:new Date().toISOString(),elapsedMs:Date.now()-started})+'\n');}catch{/* Observability must not fail an otherwise valid migration or startup. */}
}
const snapshots=new WeakMap<DatabaseSync,{backupFile:string;rehearsalFile:string;metadataFile:string;started:number}>();
/** Run before the ordinary startup schema helpers touch an existing disk database. */
export function prepareRecommendationMigration(db:DatabaseSync) {
  if(snapshots.has(db)||!db.prepare("SELECT 1 FROM sqlite_master WHERE type='table' AND name='posts'").get()||!pending(db))return;
  const file=String(db.prepare('PRAGMA database_list').all().find(row=>row.name==='main')?.file||'');
  if(!file)return;
  const started=Date.now(),directory=join(dirname(file),'backups');mkdirSync(directory,{recursive:true});
  const stem=`before-${version}-${Date.now()}-${randomUUID()}`;
  const backupFile=join(directory,`${stem}.sqlite`),rehearsalFile=join(directory,`${stem}.rehearsal.sqlite`),metadataFile=join(directory,`${stem}.json`);
  phase('backup-start',started);
  db.prepare('VACUUM main INTO ?').run(backupFile);chmodSync(backupFile,0o600);
  phase('backup-written',started);
  const backup=new DatabaseSync(backupFile,{readOnly:true});
  try{integrity(backup);if(backup.prepare('PRAGMA foreign_key_check').all().length)throw new Error('Recommendation backup has foreign key errors');}finally{backup.close();}
  phase('backup-verified',started);
  snapshots.set(db,{backupFile,rehearsalFile,metadataFile,started});
}
export type RecommendationMigrationStatus = {version:string;backupVerified:boolean;rehearsalVerified:boolean;elapsedMs:number;completedAt:string;mode:string;schemaVerified:boolean};
export function recommendationMigrationStatus(db:DatabaseSync):RecommendationMigrationStatus|null {
  if(!db.prepare("SELECT 1 FROM sqlite_master WHERE type='table' AND name='silk_schema_migrations'").get())return null;
  const row=db.prepare('SELECT evidence_json FROM silk_schema_migrations WHERE version=?').get(version);
  return row?JSON.parse(String(row.evidence_json)):null;
}
function apply(db:DatabaseSync,status:RecommendationMigrationStatus,started=Date.now()) {
  db.exec('BEGIN IMMEDIATE');
  try {
    for(const [table,name,definition]of additions)if(!columns(db,table).has(name))db.exec(`ALTER TABLE ${table} ADD COLUMN ${name} ${definition}`);
    db.exec('CREATE UNIQUE INDEX IF NOT EXISTS idx_topic_recommendation_order ON topic_compaction_jobs(recommendation_order) WHERE recommendation_order IS NOT NULL');
    if(pending(db))throw new Error('Recommendation migration schema verification failed');
    integrity(db);
    if(db.prepare('PRAGMA foreign_key_check').all().length)throw new Error('Recommendation migration foreign key check failed');
    status.schemaVerified=true;status.elapsedMs=Date.now()-started;status.completedAt=new Date().toISOString();
    db.exec('CREATE TABLE IF NOT EXISTS silk_schema_migrations(version TEXT PRIMARY KEY,evidence_json TEXT NOT NULL)');
    db.prepare('INSERT OR REPLACE INTO silk_schema_migrations(version,evidence_json) VALUES(?,?)').run(version,JSON.stringify(status));
    db.exec('COMMIT');
  } catch(error) { db.exec('ROLLBACK');throw error; }
}
/** Synchronous startup gate: disk snapshot and rehearsal finish before any new ALTER. */
export function migrateRecommendationSchema(db:DatabaseSync,options:{freshDatabase?:boolean}={}) {
  if(!pending(db))return recommendationMigrationStatus(db);
  const started=Date.now();
  const file=String(db.prepare('PRAGMA database_list').all().find(row=>row.name==='main')?.file||'');
  const status:RecommendationMigrationStatus={version,backupVerified:false,rehearsalVerified:false,elapsedMs:0,completedAt:'',schemaVerified:false,mode:file?(options.freshDatabase?'fresh':'upgrade'):'memory'};
  if(file&&!options.freshDatabase) {
    prepareRecommendationMigration(db);
    const snapshot=snapshots.get(db);if(!snapshot)throw new Error('Recommendation migration backup missing');
    const {backupFile,rehearsalFile,metadataFile}=snapshot;
    status.backupVerified=true;
    phase('rehearsal-start',snapshot.started);
    copyFileSync(backupFile,rehearsalFile,constants.COPYFILE_EXCL);chmodSync(rehearsalFile,0o600);
    const rehearsal=new DatabaseSync(rehearsalFile);
    try {
      rehearsal.exec('PRAGMA foreign_keys=ON');
      // Very old databases may predate topic tables; reproduce only the current prerequisite table schema.
      if(!rehearsal.prepare("SELECT 1 FROM sqlite_master WHERE type='table' AND name='topic_compaction_jobs'").get()){
        const definition=db.prepare("SELECT sql FROM sqlite_master WHERE type='table' AND name='topic_compaction_jobs'").get();
        if(!definition?.sql)throw new Error('Topic migration prerequisite missing');
        rehearsal.exec(String(definition.sql));
      }
      // apply verifies integrity and zero FK errors inside its transaction; do not repeat full scans.
      apply(rehearsal,{...status,mode:'rehearsal'});
    } finally {rehearsal.close();}
    status.rehearsalVerified=true;
    phase('rehearsal-verified',snapshot.started);
    writeFileSync(metadataFile,JSON.stringify({version,backupFile,rehearsalFile,backupBytes:statSync(backupFile).size,backupSha256:backupHash(backupFile),backupVerified:true,rehearsalVerified:true,createdAt:new Date().toISOString()})+'\n',{flag:'wx',mode:0o600});
  }
  if(status.mode==='upgrade')phase('live-start',snapshots.get(db)?.started??started);
  apply(db,status,snapshots.get(db)?.started??started);
  if(status.mode==='upgrade')phase('live-verified',snapshots.get(db)?.started??started);
  return status;
}
