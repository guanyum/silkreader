import type {DatabaseSync} from 'node:sqlite';

/** The SQL counterpart of aggregateKeyFor. Keep migration and triggers identical. */
export function timelineParentSql(alias: string) {
  const valid = (column: string) => `(${column} IS NOT NULL AND length(${column}) BETWEEN 1 AND 30 AND ${column} NOT GLOB '*[^0-9]*' AND ${column}<>${alias}.x_post_id)`;
  return `CASE WHEN ${valid(`${alias}.reply_to_x_post_id`)} THEN ${alias}.reply_to_x_post_id WHEN ${valid(`${alias}.quoted_x_post_id`)} THEN ${alias}.quoted_x_post_id ELSE NULL END`;
}

// The underlying timeline schema is unchanged. Track the derived projection
// separately so an old database can still be opened in maintenance mode.
export const READER_TREE_VERSION=2;

export function readerTreeVersion(db:DatabaseSync){
  return Number(db.prepare('SELECT * FROM timeline_index_state WHERE slot=1').get()?.reader_tree_version??1);
}
