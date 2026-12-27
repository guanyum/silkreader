// Parent links are database identities. A missing parent still occupies a place
// in the tree. Only a known context-only post is free in the four-level budget.
export type DiscussionLink = { key:string; parent:string|null; time?:string; id?:number; contextOnly?:boolean };
export type CardMember = { key:string; parent:string|null; depth:number; position:number };
export type DiscussionCard = { key:string; members:CardMember[]; sharedRoot:boolean };

export function cutDiscussionTrees(links:DiscussionLink[], splitCards=true):DiscussionCard[] {
  const nodes=new Map(links.map(link=>[link.key,{...link}]));
  for(const {parent} of links)if(parent&&!nodes.has(parent))nodes.set(parent,{key:parent,parent:null});
  // Broken upstream data can contain cycles. Break each at a stable key,
  // independently of collection order, without recursing on a long discussion.
  const done=new Set<string>();
  for(const start of nodes.keys()){
    const path=new Set<string>();
    let key:string|null=start;
    while(key!==null&&!done.has(key)){
      const node:DiscussionLink=nodes.get(key)!;
      if(path.has(key)){
        let first=key,next=node.parent;
        while(next!==null&&next!==key){
          if(next<first)first=next;
          next=nodes.get(next)!.parent;
        }
        nodes.get(first)!.parent=null;
        break;
      }
      path.add(key); key=node.parent;
    }
    for(const visited of path)done.add(visited);
  }
  const children=new Map<string|null,DiscussionLink[]>();
  for(const node of nodes.values()){
    const siblings=children.get(node.parent);
    if(siblings)siblings.push(node);else children.set(node.parent,[node]);
  }
  for(const siblings of children.values())siblings.sort((a,b)=>(b.time??'').localeCompare(a.time??'')||(b.id??0)-(a.id??0)||b.key.localeCompare(a.key));
  // Never open a continuation for a tail consisting only of context.
  // Each ancestor is visited at most once, even for very deep branches.
  const hasMemberBelow=new Set<string>();
  if(splitCards)for(const node of nodes.values()){
    if(node.contextOnly)continue;
    let parent=node.parent;
    while(parent!==null&&!hasMemberBelow.has(parent)){
      hasMemberBelow.add(parent);
      parent=nodes.get(parent)!.parent;
    }
  }
  const cards:DiscussionCard[]=[];
  for(const root of children.get(null)??[]){
    const first:DiscussionCard={key:root.key,members:[],sharedRoot:false};
    cards.push(first);
    // Keep the physical depth for rendering. Only ordinary nodes consume a
    // level. A shared boundary is the first counted node in the next card.
    const stack=[{node:root,depth:0,levels:root.contextOnly?0:1,card:first}];
    while(stack.length){
      const {node,depth,levels,card}=stack.pop()!;
      card.members.push({key:node.key,parent:depth?node.parent:null,depth,position:card.members.length});
      const replies=children.get(node.key);
      if(!replies?.length)continue;
      let next=card,nextDepth=depth+1,base=levels;
      if(splitCards&&levels===4&&hasMemberBelow.has(node.key)){
        next={key:node.key,sharedRoot:true,members:[{key:node.key,parent:null,depth:0,position:0}]};
        cards.push(next);nextDepth=1;base=1;
      }
      for(let i=replies.length-1;i>=0;i--){
        const child=replies[i];
        stack.push({node:child,depth:nextDepth,levels:base+(child.contextOnly?0:1),card:next});
      }
    }
  }
  return cards;
}
