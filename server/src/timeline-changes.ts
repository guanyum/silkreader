// One bounded record per content revision, committed with the post mutation.
// No bodies or reference snapshots are copied into this disposable journal.
export const TIMELINE_CHANGE_LIMIT = 4096;
export const timelineChangesSchema = `CREATE TABLE IF NOT EXISTS timeline_changes(
  revision INTEGER PRIMARY KEY, kind TEXT NOT NULL, before_json TEXT NOT NULL, after_json TEXT NOT NULL
);`;
const entries = (keys:string) => `(SELECT COALESCE(json_group_array(json_object('key',x_post_id,'kind',kind,'time',activity_at,'members',member_count)),'[]') FROM timeline_entries WHERE x_post_id IN (${keys}))`;
const post = (alias:string) => `json_object('context',${alias}.context_only,'read',${alias}.is_read,'category',${alias}.category,'score',${alias}.quality_score,'sources',${alias}.source_ids_json)`;
export const beginTimelineChange = (keys:string) => `INSERT INTO timeline_changes VALUES((SELECT content_revision+1 FROM timeline_index_state WHERE slot=1),'structure',${entries(keys)},'[]');`;
export const finishTimelineChange = (keys:string) => `UPDATE timeline_changes SET after_json=${entries(keys)} WHERE revision=(SELECT content_revision+1 FROM timeline_index_state WHERE slot=1);`;
export const recordTimelineFilterChange = (parent:string) => `INSERT INTO timeline_changes VALUES(
  (SELECT content_revision+1 FROM timeline_index_state WHERE slot=1),'filter',
  json_object('post',json(${post('OLD')}),'self',OLD.x_post_id,'parent',${parent},'entries',json(${entries(`NEW.x_post_id,${parent}`)})),
  json_object('post',json(${post('NEW')}))
);`;
export const pruneTimelineChanges = `
  UPDATE timeline_changes SET kind='opaque',before_json='[]',after_json='[]'
    WHERE revision=(SELECT content_revision FROM timeline_index_state WHERE slot=1) AND length(CAST(before_json AS BLOB))+length(CAST(after_json AS BLOB))>8192;
  DELETE FROM timeline_changes WHERE revision<=(SELECT content_revision-${TIMELINE_CHANGE_LIMIT} FROM timeline_index_state WHERE slot=1);`;
