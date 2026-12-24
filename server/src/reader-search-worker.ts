import { parentPort, workerData } from 'node:worker_threads';
import { DatabaseSync } from 'node:sqlite';
import { postSelect } from './post-select.ts';
import { searchTimeline } from './search-timeline.ts';

export type SearchRequest = Parameters<typeof searchTimeline>[1] & {
  orderBy: string;
  categories?: { sql: string; values: (number | string)[] };
};

// Keep the expensive literal scan, its counts and the matching page on one
// read snapshot. Importing db.ts here would also run startup migrations.
function readPage(db: DatabaseSync, input: SearchRequest) {
  const start = performance.now();
  db.exec('BEGIN');
  try {
    const categoryStats = input.categories
      ? db.prepare(input.categories.sql).all(...input.categories.values) as {category:string;count:number}[]
      : [];
    const { ids, total, unreadTotal, qualityStats, unscoredCount } = searchTimeline(db, input);
    const rows = ids.length
      ? db.prepare(`${postSelect} WHERE p.id IN (${ids.map(() => '?').join(',')}) ORDER BY ${input.orderBy}`).all(...ids)
      : [];
    db.exec('COMMIT');
    return { total, unreadTotal, qualityStats, unscoredCount, categoryStats, rows, ms: performance.now() - start };
  } catch (error) {
    if (db.isTransaction) db.exec('ROLLBACK');
    throw error;
  }
}
export type SearchPage = ReturnType<typeof readPage>;

const db = new DatabaseSync(workerData.dbFile, { readOnly: true });
db.exec('PRAGMA busy_timeout=5000; PRAGMA query_only=ON');
parentPort!.on('message', (input: SearchRequest) => {
  try {
    parentPort!.postMessage(readPage(db, input));
  } catch {
    parentPort!.postMessage(null);
  }
});
