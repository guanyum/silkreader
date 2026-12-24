import type {ModelTopic} from './topic-model.js';
import {cutDiscussionTrees,type DiscussionCard} from './discussion-tree.ts';

export type TopicPostLink={inputId:number;postKey:string;parentKey:string|null};

// A boundary post votes only in its owning card. Its weight still reflects a
// selected direct reply even when that reply starts the next card.
export function alignGroupTopics(topics:ModelTopic[],posts:TopicPostLink[],cards?:DiscussionCard[]):ModelTopic[]{
  const modelTopic=new Map<number,number>();
  topics.forEach((topic,index)=>topic.post_ids.forEach(id=>modelTopic.set(id,index)));
  const byKey=new Map(posts.map(post=>[post.postKey,post]));
  const parents=new Set(posts.map(post=>post.parentKey));
  const aligned=topics.map(topic=>({...topic,post_ids:[] as number[]}));
  for(const card of cards??cutDiscussionTrees(posts.map(p=>({key:p.postKey,parent:p.parentKey})))){
    const votes=new Map<number,number>(),ids:number[]=[];
    for(const member of card.members){
      if(member.depth===0&&card.sharedRoot)continue;
      const post=byKey.get(member.key);
      if(!post)continue;
      const index=modelTopic.get(post.inputId)!;
      ids.push(post.inputId);
      votes.set(index,(votes.get(index)??0)+(parents.has(member.key)?5:1));
    }
    if(!ids.length)continue;
    const root=byKey.get(card.key);
    const rootTopic=root?modelTopic.get(root.inputId):undefined;
    const best=Math.max(...votes.values());
    const winner=rootTopic!==undefined&&votes.get(rootTopic)===best?rootTopic:Math.min(...[...votes.keys()].filter(i=>votes.get(i)===best));
    for(const id of ids)aligned[winner].post_ids.push(id);
  }
  return aligned.filter(topic=>topic.post_ids.length);
}
