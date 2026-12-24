import { parse, parseFragment, type DefaultTreeAdapterMap } from 'parse5';
import { selectArticleBody, isArticleHidden, isArticleExcluded, type ArticleDocument } from './article-document.js';
import { parseBoundedSrcset } from './article-srcset.js';

type Node = DefaultTreeAdapterMap['node'];
type Element = DefaultTreeAdapterMap['element'];
export type ArticleRefreshRegression = 'REFRESH_ERROR_PAGE' | 'REFRESH_TRUNCATED' | 'REFRESH_BODY_LOSS' | 'REFRESH_CODE_LOSS' | 'REFRESH_TABLE_LOSS' | 'REFRESH_MEDIA_LOSS';
const element = (n: Node): n is Element => 'tagName' in n;
const children = (n: Node): Node[] => 'childNodes' in n ? n.childNodes : [];
const attr = (n: Element, key: string) => n.attrs.find(a => a.name === key)?.value ?? '';
const text = (n: Node): string => element(n)&&excluded(n) ? '' : n.nodeName === '#text' ? (n as DefaultTreeAdapterMap['textNode']).value : children(n).map(text).join('');
const prose = (s: string) => s.replace(/\s+/g, ' ').trim();
const code = (s: string) => s.replace(/\r\n?/g, '\n').trim();
const ignored = new Set(['script','style','template','noscript','nav','footer','form','button','input','select','textarea']);
const noise = /(?:^|[\s_-])(?:related|recommended|recommendations|advertisement|advert|newsletter|subscribe|navigation|sidebar|share|comments)(?:$|[\s_-])/i;
function excluded(n: Element): boolean {
  return ignored.has(n.tagName) || isArticleHidden(n) || isArticleExcluded(n)
    || n.attrs.some(a => ['hidden','inert','data-auth','data-private','data-paywall','data-requires-login','data-protected'].includes(a.name))
    || attr(n,'aria-hidden').toLowerCase() === 'true' || noise.test(attr(n,'class')+' '+attr(n,'id'));
}
function url(raw: string, base: string): string {
  try { const u = new URL(raw,base); return ['https:','http:'].includes(u.protocol) && !u.username && !u.password ? u.href : ''; } catch { return ''; }
}
type Shape = { paragraphs: string[]; codes: Set<string>; tables: Set<string>; images: Set<string>; videos: Set<string>; links: Set<string> };
function shape(root: Node, base: string, images: ArticleDocument['images'] = {}): Shape {
  const out: Shape = {paragraphs:[],codes:new Set(),tables:new Set(),images:new Set(),videos:new Set(),links:new Set()};
  const stack: Node[] = [root];let count=0;
  while(stack.length) {
    const n=stack.pop()!;if(++count>100_000)break;
    if(element(n)) {
      if(excluded(n))continue;
      if(n.tagName==='pre')out.codes.add(code(text(n)));
      if(n.tagName==='table'){const cells: string[]=[];const todo:Node[]=[n];while(todo.length){const cell=todo.pop()!;if(element(cell)&&excluded(cell))continue;if(element(cell)&&['td','th'].includes(cell.tagName)){cells.push(prose(text(cell)));continue;}const parts=children(cell);for(let i=parts.length-1;i>=0;i--)todo.push(parts[i]);}out.tables.add(JSON.stringify(cells));}
      if(n.tagName==='p') {
        // A linked recommendation card is not an authored paragraph anchor.
        const links: Node[]=[n];let linked=0;
        while(links.length){const x=links.pop()!;if(element(x)&&x.tagName==='a'){linked+=prose(text(x)).length;continue;}links.push(...children(x));}
        const value=prose(text(n));if(value && linked < value.length/2)out.paragraphs.push(value);
      }
      if(n.tagName==='img') {
        const marker=attr(n,'data-article-image-src').match(/\/images\/(i\d{1,3})$/)?.[1];
        if(marker&&images?.[marker])out.images.add(images[marker].url);
        for(const key of ['src','data-src','data-original','data-lazy-src']){const value=url(attr(n,key),base);if(attr(n,key)&&value)out.images.add(value);}
        for(const key of ['srcset','data-srcset'])for(const c of parseBoundedSrcset(attr(n,key)).candidates){const value=url(c.url,base);if(value)out.images.add(value);}
      }
      if(n.tagName==='source') {
        const parent=n.parentNode;
        if(parent&&element(parent)&&parent.tagName==='picture')for(const c of parseBoundedSrcset(attr(n,'srcset')).candidates){const value=url(c.url,base);if(value)out.images.add(value);}
        else {const value=url(attr(n,'src'),base);if(attr(n,'src')&&value)out.videos.add(value);}
      }
      if(['video','audio','iframe'].includes(n.tagName)){const value=url(attr(n,'src'),base);if(attr(n,'src')&&value)out.videos.add(value);}
      if(n.tagName==='a'){const value=url(attr(n,'href'),base);if(attr(n,'href')&&value)out.links.add(value);}
    }
    const list=children(n);for(let i=list.length-1;i>=0;i--)stack.push(list[i]);
  }
  out.codes.delete('');out.tables.delete('');return out;
}

