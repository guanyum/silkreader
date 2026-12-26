import { t } from '../i18n.ts';
import { useEffect, useRef, useState } from 'react';
import { Bookmark, Clock3, LoaderCircle } from 'lucide-react';
import './favorite-button.css';

import type { FavoriteKind, FavoriteFilter } from '@/lib/favorite-state';
const choices = ['regular', 'later'] as const;
const names = { regular: '普通收藏', later: '稍后阅读' };

function FavoriteIcon({ kind, active }: { kind: FavoriteKind; active: boolean }) {
  if (kind === 'later') return <Clock3 size={16} className={active ? 'favorite-clock-selected' : undefined}/>;
  return <Bookmark size={16} fill={active ? 'currentColor' : 'none'}/>;
}

export function FavoriteButton({ favorite, kind = 'regular', pending, onSelect, className = '' }: {
  favorite: boolean; kind?: FavoriteKind; pending: boolean;
  onSelect: (kind: FavoriteKind | null) => void; className?: string;
}) {
  const pair = useRef<HTMLSpanElement>(null);
  const trigger = useRef<HTMLButtonElement>(null);
  const [open, setOpen] = useState(false);
  useEffect(() => {
    if (!open) return;
    const outside = (event: Event) => {
      if (event.target instanceof Node && !pair.current?.contains(event.target)) setOpen(false);
    };
    // WebKit may blur a button before click without moving focus anywhere.
    document.addEventListener('pointerdown', outside, true);
    document.addEventListener('focusin', outside, true);
    return () => {
      document.removeEventListener('pointerdown', outside, true);
      document.removeEventListener('focusin', outside, true);
    };
  }, [open]);
  const selectedKind = favorite ? kind : null;
  const mainKind = open ? 'regular' : selectedKind ?? 'regular';
  const label = open ? (selectedKind === 'regular' ? t('取消普通收藏') : t('普通收藏'))
    : selectedKind ? t(names[selectedKind]) + t('，更改收藏') : t('选择收藏方式');
  function choose(choice: FavoriteKind) {
    setOpen(false);
    trigger.current?.focus({ preventScroll: true });
    onSelect(choice === selectedKind ? null : choice);
  }
  return <span ref={pair} role="group" aria-label={t('收藏方式')} className="favorite-inline" data-open={open}
    data-post-swipe-ignore onClick={e=>e.stopPropagation()} onKeyDown={e=>{
      if(open && e.key==='Escape'){e.stopPropagation();setOpen(false);trigger.current?.focus({preventScroll:true});}
    }}>
    <button type="button" ref={trigger} data-favorite-trigger aria-label={label} title={label}
      className={className + (mainKind===selectedKind ? ' text-favorite' : ' text-muted-foreground')}
      aria-expanded={open} disabled={pending} aria-busy={pending} onClick={()=>open?choose('regular'):setOpen(true)}>
      {pending ? <LoaderCircle className="size-4 animate-spin"/> : <FavoriteIcon kind={mainKind} active={mainKind===selectedKind}/>}
    </button>
    <span className="favorite-later-slot">
      <button type="button" data-favorite-later disabled={!open||pending} aria-hidden={!open}
        aria-label={selectedKind==='later'?t('取消稍后阅读'):t('稍后阅读')} aria-pressed={selectedKind==='later'}
        className={className + (selectedKind==='later' ? ' text-favorite' : ' text-muted-foreground')}
        onClick={()=>choose('later')}><FavoriteIcon kind="later" active={selectedKind==='later'}/></button>
    </span>
  </span>;
}

export function FavoriteKindFilter({ value, onChange }: { value: FavoriteFilter; onChange: (next: FavoriteFilter) => void }) {
  return <div className="favorite-filter" data-toolbar-blank><strong>{t('收藏')}</strong><div role="group" aria-label={t('收藏类型')}>
    {choices.map(choice => <button type="button" key={choice} aria-label={t(names[choice])} title={t(names[choice])}
      aria-pressed={value === choice} onClick={() => onChange(value === choice ? 'all' : choice)}>
      <FavoriteIcon kind={choice} active={value === choice}/>
    </button>)}
  </div></div>;
}
