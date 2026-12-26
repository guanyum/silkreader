import { categoryLabel, t } from '../i18n.ts';
import { useRef, useState, type RefObject } from 'react';
import { Popover } from '@base-ui/react/popover';
import { categoryAccent } from './mobile-category-filter';

const badge = 'shrink-0 rounded-md bg-category-muted px-2 py-1 text-xs font-medium text-category-foreground';

type Props = {
  value: string;
  choices: string[];
  saving: boolean;
  onChange: (name: string) => void;
};

export function PostCategoryBadge({ value, choices, saving, onChange }: Props) {
  const anchor = useRef<HTMLButtonElement>(null);
  const firstTap = useRef<number | null>(null);
  const [open, setOpen] = useState(false);
  const display = categoryLabel(value);
  if (!choices.length) return <span className={badge}>{display}</span>;
  return <>
    <button type="button" ref={anchor} data-post-swipe-ignore data-post-category
      className={badge + ' relative z-10 max-w-full touch-manipulation truncate select-none'}
      aria-label={`${t('分类：')}${display}${t('，双击修改')}`} aria-expanded={open} aria-busy={saving} disabled={saving}
      onClick={event => {
        event.stopPropagation();
        const time = performance.now();
        if (event.detail === 0 || (firstTap.current !== null && time - firstTap.current <= 390)) {
          firstTap.current = null;
          setOpen(true);
        } else firstTap.current = time;
      }}
      onDoubleClick={event => { event.preventDefault(); event.stopPropagation(); }}
    >{display}</button>
    {open && <CategoryStrip anchor={anchor} choices={choices} value={value}
      close={() => setOpen(false)} onChange={onChange} />}
  </>;
}

function CategoryStrip({ anchor, value, choices, close, onChange }: Omit<Props, 'saving'> & {
  anchor: RefObject<HTMLButtonElement | null>;
  close: () => void;
}) {
  const [hot, setHot] = useState<string | null>(null);
  const pointer = useRef<{ id: number; touchId?: number } | null>(null);
  const committed = useRef(false);
  const selected = useRef<HTMLButtonElement>(null);
  const longest = Math.max(...choices.map(label => Array.from(categoryLabel(label)).length));
  const compact = choices.length <= 7 && longest <= 4;
  const focusLabel = choices.includes(value) ? value : choices[0];
  const minimum = Math.min(148, Math.max(44, longest * 13 + 6));

  function choose(name: string) {
    if (committed.current) return;
    committed.current = true;
    close();
    if (name !== value) onChange(name);
  }
  // During pointer capture the event target stays on the strip, even over a new option.
  function at(grid: HTMLDivElement, point: { clientX: number; clientY: number }) {
    const hit = document.elementFromPoint(point.clientX, point.clientY)?.closest<HTMLElement>('[data-category-choice]');
    return hit && grid.contains(hit) ? hit.dataset.categoryChoice ?? null : null;
  }
  function finish(name: string | null) {
    pointer.current = null;
    if (name) choose(name);
    else close();
  }
  // Touch browsers dispatch pointerup before touchend. Keep the strip mounted
  // until we can cancel the compatibility click, which could hit the post below.
  function bindTouchEnd(grid: HTMLDivElement | null) {
    if (!grid) return;
    const end = (event: TouchEvent) => {
      const id = pointer.current?.touchId;
      if (id === undefined) return;
      const touch = Array.from(event.changedTouches).find(t => t.identifier === id);
      if (!touch) return;
      if (event.cancelable) event.preventDefault();
      finish(at(grid, touch));
    };
    grid.addEventListener('touchend', end, { passive: false });
    return () => grid.removeEventListener('touchend', end);
  }
  return <Popover.Root open onOpenChange={next => { if (!next) close(); }}>
    <Popover.Portal>
      <Popover.Positioner anchor={anchor} side="top" sideOffset={11} collisionPadding={5}
        positionMethod="fixed" className="isolate z-[110]">
        <Popover.Popup data-post-swipe-ignore data-post-category-strip aria-label={t('选择帖子分类')}
          initialFocus={selected} finalFocus={anchor}
          className="relative w-[min(380px,calc(100vw-12px))] rounded-2xl border border-border bg-popover text-popover-foreground shadow-lg"
          onClick={event => event.stopPropagation()}>
          <Popover.Arrow className="size-3 rotate-45 bg-popover data-[side=top]:-bottom-1.5 data-[side=top]:border-r data-[side=top]:border-b data-[side=bottom]:-top-1.5 data-[side=bottom]:border-l data-[side=bottom]:border-t border-border"/>
          <div ref={bindTouchEnd} className="relative grid max-h-[min(55dvh,var(--available-height))] overflow-y-auto overscroll-contain rounded-2xl py-px select-none"
            style={{gridTemplateColumns: compact ? `repeat(${choices.length},minmax(0,1fr))` : `repeat(auto-fit,minmax(${minimum}px,1fr))`, touchAction: compact ? 'none' : 'pan-y'}}
            onPointerDown={event => {
              if (!event.isPrimary || event.button !== 0) return;
              pointer.current = { id: event.pointerId };
              event.currentTarget.setPointerCapture(event.pointerId);
              setHot(at(event.currentTarget, event));
            }}
            onTouchStart={event => {
              if (event.touches.length !== 1) { pointer.current = null; setHot(null); }
              else if (pointer.current) pointer.current.touchId = event.touches[0].identifier;
            }}
            onPointerMove={event => {
              if (event.pointerId === pointer.current?.id || (event.pointerType === 'mouse' && pointer.current === null)) setHot(at(event.currentTarget, event));
            }}
            onPointerLeave={() => setHot(null)}
            onPointerCancel={() => { pointer.current = null; setHot(null); }}
            onPointerUp={event => {
              if (pointer.current?.id !== event.pointerId || pointer.current.touchId !== undefined) return;
              finish(at(event.currentTarget, event));
            }}
            onKeyDown={event => {
              const step = event.key === 'ArrowLeft' ? -1 : event.key === 'ArrowRight' ? 1 : 0;
              if (!step) return;
              event.preventDefault();
              const buttons = Array.from(event.currentTarget.querySelectorAll('button'));
              buttons[(buttons.indexOf(event.target as HTMLButtonElement) + step + buttons.length) % buttons.length].focus();
            }}>
            {choices.map(name => {
              const color = categoryAccent(name);
              const label = categoryLabel(name);
              const current = name === value;
              return <button key={name} ref={name === focusLabel ? selected : undefined}
                type="button" data-category-choice={name} aria-pressed={current}
                onClick={() => choose(name)}
                className="relative flex min-h-[52px] flex-col items-center justify-center gap-[5px] rounded-xl px-0.5 py-2 text-[13px] leading-4 text-muted-foreground focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring"
                style={{color: current || hot === name ? color : undefined, fontWeight: current || hot === name ? 650 : 500,
                  backgroundColor: hot === name ? `color-mix(in srgb, ${color} 10%, transparent)` : undefined}}>
                <span className="size-[9px] shrink-0 rounded-full" style={{backgroundColor:color}}/>
                <span className={`max-w-full [overflow-wrap:anywhere] ${compact && Array.from(label).length === 4 ? 'text-xs' : ''}`}>{label}</span>
                {current && <span className="absolute bottom-0.5 h-[3px] w-[18px] rounded-full bg-current"/>}
              </button>;
            })}
          </div>
        </Popover.Popup>
      </Popover.Positioner>
    </Popover.Portal>
  </Popover.Root>;
}
