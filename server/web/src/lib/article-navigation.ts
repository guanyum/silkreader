export type ArticleTarget = {url:string;title?:string;description?:string;imageUrl?:string;kind?:'x-article';postXId?:string};
export function articleTarget(value:unknown):ArticleTarget|null {
  if(!value||typeof value!=='object')return null;
  const input=value as Record<string,unknown>;
  if(typeof input.url!=='string'||input.url.length>4096)return null;
  let url:URL;try{url=new URL(input.url);}catch{return null;}
  if(!['https:','http:'].includes(url.protocol)||url.username||url.password)return null;
  const target:ArticleTarget={url:url.href};
  for(const key of ['title','description'] as const)if(typeof input[key]==='string')target[key]=(input[key] as string).slice(0,key==='title'?300:1000);
  if(typeof input.imageUrl==='string'){try{const image=new URL(input.imageUrl);if(image.protocol==='https:'&&!image.username&&!image.password)target.imageUrl=image.href;}catch{/* Invalid previews are omitted. */}}
  if(input.kind==='x-article'||input.cardType==='x_article'||(/(^|\.)(x\.com|twitter\.com)$/.test(url.hostname)&&/^\/i\/article\/\d+\/?$/.test(url.pathname)))target.kind='x-article';
  if(target.kind==='x-article'&&typeof input.postXId==='string'&&/^[1-9]\d{0,24}$/.test(input.postXId))target.postXId=input.postXId;
  return target;
}
export function handleArticleLinkClick(event:{button:number;metaKey:boolean;ctrlKey:boolean;shiftKey:boolean;altKey:boolean;defaultPrevented:boolean;stopPropagation:()=>void;preventDefault:()=>void},value:unknown,open:(target:ArticleTarget)=>void){
  event.stopPropagation();
  const target=articleTarget(value);
  if(event.defaultPrevented||event.button!==0||event.metaKey||event.ctrlKey||event.shiftKey||event.altKey||!target)return;
  event.preventDefault();open(target);
}
type BrowserPort={history:{state:any;pushState:(state:any,unused:string,url:string)=>void;replaceState:(state:any,unused:string,url:string)=>void;back:()=>void};location:{href:string}};
export type ArticleBackgroundScroll = { x: number; y: number };
const key='silkExternalArticle';
function backgroundScroll(value:unknown):ArticleBackgroundScroll|undefined {
  if(!value||typeof value!=='object')return undefined;
  const point=value as Record<string,unknown>;
  return typeof point.x==='number'&&Number.isFinite(point.x)&&typeof point.y==='number'&&Number.isFinite(point.y)&&point.y>=0?{x:point.x,y:point.y}:undefined;
}
function entry(state:any):{target:ArticleTarget;baseUrl:string;backgroundScroll?:ArticleBackgroundScroll;fullscreen?:boolean}|null{
  const saved=state?.[key];const target=articleTarget(saved?.target);
  return saved?.version===1&&target&&typeof saved.baseUrl==='string'?{target,baseUrl:saved.baseUrl,backgroundScroll:backgroundScroll(saved.backgroundScroll),fullscreen:saved.fullscreen===true}:null;
}
export function articleHistoryTarget(state:unknown):ArticleTarget|null{return entry(state)?.target??null;}
export function createArticleNavigation(browser:BrowserPort,onChange:(value:ArticleTarget|null,fullscreen?:boolean)=>void){
  let active=entry(browser.history.state);let closing=false;
  return {
    get value(){return active?.target??null;},
    get fullscreen(){return active?.fullscreen===true;},
    get backgroundScroll(){return active?.backgroundScroll;},
    // Capture only after the previous modal has unlocked the page. Browser
    // Forward can restore the article entry's fixed-body scrollY=0; retain the
    // original parent position instead of sampling that transient viewport.
    captureBackgroundScroll(value:ArticleBackgroundScroll){
      const point=backgroundScroll(value);
      if(!active||active.backgroundScroll||!point||!entry(browser.history.state))return;
      active={...active,backgroundScroll:point};
      browser.history.replaceState({...browser.history.state,[key]:{version:1,...active}},'',browser.location.href);
    },
    open(value:unknown){
      const target=articleTarget(value);if(!target||closing)return;
      const baseUrl=active?.baseUrl??browser.location.href;
      const next={version:1,target,baseUrl,backgroundScroll:active?.backgroundScroll,fullscreen:active?.fullscreen===true};
      const state={...browser.history.state,[key]:next};
      if(active)browser.history.replaceState(state,'',browser.location.href);else browser.history.pushState(state,'',browser.location.href);
      active={target,baseUrl,backgroundScroll:next.backgroundScroll,fullscreen:next.fullscreen};onChange(target,next.fullscreen);
    },
    expand(){
      if(!active||active.fullscreen||closing)return;
      active={...active,fullscreen:true};
      browser.history.pushState({...browser.history.state,[key]:{version:1,...active}},'',browser.location.href);
      onChange(active.target,true);
    },
    close(){
      if(closing||!active)return;
      if(entry(browser.history.state)){closing=true;browser.history.back();}
      else{active=null;onChange(null);}
    },
    onPopState(){
      const previous=active;active=entry(browser.history.state);closing=false;
      if(previous||active)onChange(active?.target??null,active?.fullscreen===true);
      // A sheet-only Back/Forward must not refetch the post or change read state.
      // Navigation beyond its parent must still reach the normal app router.
      return Boolean(active||(previous&&browser.location.href===previous.baseUrl));
    },
  };
}
