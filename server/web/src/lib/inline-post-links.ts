export type PostTextPart = {text:string;url?:string};
// Delimit visible prose without changing the stored post or interpreting markup.
export function postTextParts(text:string):PostTextPart[] {
  const parts:PostTextPart[]=[];let cursor=0;
  for(const match of text.matchAll(/(?:https?:\/\/|mailto:|tel:)[^\s<>"'`\u0000-\u001f\u007f，。！？；：、（）【】《》「」“”‘’…\u200b-\u200f\u202a-\u202e\u2060-\u206f\ufeff]+/giu)){
    const start=match.index!;
    if(start>0&&(/[\w@/]/u.test(text[start-1])||/(?:javascript|data|vbscript):$/iu.test(text.slice(0,start))))continue;
    let raw=match[0].replace(/[.,!?;:]+$/u,'');
    for(const [open,close] of [['(',')'],['[',']'],['{','}']]){
      while(raw.endsWith(close)&&raw.split(close).length>raw.split(open).length)raw=raw.slice(0,-1);
    }
    raw=raw.replace(/[.,!?;:]+$/u,'');
    if(raw.length>4096||raw.includes('\\'))continue;
    let url:URL;try{url=new URL(raw);}catch{continue;}
    if (['mailto:','tel:'].includes(url.protocol)) { if (!url.pathname || /[\r\n]|%0[ad]/i.test(raw)) continue; }
    else if(!['http:','https:'].includes(url.protocol)||!url.hostname||url.username||url.password)continue;
    // t.co paths are ASCII tokens. Adjacent Han prose is not part of that
    // token; leave ordinary Unicode URLs and noncanonical short URLs intact.
    const shortToken=raw.match(/^https:\/\/t\.co\/[A-Za-z0-9]{1,128}(?=\p{Script=Han})/iu)?.[0];
    if(shortToken&&/^[A-Za-z0-9]{1,128}$/.test(shortToken.slice('https://t.co/'.length))){raw=shortToken;url=new URL(raw);}
    if(start>cursor)parts.push({text:text.slice(cursor,start)});
    parts.push({text:raw,url:url.href});cursor=start+raw.length;
  }
  if(cursor<text.length)parts.push({text:text.slice(cursor)});
  return parts;
}
