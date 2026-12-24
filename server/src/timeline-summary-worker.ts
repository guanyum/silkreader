import { parentPort, workerData } from 'node:worker_threads';
import { DatabaseSync } from 'node:sqlite';
import { prepareReadOnlyReaderTrees } from './reader-tree-index.ts';
import { queryTimelineSummary, timelineCutoff } from './timeline-query.ts';

const db=new DatabaseSync(workerData.dbFile,{readOnly:true});
try {
  db.exec('PRAGMA busy_timeout=5000; BEGIN');
  const {query}=workerData;
  const at=Date.now();
  prepareReadOnlyReaderTrees(db,timelineCutoff(query,at)??undefined);
  db.exec('PRAGMA query_only=ON');
  const summary=queryTimelineSummary(db,query,at);
  db.exec('COMMIT');
  parentPort!.postMessage({ok:true,value:summary});
} catch {
  parentPort!.postMessage({ok:false});
} finally { db.close(); }
