import { existsSync } from 'node:fs';
import { DatabaseSync } from 'node:sqlite';
import { setTimeout as sleep } from 'node:timers/promises';
import { workerData } from 'node:worker_threads';
import { indexSearchBatch } from './reader-search-index.ts';

// Separate from the query-only search worker. Release the write lock between
// batches so ingestion, reading and translations can proceed during upgrades.
const db = new DatabaseSync(workerData.dbFile);
try {
  db.exec('PRAGMA busy_timeout=500; PRAGMA synchronous=NORMAL');
  while (!existsSync(workerData.dbFile+'.timeline-maintenance')) {
    try {
      if (!indexSearchBatch(db)) break;
      await sleep(40);
    } catch (error) {
      if ((error as {errcode?:number}).errcode !== 5) throw error;
      await sleep(1000);
    }
  }
} finally {
  db.close();
}
