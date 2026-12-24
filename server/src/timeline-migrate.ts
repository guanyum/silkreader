import { DatabaseSync, backup } from 'node:sqlite';
import { createHash, randomUUID } from 'node:crypto';
import { chmodSync, closeSync, existsSync, fsyncSync, linkSync, openSync, realpathSync, unlinkSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { legacyTimelineSchemaProbe } from './post-select.js';
import { rebuildTimelineIndex, timelineReady, verifyTimelineIndex } from './timeline-index.js';

const quote=(name:string)=>`"${name.replaceAll('"','""')}"`;
type TableDigest={name:string;columns:string[];rows:number;sha256:string};
function businessTables(db:DatabaseSync) {
  return (db.prepare("SELECT name FROM sqlite_master WHERE type='table' AND name NOT LIKE 'sqlite_%' AND name NOT IN ('aggregate_posts','aggregate_dirty','timeline_entries','reader_entries','reader_tree_dirty','timeline_index_state','timeline_changes','post_reference_snapshots') ORDER BY name").all() as {name:string}[]).map(row=>row.name)
    .concat(db.prepare("SELECT 1 FROM sqlite_master WHERE name='sqlite_sequence'").get()?['sqlite_sequence']:[]);
}
function tableDigest(db:DatabaseSync,name:string):TableDigest {
  const columns=(db.prepare(`PRAGMA table_info(${quote(name)})`).all() as {name:string;pk:number}[]);
  const names=columns.map(column=>column.name),primary=columns.filter(column=>column.pk>0).sort((a,b)=>a.pk-b.pk).map(column=>quote(column.name));
  const order=primary.length?primary.join(','):names.map(quote).join(',');
  const statement=db.prepare(`SELECT ${names.map(quote).join(',')} FROM ${quote(name)} ORDER BY ${order}`);statement.setReadBigInts(true);
  const hash=createHash('sha256').update(JSON.stringify(names)+'\n');let rows=0;
  for(const row of statement.iterate()){
    const values=names.map(name=>{
      const value=row[name];
      if(value===null)return ['null'];
      if(typeof value==='bigint')return ['integer',value.toString()];
      if(value instanceof Uint8Array)return ['blob',Buffer.from(value).toString('hex')];
      return [typeof value,value];
    });
    hash.update(JSON.stringify(values)+'\n');rows++;
  }
  return {name,columns:names,rows,sha256:hash.digest('hex')};
}
function foreignKeys(db:DatabaseSync) {
  return new Set(db.prepare('PRAGMA foreign_key_check').all().map(row=>JSON.stringify([row.table,row.rowid,row.parent,row.fkid])));
}
function integrity(db:DatabaseSync) {
  const rows=db.prepare('PRAGMA integrity_check').all();
  if(rows.length!==1||Object.values(rows[0])[0]!=='ok')throw new Error('Database integrity check failed');
}
function safeDestination(value:string) {
  const resolved=path.resolve(value),parent=realpathSync(path.dirname(resolved));
  return path.join(parent,path.basename(resolved));
}

/** Requires stopped writers. Creates a verified, standalone candidate; never installs it. */
export async function migrateTimeline(input:string,output:string,reportPath:string,options:{projectionOnly?:boolean;onProgress?:(phase:string,elapsedMs:number)=>void}={}) {
  const sourcePath=realpathSync(input),destination=safeDestination(output),report=safeDestination(reportPath);
  if(new Set([sourcePath,destination,report]).size!==3)throw new Error('Input, output and report paths must differ');
  if(existsSync(destination)||existsSync(report))throw new Error('Refusing to overwrite output or report');
  const started=Date.now(),monotonicStarted=performance.now(),staging=path.join(path.dirname(destination),`.timeline-migration-${randomUUID()}.sqlite`);
  const progress=(phase:string)=>options.onProgress?.(phase,Math.round(performance.now()-monotonicStarted));
  const reportFd=openSync(report,'wx',0o600);
  let source:DatabaseSync|undefined,candidate:DatabaseSync|undefined,success=false,published=false;
  try {
    const stagingFd=openSync(staging,'wx',0o600);closeSync(stagingFd);
    source=new DatabaseSync(sourcePath,{readOnly:true});
    progress('backup');
    // Pin one read snapshot across asynchronous backup batches. A standalone
    // read-only WAL source can otherwise restart each SQLite backup step.
    source.exec('BEGIN');source.prepare('SELECT count(*) FROM sqlite_master').get();
    let remaining=Infinity,progressedAt=Date.now();
    await backup(source,staging,{rate:1024,progress:({remainingPages})=>{
      if(remainingPages<remaining){remaining=remainingPages;progressedAt=Date.now();}
      else if(Date.now()-progressedAt>30_000)throw new Error('Source backup made no progress; migration refused');
    }});
    source.exec('ROLLBACK');source.close();source=undefined;
    chmodSync(staging,0o600);
    candidate=new DatabaseSync(staging);
    // Give verification's repeated B-tree lookups a 64 MiB page-cache target.
    // This changes only the disposable connection, not the database format.
    candidate.exec('PRAGMA journal_mode=DELETE; PRAGMA foreign_keys=ON; PRAGMA busy_timeout=5000; PRAGMA cache_size=-65536');
    if(timelineReady(candidate))throw new Error('Source is already migrated; refusing to rerun historical migration');
    if(!options.projectionOnly){
      try{candidate.prepare(legacyTimelineSchemaProbe);}catch{throw new Error('Source reader schema predates the supported release; upgrade an isolated copy with the previous release before timeline migration');}
    }
    progress('integrity-before');integrity(candidate);
    progress('business-digest-before');
    const before=businessTables(candidate).map(name=>tableDigest(candidate!,name)),beforeForeignKeys=foreignKeys(candidate);
    // Pin the exact copied source snapshot, not a later read of a changing source file.
    progress('legacy-snapshots-before');
    const oldAggregateColumns=candidate.prepare("SELECT 1 FROM sqlite_master WHERE type='table' AND name='aggregate_posts'").get()
      ?(candidate.prepare('PRAGMA table_info(aggregate_posts)').all() as {name:string}[]).map(row=>row.name):[];
    const legacyExpression=`json_object(${oldAggregateColumns.flatMap(name=>[`'${name.replaceAll("'","''")}'`,quote(name)]).join(',')})`;
    const legacyHash=createHash('sha256');let legacyCount=0;
    if(oldAggregateColumns.length)for(const row of candidate.prepare(`SELECT x_post_id,${legacyExpression} AS payload FROM aggregate_posts ORDER BY x_post_id`).iterate()){legacyHash.update(JSON.stringify([row.x_post_id,row.payload])+'\n');legacyCount++;}
    const oldSnapshotHash=legacyHash.digest('hex');
    progress('rebuild-index');
    const migrateStarted=Date.now();candidate.exec('BEGIN IMMEDIATE');
    try{rebuildTimelineIndex(candidate);candidate.exec('COMMIT');}catch(error){candidate.exec('ROLLBACK');throw error;}
    const migratedAt=Date.now();progress('business-digest-after');
    const after=businessTables(candidate).map(name=>tableDigest(candidate!,name));
    if(JSON.stringify(before)!==JSON.stringify(after))throw new Error('Business data changed during migration');
    progress('legacy-snapshots-after');
    const preservedHash=createHash('sha256');let preservedCount=0;
    for(const row of candidate.prepare('SELECT x_post_id,legacy_json FROM post_reference_snapshots WHERE legacy_json IS NOT NULL ORDER BY x_post_id').iterate()){preservedHash.update(JSON.stringify([row.x_post_id,row.legacy_json])+'\n');preservedCount++;}
    if(preservedCount!==legacyCount||preservedHash.digest('hex')!==oldSnapshotHash)throw new Error('Legacy root snapshots were not preserved exactly');
    const afterForeignKeys=foreignKeys(candidate);
    if([...afterForeignKeys].some(violation=>!beforeForeignKeys.has(violation)))throw new Error('New foreign key violations after migration');
    // Add only the new topic input permission; all historical rows keep the ordinary scope.
    const topicTable=candidate.prepare("SELECT 1 FROM sqlite_master WHERE type='table' AND name='topic_compaction_members'").get();
    if(topicTable&&!candidate.prepare('PRAGMA table_info(topic_compaction_members)').all().some(column=>column.name==='allow_context_root'))candidate.exec('ALTER TABLE topic_compaction_members ADD COLUMN allow_context_root INTEGER NOT NULL DEFAULT 0');
    progress('integrity-after');integrity(candidate);progress('verify-index');verifyTimelineIndex(candidate);
    if(!timelineReady(candidate))throw new Error('Timeline index is not ready');
    const entries=candidate.prepare('SELECT kind,count(*) AS count FROM timeline_entries GROUP BY kind ORDER BY kind').all();
    candidate.close();candidate=undefined;
    if(existsSync(`${staging}-wal`))throw new Error('Candidate still depends on a WAL file');

    const result={version:1,status:'verified',readerSchemaChecked:!options.projectionOnly,businessTables:before,legacySnapshots:legacyCount,legacySnapshotSha256:oldSnapshotHash,foreignKeyViolations:afterForeignKeys.size,entries,migrationMs:migratedAt-migrateStarted,totalMs:Date.now()-started};
    writeFileSync(reportFd,JSON.stringify(result,null,2)+'\n');fsyncSync(reportFd);
    const candidateFd=openSync(staging,'r');try{fsyncSync(candidateFd);}finally{closeSync(candidateFd);}
    linkSync(staging,destination);published=true;unlinkSync(staging);
    for(const directory of new Set([path.dirname(destination),path.dirname(report)])){const fd=openSync(directory,'r');try{fsyncSync(fd);}finally{closeSync(fd);}}
    success=true;
    progress('verified');
    return result;
  } finally {
    candidate?.close();source?.close();closeSync(reportFd);
    if(!success){for(const file of [staging,`${staging}-wal`,`${staging}-shm`,`${staging}-journal`,...(published?[destination]:[]),report])if(existsSync(file))unlinkSync(file);}
  }
}

if(process.argv[1]&&path.resolve(process.argv[1])===fileURLToPath(import.meta.url)){
  const args=process.argv.slice(2),read=(name:string)=>{const index=args.indexOf(name);if(index<0||!args[index+1]||args[index+1].startsWith('--'))throw new Error(`Missing ${name}`);return args[index+1];};
  try {
    if(args.length!==6||args.filter(arg=>arg.startsWith('--')).sort().join(',')!=='--input,--output,--report')throw new Error('Usage: timeline-migrate --input original.sqlite --output candidate.sqlite --report report.json');
    const result=await migrateTimeline(read('--input'),read('--output'),read('--report'),{onProgress:(phase,elapsedMs)=>process.stderr.write(JSON.stringify({event:'silk_timeline_migration',phase,elapsedMs})+'\n')});
    process.stdout.write(JSON.stringify({status:result.status,entries:result.entries,legacySnapshots:result.legacySnapshots,totalMs:result.totalMs})+'\n');
  }catch(error){process.stderr.write(`${error instanceof Error?error.message:'Migration failed'}\n`);process.exitCode=1;}
}