/** Evidence-based guard, not a quality/length score. Author deletions, rewrites,
 * reordered paragraphs and changed image URLs remain allowed. Protected raw
 * content is neither restored nor returned. No source text crosses errors. */
export type ArticleRefreshSnapshot = Pick<ArticleDocument,'title'|'sourceUrl'|'originalHtml'|'images'>;
export function articleRefreshRegression(previous: ArticleRefreshSnapshot, next: ArticleRefreshSnapshot, sourceHtml: string, sourceUrl: string): ArticleRefreshRegression | undefined {
  const old=shape(parseFragment(previous.originalHtml),previous.sourceUrl,previous.images);
  const fresh=shape(parseFragment(next.originalHtml),next.sourceUrl,next.images);
  const root=parse(sourceHtml);const body=selectArticleBody(root,sourceUrl);
  // Do not turn a newly hidden/restricted source into evidence for restoration.
  if(!body)return;
  for(let n: Node|null=body;n;n='parentNode' in n?n.parentNode:null)if(element(n)&&excluded(n))return;
  const source=shape(body,sourceUrl);
  const lostStillInSource=(oldItems:Set<string>,newItems:Set<string>,sourceItems:Set<string>)=>[...oldItems].some(x=>!newItems.has(x)&&sourceItems.has(x));
  if(lostStillInSource(old.codes,fresh.codes,source.codes))return 'REFRESH_CODE_LOSS';
  if(lostStillInSource(old.tables,fresh.tables,source.tables))return 'REFRESH_TABLE_LOSS';
  if(lostStillInSource(old.images,fresh.images,source.images))return 'REFRESH_MEDIA_LOSS';
  if([...old.links].some(x=>source.videos.has(x)&&!fresh.links.has(x)&&!fresh.videos.has(x)))return 'REFRESH_MEDIA_LOSS';
  const oldParagraphs=new Set(old.paragraphs),newParagraphs=new Set(fresh.paragraphs),sourceParagraphs=new Set(source.paragraphs);
  const shared=fresh.paragraphs.some(p=>oldParagraphs.has(p));
  // At least two unchanged authored paragraphs still present in the selected
  // public source but lost by extraction are structural evidence, not a size ratio.
  if(shared&&[...oldParagraphs].filter(p=>!newParagraphs.has(p)&&sourceParagraphs.has(p)).length>=2)return 'REFRESH_BODY_LOSS';
  if(/^(?:(?:error\s*)?(?:403|404|429|500|502|503|504)\b.*|access denied|service unavailable|forbidden|temporarily unavailable|页面不存在|访问被拒绝|服务暂不可用)$/i.test(prose(next.title))&&!shared)return 'REFRESH_ERROR_PAGE';
  // A literal prefix alone can be an intentional edit. Require additional
  // positive evidence: raw response ends inside text, without its closing tag,
  // AND the last retained paragraph stops mid-sentence within an old paragraph.
  if(old.paragraphs.length>=2&&fresh.paragraphs.length&&fresh.paragraphs.length<=old.paragraphs.length) {
    const last=fresh.paragraphs.length-1;const tail=fresh.paragraphs[last];
    const prefix=fresh.paragraphs.slice(0,last).every((p,i)=>p===old.paragraphs[i]);
    if(prefix&&tail&&old.paragraphs[last]?.startsWith(tail)&&old.paragraphs[last]!==tail
      &&!/[.!?。！？…][”’"')）]*$/.test(tail)&&/[^>\s]\s*$/.test(sourceHtml))return 'REFRESH_TRUNCATED';
  }
}
