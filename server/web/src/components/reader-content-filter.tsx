import { t } from '../i18n.ts';
import { useState, type CSSProperties, type MouseEventHandler } from 'react';
import { Funnel } from 'lucide-react';
import { Popover, PopoverContent, PopoverTrigger } from './ui/popover';
import { parseContentFilter, selectedChannels, selectedMedia, type ReaderContentFilter } from '../../../shared/reader-content-filter';

const fields = [
  ['hasAiDialogue','AI 对话'], ['hasWebArticle','网文抓取'],
] as const;
const platforms = [['全部',undefined],['X','x'],['YouTube','youtube'],['小宇宙','xyz']] as const;

const media = [['不限',undefined],['普通视频','standard'],['长视频','long'],['短视频','short'],['音频','audio']] as const;

function toggle<T extends string>(selection:T[], item:T|undefined) {
  if (!item) return undefined;
  const next = selection.includes(item) ? selection.filter(v=>v!==item) : [...selection,item];
  return next.length ? next : undefined;
}

function FilterRow({label, children, formats=false}: {label:string; children:React.ReactNode; formats?:boolean}) {
  return <div role="group" aria-label={label} className="filter-options grid grid-cols-[3.5rem_minmax(0,1fr)] items-center gap-1">
    <span className="text-xs font-medium">{label}</span>
    <div className={formats ? 'grid grid-cols-[1fr_1.75fr_1.8fr_1.8fr_1fr] gap-0.5 rounded-md bg-muted p-0.5' : 'flex gap-0.5 rounded-md bg-muted p-0.5'}>{children}</div>
  </div>;
}

function Option({selected,onClick,children}: {selected:boolean;onClick:MouseEventHandler<HTMLButtonElement>;children:React.ReactNode}) {
  return <button type="button" aria-pressed={selected} onClick={onClick}
    className="min-h-7 flex-1 whitespace-nowrap rounded px-0.5 py-0.5 text-xs text-muted-foreground aria-pressed:bg-card aria-pressed:font-semibold aria-pressed:text-[var(--filter-accent)] aria-pressed:shadow-sm focus-visible:outline-2">{children}</button>;
}

export function ReaderContentFilterButton({value,accent,onApply}: {value:ReaderContentFilter;accent:string;onApply:(next:ReaderContentFilter)=>void}) {
  const [open,setOpen]=useState(false);
  const [draft,setDraft]=useState<ReaderContentFilter>(value);
  const channels = selectedChannels(draft.channel);
  const formats = selectedMedia(draft.mediaType);
  const active=Object.values(value).some(Boolean);
  const style={'--filter-accent':accent} as CSSProperties;
  return <Popover open={open} modal={false} onOpenChange={next=>{
    if(next)setDraft(value);
    setOpen(next);
  }}>
    <PopoverTrigger aria-label={active?t('内容筛选，已启用'):t('内容筛选')} title={t('内容筛选')} data-active={active}
      style={active?{backgroundColor:accent,color:'white'}:{color:accent}}
      className="-ml-1 max-sm:-ml-px inline-flex size-8 shrink-0 items-center justify-center rounded-full focus-visible:outline-2">
      <Funnel aria-hidden="true" className="size-[17px]"/>
    </PopoverTrigger>
    <PopoverContent align="end" sideOffset={5} aria-label={t('内容筛选条件')} style={style} className="relative w-80 max-w-[calc(100vw-1rem)] max-h-(--available-height) overflow-hidden rounded-xl p-0 shadow-lg">
      <div className="flex flex-col gap-1 overflow-y-auto overscroll-contain p-2.5">
        <FilterRow label={t('平台')}>{platforms.map(([label,channel])=>
          <Option key={label} selected={channel ? channels.includes(channel) : !channels.length}
            onClick={()=>setDraft({...draft,channel:toggle(channels,channel)})}>{t(label)}</Option>)}</FilterRow>
        <FilterRow label={t('媒体')} formats>
          {media.map(([label,mode])=>
            <Option key={label} selected={mode ? formats.includes(mode) : !formats.length}
              onClick={()=>setDraft({...draft,mediaType:toggle(formats,mode)})}>
              {(mode==='long'||mode==='short') && <span className="block text-[10px] leading-3">YouTube</span>}{t(label)}
            </Option>)}
        </FilterRow>
        {fields.map(([key,label])=><FilterRow key={key} label={t(label)}>
          <Option selected={!draft[key]} onClick={()=>setDraft({...draft,[key]:undefined})}>{t('不限')}</Option>
          <Option selected={!!draft[key]} onClick={()=>setDraft({...draft,[key]:true})}>{t('只看有')}</Option>
        </FilterRow>)}
        <div className="mt-1 flex justify-end gap-1.5 border-t pt-2">
          <button type="button" className="-ml-2 mr-auto rounded-md px-2 py-1 text-xs font-medium text-[var(--filter-accent)] hover:bg-muted" onClick={()=>setDraft({})}>{t('重置筛选')}</button>
          <button type="button" className="rounded-md px-3 py-1 text-xs text-muted-foreground hover:bg-muted" onClick={()=>setOpen(false)}>{t('取消')}</button>
          <button type="button" className="rounded-md px-3 py-1 text-xs font-medium text-white" style={{backgroundColor:accent}} onClick={()=>{const next=parseContentFilter(draft);if(next)onApply(next);setOpen(false);}}>{t('确定')}</button>
        </div>
      </div>
    </PopoverContent>
  </Popover>;
}
