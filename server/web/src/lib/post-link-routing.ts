import {articleTarget,type ArticleTarget} from './article-navigation';
export type MappedLink=ArticleTarget&{shortUrl?:string};
type LinkNode={links?:MappedLink[];quote?:LinkNode;repost?:LinkNode;replyParent?:LinkNode;thread?:LinkNode[]};
export function collectPostLinks(nodes:LinkNode[]):MappedLink[]{
 const seen=new Set<LinkNode>();const links:MappedLink[]=[];
 const visit=(node:LinkNode|undefined)=>{if(!node||seen.has(node))return;seen.add(node);links.push(...(node.links??[]));visit(node.quote);visit(node.repost);visit(node.replyParent);node.thread?.forEach(visit);};
 nodes.forEach(visit);return links;
}
export function isShortLink(value:string):boolean {
 try {const u=new URL(value);return u.protocol==='https:'&&u.hostname==='t.co'&&!u.port&&!u.search&&!u.hash&&/^\/[A-Za-z0-9]{1,128}$/.test(u.pathname);}catch{return false;}
}
export function classifyPostLink(value:unknown):{kind:'article'|'external';target:ArticleTarget}|{kind:'post';target:ArticleTarget;xPostId:string} {
 const target=articleTarget(value);if(!target)throw Error('链接格式不安全。');
 const u=new URL(target.url);const host=u.hostname.toLowerCase().replace(/\.+$/,'');
 if(host==='t.co'||host.endsWith('.t.co'))throw Error('短链接尚未解析到可识别的目标。');
 if(/(^|\.)(x\.com|twitter\.com)$/.test(host)){
  const post=u.pathname.match(/^\/(?:[^/]+\/status|i\/web\/status)\/([1-9]\d{0,24})\/?$/);
  if(post)return{kind:'post',target,xPostId:post[1]};
  if(/^\/i\/article\/[1-9]\d{0,24}\/?$/.test(u.pathname))return{kind:'article',target};
  return{kind:'external',target};
 }
 return{kind:'article',target};
}
export async function resolvePostLink(value:ArticleTarget,links:MappedLink[],resolve:(url:string)=>Promise<unknown>){
 const initial=articleTarget(value);if(!initial)throw Error('链接格式不安全。');
 if(!isShortLink(initial.url)){
  if(initial.postXId)return classifyPostLink(initial);
  const matching=links.filter(link=>link.url===initial.url);
  const sources=new Set(matching.map(link=>link.postXId??''));
  return classifyPostLink(sources.size===1&&matching.length?{...matching[0],...initial}:initial);
 }
 // Exact identity only. Conflicting persisted mappings fall back to safe resolution.
 const matches=links.filter(link=>link.shortUrl===initial.url).map(link=>articleTarget(link)).filter((target):target is ArticleTarget=>Boolean(target));
 const unique=new Set(matches.map(target=>target.url));
 if(unique.size===1){
  const sources=new Set(matches.map(target=>target.postXId??''));
  return classifyPostLink(sources.size===1?matches[0]:{url:matches[0].url});
 }
 const resolved=await resolve(initial.url);
 if(typeof resolved!=='string')throw Error('短链接解析结果无效。');
 if(isShortLink(resolved))throw Error('短链接尚未解析到可识别的目标。');
 return resolvePostLink({url:resolved},links,async()=>{throw Error('不支持的嵌套短链');});
}
