import { createHash } from 'node:crypto';
import type { DatabaseSync } from 'node:sqlite';
import { TopicError } from './topic-model.js';

type Row=Record<string,any>;
type Plan={from:string;sql:string;values:Array<string|number>};
type Member={id:number;key:string;parent:string|null;time:string;unread:boolean;recommended:boolean|null;readable:boolean;shared:boolean;depth:number};
type Entry={key:string;kind:'single'|'group';root?:Member;members:Member[];time:string;groupQualityScore:number|null};
type Options={job:string;topic:number;db:DatabaseSync;plan:()=>Plan;identity:string;postSelect:string;publicPost:(row:Row)=>unknown;aggregate?:(key:string)=>Row|null};
const compare=(a:{time:string;key:string},b:{time:string;key:string})=>b.time.localeCompare(a.time)||b.key.localeCompare(a.key);
const limitOf=(n:number)=>Math.max(1,Math.min(Number.isInteger(n)?n:50,100));

// The stored card layout determines display. Current eligibility controls counts and write scope.
// Read only indexed topic metadata here, then hydrate bodies for the requested page.
export function topicAggregateView(options:Options){
  const {db}=options,plan=options.plan();
  const members=db.prepare(`SELECT p.id,p.is_read FROM ${plan.from} WHERE ${plan.sql}`).all(...plan.values) as {id:number;is_read:number}[];
  const byId=new Set(members.map(p=>p.id));
  const entries=new Map<string,Entry>();
  const layout=db.prepare(`SELECT n.card_key,n.node_key,n.parent_key,n.depth,n.position,n.is_owner,n.shared_root,n.was_group,
    p.id,p.is_read,p.is_recommended,p.context_only,p.quality_score,COALESCE(p.published_at,p.collected_at) time
    FROM topic_card_nodes n LEFT JOIN posts p ON p.x_post_id=n.node_key
    WHERE n.job_id=? AND n.topic_id=? ORDER BY n.card_key,n.position,n.node_key`).all(options.job,options.topic) as Row[];
  const children=new Map<string,Map<string,Member[]>>();
  for(const n of layout){
    // A legacy direct card can include its own topic member both as a
    // follow-up and as a readable header. The directory still counts it once.
    const allowed=byId.has(n.id)&&(n.is_owner===1||n.was_group===1);
    const member:Member={id:n.id??0,key:n.node_key,parent:n.parent_key,depth:n.depth,time:n.time??'',unread:n.is_read===0,
      recommended:n.is_recommended===null?null:n.is_recommended===1,readable:allowed,shared:n.shared_root===1&&n.context_only===0};
    let entry=entries.get(n.card_key);
    if(!entry){entry={key:n.card_key,kind:'single',members:[],time:'',groupQualityScore:null};entries.set(entry.key,entry);}
    if(allowed&&member.time>entry.time)entry.time=member.time;
    if(typeof n.quality_score==='number'&&(n.parent_key===null||n.context_only===0)){
      entry.groupQualityScore=Math.max(entry.groupQualityScore??-1,n.quality_score);
    }
    if(n.parent_key===null){entry.root=member;if(n.was_group)entry.kind='group';continue;}
    entry.kind='group';
    let branch=children.get(entry.key);
    if(!branch){branch=new Map();children.set(entry.key,branch);}
    const siblings=branch.get(n.parent_key);
    if(siblings)siblings.push(member);else branch.set(n.parent_key,[member]);
  }
  for(const entry of entries.values()){
    const branch=children.get(entry.key);
    if(!branch)continue;
    const stack=[...(branch.get(entry.key)??[])].reverse();
    while(stack.length){
      const node=stack.pop()!;
      entry.members.push(node);
      const children=branch.get(node.key);
      if(children)for(let i=children.length-1;i>=0;i--)stack.push(children[i]);
    }
  }
  const allowed=(p:Member|undefined)=>p?.readable===true;
  const unread=(entry:Entry)=>Boolean(allowed(entry.root)&&entry.root!.unread||entry.members.some(p=>allowed(p)&&p.unread));
  const visible=[...entries.values()].filter(unread).sort(compare);
  const total=members.filter(p=>p.is_read===0).length;
  // Read/recommendation state isn't a cursor revision. A changed relationship,
  // eligible membership or member timestamp is: continuing that order could skip.
  const revision=createHash('sha256').update(JSON.stringify([...entries.values()].map(e=>[e.key,e.root?.readable,e.time,e.members.map(m=>[m.key,m.parent,m.time,m.readable])]))).digest('hex').slice(0,24);
  const encode=(kind:string,key:string,time:string)=>Buffer.from(JSON.stringify({scope:options.identity,revision,kind,key,time})).toString('base64url');
  function decode(cursor:string|undefined,kind:string){
    if(!cursor)return null;
    let value:Row;
    try{value=JSON.parse(Buffer.from(cursor,'base64url').toString());if(value.scope!==options.identity||value.kind!==kind||typeof value.key!=='string'||typeof value.time!=='string')throw Error();}
    catch{throw new TopicError('INVALID_CURSOR','分页游标无效，请刷新主题',false);}
    if(value.revision!==revision)throw new TopicError('INVALID_CURSOR','主题内关联已更新，请刷新主题后继续',false);
    return {key:value.key as string,time:value.time as string};
  }
  function hydrate(list:Member[]){
    if(!list.length)return [];
    const rows=db.prepare(`${options.postSelect} WHERE p.id IN (${list.map(()=>'?').join(',')})`).all(...list.map(p=>p.id)) as Row[];
    const found=new Map(rows.map(p=>[Number(p.id),p]));
    return list.flatMap(p=>{const row=found.get(p.id);if(!row)return [];
      const post=options.publicPost(row) as Row;
      return [{...post,treeDepth:p.depth,treeParentKey:p.parent,treeReadable:allowed(p)}];
    });
  }
  function requireEntry(key:string){const entry=entries.get(key);if(!entry||entry.kind!=='group')throw new TopicError('NOT_FOUND','主题中不存在该聚合组',false);return entry;}
  function summary(entry:Entry){
    const participating=entry.members.filter(allowed),count=participating.filter(p=>p.unread).length;
    return {xPostId:entry.key,memberCount:participating.length,unreadCount:count,matchedCount:count,matchedUnreadCount:count,
      rootMatches:allowed(entry.root),rootParticipates:allowed(entry.root)||entry.root?.shared===true,rootUnread:entry.root?.unread??false,entryUnread:unread(entry),
      isRecommended:entry.root?.recommended??null,lastQuotedAt:entry.time,dateCutoff:null};
  }
  function memberPage(entry:Entry,cursor?:string,limit=50){
    const after=decode(cursor,`members:${entry.key}`);
    const show=new Set<string>();
    for(let i=entry.members.length-1;i>=0;i--){
      const p=entry.members[i];
      if(!(allowed(p)&&p.unread)&&!show.has(p.key))continue;
      show.add(p.key);
      if(p.parent)show.add(p.parent);
    }
    const start=after?entry.members.findIndex(p=>p.key===after.key)+1:0;
    const eligible=entry.members.slice(start).filter(p=>p.id&&show.has(p.key));
    const page=eligible.slice(0,limit),last=page.at(-1);
    return {posts:hydrate(page),nextCursor:eligible.length>limit&&last?encode(`members:${entry.key}`,last.key,last.time):null};
  }
  return {
    total,revision,
    list(cursor?:string,requestedLimit=50){
      const after=decode(cursor,'entries'),limit=limitOf(requestedLimit),eligible=visible.filter(p=>!after||compare(p,after)>0),page=eligible.slice(0,limit);
      // Cap total inline followup bodies, not merely the size of each group.
      const inlineLimit=Math.min(10,Math.floor(100/Math.max(1,page.filter(entry=>entry.kind==='group').length)));
      const result=page.map(entry=>{
        if(entry.kind==='single')return {key:entry.key,kind:'single',post:hydrate([entry.root!])[0]};
        const inline=inlineLimit;
        const part=memberPage(entry,undefined,inline),base=options.aggregate?.(entry.key)??{xPostId:entry.key,fetched:false};
        return {...base,...summary(entry),groupQualityScore:entry.groupQualityScore,localPostId:base.localPostId??(entry.root?.id||null),key:entry.key,kind:'group',members:part.posts,membersNextCursor:part.nextCursor};
      });
      const last=page.at(-1);
      return {entries:result,total,unreadTotal:total,nextCursor:eligible.length>limit&&last?encode('entries',last.key,last.time):null};
    },
    members(key:string,cursor?:string,limit=50){const entry=requireEntry(key);return {...memberPage(entry,cursor,limitOf(limit)),...summary(entry),groupQualityScore:entry.groupQualityScore};},
    scope(key:string){const entry=requireEntry(key),eligible=[...(entry.root?[entry.root]:[]),...entry.members].filter(p=>allowed(p)&&p.unread);return {ids:eligible.map(p=>p.id),unreadIds:eligible.map(p=>p.id),rootId:allowed(entry.root)?entry.root!.id:null};},
    allowed(ids:number[],key?:string){
      const entry=key?requireEntry(key):null,scope=entry?new Set([...(allowed(entry.root)?[entry.root!.id]:[]),...entry.members.filter(allowed).map(p=>p.id)]):null;
      return [...new Set(ids)].filter(id=>byId.has(id)&&(!scope||scope.has(id)));
    },
    confirmation(ids:number[]){
      const changed=new Set(ids),membership=new Map<number,string>();
      const groups=[];
      for(const entry of entries.values()){
        if(entry.kind!=='group')continue;
        let affected=!!entry.root&&changed.has(entry.root.id);
        for(const p of entry.members)if(changed.has(p.id)){
          affected=true;if(allowed(p))membership.set(p.id,entry.key);
        }
        if(affected)groups.push(summary(entry));
      }
      return {groups,memberships:ids.filter(id=>byId.has(id)).map(id=>({id,xPostId:membership.get(id)??null})),total,unreadTotal:total};
    },
  };
}
