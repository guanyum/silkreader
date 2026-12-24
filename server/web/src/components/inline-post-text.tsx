import {createContext,useContext} from 'react';
import {postTextParts} from '../lib/inline-post-links';
import {handleArticleLinkClick,type ArticleTarget} from '../lib/article-navigation';
export const InlineArticleContext=createContext<((target:ArticleTarget)=>void)|null>(null);
export function InlinePostText({text,target}:{text:string;target?:ArticleTarget}) {
  const open=useContext(InlineArticleContext);
  return <>{postTextParts(text).map((part,index)=>part.url
    ? <a key={index} href={part.url} target="_blank" rel="noopener noreferrer" data-post-swipe-ignore className="relative z-10 text-primary underline decoration-primary/40 underline-offset-2 hover:decoration-primary focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring" onAuxClick={event=>event.stopPropagation()} onClick={event=>{if(open)handleArticleLinkClick(event,target?.url===part.url?target:{url:part.url},open);else event.stopPropagation();}}>{part.text}</a>
    : part.text)}</>;
}
