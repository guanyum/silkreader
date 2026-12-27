import type { DatabaseSync } from 'node:sqlite';
import { cutDiscussionTrees } from './discussion-tree.ts';

type Link = {key:string;parent:string|null;time:string|null;id:number|null;eligible:number|null};
export type DiscussionBoundary = {direction:'before'|'after';anchor:string};

// timeline_entries keeps each immediate parent, unlike reader_entries whose
// parent points to the four-level card. Walk only the indexed component.
// UNION deduplicates both directions and stops on imperfect circular data.
const family = `WITH RECURSIVE family(key) AS (
  SELECT ?
  UNION SELECT e.parent_x_post_id FROM family f CROSS JOIN timeline_entries e
    ON e.x_post_id=f.key WHERE e.parent_x_post_id IS NOT NULL
  UNION SELECT e.x_post_id FROM family f CROSS JOIN timeline_entries e
    ON e.parent_x_post_id=f.key
)
SELECT f.key,e.root_post_id AS id,e.parent_x_post_id AS parent,e.own_at AS time,e.self_eligible AS eligible
FROM family f LEFT JOIN timeline_entries e ON e.x_post_id=f.key`;

export function discussionPage(db:DatabaseSync, focus:string, boundary?:DiscussionBoundary) {
  const rows=db.prepare(family).all(focus) as Link[];
  if(rows.length===1 && !rows[0].id)return null;
  const byKey=new Map(rows.map(row=>[row.key,row]));
  const [tree]=cutDiscussionTrees(rows.map(row=>({
    key:row.key,parent:row.parent,time:row.time??undefined,id:row.id??undefined,
  })),false);
  const position=tree.members.findIndex(m=>m.key===(boundary?.anchor??focus));
  if(position<0)return null;
  // Return a window containing the focus even when it is on a very late
  // branch. On subsequent reads use an exclusive post ID, never a row offset.
  const size=50;
  const start=boundary?.direction==='after'?position+1:
    boundary?.direction==='before'?Math.max(0,position-size):
    Math.max(0,Math.min(position-Math.floor(size/2),tree.members.length-size));
  const end=boundary?.direction==='before'?position:Math.min(start+size,tree.members.length);
  const members=tree.members.slice(start,end).map(item=>{
    const row=byKey.get(item.key)!;
    return {...item,id:row.id,readable:row.eligible===1};
  });
  return {key:tree.key, members,
    before:start>0 ? members[0]?.key??null : null,
    after:end<tree.members.length ? members.at(-1)?.key??null : null};
}
