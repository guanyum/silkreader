import { t, categoryLabel } from '../i18n.ts';
'use client';

import { useCallback, useEffect, useLayoutEffect, useRef, useState, useId, type PointerEvent as ReactPointerEvent } from 'react';
import { ChevronLeft, ChevronRight } from 'lucide-react';
import './category-filter-motion.css';

const storageTopKey = 'silk-reader-category-filter-top';
const storageOpenKey = 'silk-reader-category-filter-open';
const storagePinnedKey = 'silk-reader-category-filter-pinned';
const openSwipeDistance = 48;
const minimumTop = 72;
const legacyBottomMargin = 76;
type FilterPosition = number | { gap: number };

type FilterStorage = Pick<Storage, 'getItem' | 'setItem'> | null;

function loadPosition(storage: FilterStorage): FilterPosition {
  const value = storage?.getItem(storageTopKey);
  if (value?.startsWith('bottom:')) {
    const gap = Number(value.slice(7));
    if (Number.isFinite(gap) && gap >= 0) return { gap };
  }
  const saved = Number(value);
  return Number.isFinite(saved) && saved > 0 ? saved : 176;
}

const categoryAccents: Record<string, string> = {
  '全部': '#0b84f3',
  'AI': '#7c3aed',
  '科技': '#059669',
  '独立开发': '#d97706',
  '投资': '#dc2626',
  '创业': '#0891b2',
  '设计': '#db2777',
  '其他': '#64748b',
};

// Reserved for categories discovered dynamically. These deliberately use
// darker, muted tones so they remain distinct from the fixed accents above.
const supplementalCategoryAccents = [
  '#18181b', // 墨黑
  '#172554', // 深海军蓝
  '#701a3a', // 酒红
  '#78350f', // 深棕
  '#3f6212', // 深橄榄
] as const;

export function categoryAccent(category: string) {
  if (categoryAccents[category]) return categoryAccents[category];
  let hash = 0;
  for (const character of category) hash = (hash * 31 + character.codePointAt(0)!) >>> 0;
  return supplementalCategoryAccents[hash % supplementalCategoryAccents.length];
}

type CategoryFilterSide = 'left' | 'right';

export function MobileCategoryFilter({ side = 'left', storage = window.localStorage, categories, percentages, value, onCategoryChange }: { side?: CategoryFilterSide; storage?: FilterStorage; categories: string[]; percentages?: Record<string, string>; value: string; onCategoryChange: (value: string) => void }) {
  const [open, setOpen] = useState(() => storage?.getItem(storageOpenKey) === '1');
  const [pinned, setPinned] = useState(() => storage?.getItem(storagePinnedKey) === '1');
  const [position, setPosition] = useState(() => loadPosition(storage));
  const [preview, setPreview] = useState<number | null>(null);
  const shellRef = useRef<HTMLDivElement>(null);
  const panelRef = useRef<HTMLDivElement>(null);
  const handleRef = useRef<HTMLButtonElement>(null);
  const focusCategoryOnOpen = useRef(false);
  const panelId = useId();
  const topRef = useRef(0);
  const [bounds, setBounds] = useState({ height: window.innerHeight, navHeight: 0, handleHeight: 56, panelHeight: 0, panelWidth: 0 });
  const suppressClick = useRef(false);
  const drag = useRef({ active: false, pointerId: -1, startX: 0, startY: 0, startTop: 0, axis: 'pending' as 'pending' | 'horizontal' | 'vertical' });
  const panelGesture = useRef({ active: false, pointerId: -1, startX: 0, startY: 0, startTop: 0, axis: 'pending' as 'pending' | 'horizontal' | 'vertical' });
  const [panelOffsetX, setPanelOffsetX] = useState(0);
  const panelOffsetRef = useRef(0);
  const suppressPanelClick = useRef(false);
  const [panelDragging, setPanelDragging] = useState(false);

  useLayoutEffect(() => {
    const panel = panelRef.current;
    const handle = handleRef.current;
    if (!panel || !handle) return;
    const nav = document.querySelector('[data-reader-mobile-nav]');
    let firstMobileLayout = true;
    const measure = () => {
      // The mobile navigation includes the device's bottom safe area.
      const height = window.innerHeight;
      const navHeight = nav?.getBoundingClientRect().height ?? 0;
      const handleHeight = handle.getBoundingClientRect().height;
      const { height: panelHeight, width: panelWidth } = panel.getBoundingClientRect();
      setBounds(prev => prev.height === height && prev.navHeight === navHeight && prev.handleHeight === handleHeight && prev.panelHeight === panelHeight && prev.panelWidth === panelWidth
        ? prev : { height, navHeight, handleHeight, panelHeight, panelWidth });
      // Recognise the old numeric bottom stop only on first display. A later
      // keyboard/viewport resize must not turn a free position into a dock.
      if (firstMobileLayout && handleHeight > 0) {
        firstMobileLayout = false;
        const oldStop = height - Math.max(legacyBottomMargin, navHeight) - handleHeight;
        if (storage?.getItem(storageTopKey) === String(Math.round(oldStop))) {
          setPosition({ gap: Math.max(0, legacyBottomMargin - navHeight) });
        }
      }
    };
    measure();
    const observer = new ResizeObserver(measure);
    for (const node of [panel, handle, nav]) if (node) observer.observe(node, { box: 'border-box' });
    window.addEventListener('resize', measure);
    return () => {
      observer.disconnect();
      window.removeEventListener('resize', measure);
    };
  }, [storage]);

  // Keep both elements in place during the reveal animation. Fitting the menu
  // above the navigation must never overwrite the user's drag position.
  const bottom = bounds.height - bounds.navHeight;
  const clampTop = (next: number, height: number) => Math.max(minimumTop, Math.min(bottom - height, next));
  const anchor = preview ?? position;
  // At zero gap each element docks by its own height, even for a one-row menu.
  const anchorTop = typeof anchor === 'number' ? anchor
    : anchor.gap === 0 ? bottom : bottom - anchor.gap - bounds.handleHeight;
  const handleTop = clampTop(anchorTop, bounds.handleHeight);
  const panelTop = clampTop(anchorTop, bounds.panelHeight);
  const availableHeight = Math.max(0, bottom - minimumTop);
  // Use the same fixed bottom edge as the nav while mobile browser chrome
  // animates, even before the browser dispatches the final resize event.
  const handlePosition = typeof anchor === 'number'
    ? { top: handleTop - panelTop }
    : { position: 'fixed' as const, top: 'auto', bottom: bounds.height - handleTop - bounds.handleHeight };

  useLayoutEffect(() => {
    document.dispatchEvent(new Event('silk-category-layout'));
  }, [handleTop, panelTop, bounds, open, pinned, side]);
  useLayoutEffect(() => () => {
    queueMicrotask(() => document.dispatchEvent(new Event('silk-category-layout')));
  }, []);

  const dragHeight = open ? bounds.panelHeight : bounds.handleHeight;
  // Detect vertical swipes even when locked, so they won't activate a row or the handle.
  const updateTop = (next: number) => {
    if (pinned) return;
    topRef.current = clampTop(next, dragHeight);
    setPreview(topRef.current);
  };

  const finishDrag = (startTop: number, cancelled: boolean) => {
    if (!pinned && !cancelled && topRef.current !== startTop) {
      // Away from the bottom, panel drags still place the handle at the panel's top.
      const gap = Math.max(0, bottom - dragHeight - topRef.current);
      const followNav = gap === 0 || (!open && gap <= bounds.handleHeight);
      const next = followNav ? { gap } : Math.round(topRef.current);
      setPosition(next);
      storage?.setItem(storageTopKey, typeof next === 'number' ? String(next) : 'bottom:' + next.gap);
    }
    setPreview(null);
  };

  useEffect(() => { panelOffsetRef.current=0;setPanelOffsetX(0); }, [side]);

  const setExpanded = useCallback((next: boolean) => {
    panelGesture.current.active = false;
    panelOffsetRef.current = 0;
    setPanelOffsetX(0);
    setPanelDragging(false);
    setOpen(next);
    storage?.setItem(storageOpenKey, next ? '1' : '0');
  }, [storage]);

  useEffect(() => {
    // A right drawer opens only from its handle. Leave left swipes on
    // the list to the post and group read actions.
    if (open || side === 'right') return;

    let start: { identifier: number; x: number; y: number; scrollY: number } | null = null;
    let claimed = false;
    const reset = () => { start = null; claimed = false; };
    const onSwipeStart = (event: TouchEvent) => {
      reset();
      if (event.touches.length !== 1 || !shellRef.current?.getClientRects().length) return;
      const startTarget = event.target;
      const target = startTarget instanceof Element ? startTarget : startTarget instanceof Node ? startTarget.parentElement : null;
      if (!target?.closest('[data-reader-list-surface]')) return;
      if (target.closest('input, textarea, select, [contenteditable], video, [data-post-swipe-ignore]')) return;
      const touch = event.touches[0];
      start = { identifier: touch.identifier, x: touch.clientX, y: touch.clientY, scrollY: window.scrollY };
    };
    const onSwipeMove = (event: TouchEvent) => {
      if (!start) return;
      const touch = event.touches[0];
      if (event.touches.length !== 1 || touch.identifier !== start.identifier) { reset(); return; }
      if (!claimed) {
        const inward = touch.clientX - start.x;
        const vertical = Math.abs(touch.clientY - start.y);
        // Leave a small diagonal movement undecided while the finger settles into a direction.
        if ((vertical >= 16 && vertical > Math.abs(inward) * 1.15) || inward <= -9 ||
          Math.abs(window.scrollY - start.scrollY) > 3) { reset(); return; }
        if (inward < 12 || inward <= vertical * 1.15) return;
        claimed = true;
      }
      if (event.cancelable) event.preventDefault();
      // A swipe that started toward the category panel must not turn into a post action.
      event.stopPropagation();
    };
    const onSwipeEnd = (event: TouchEvent) => {
      const touch = event.changedTouches[0];
      if (claimed && start && event.touches.length === 0 && touch?.identifier === start.identifier &&
        touch.clientX - start.x >= openSwipeDistance) {
        if (event.cancelable) event.preventDefault();
        setExpanded(true);
      }
      reset();
    };
    document.addEventListener('touchstart', onSwipeStart, { capture: true, passive: true });
    document.addEventListener('touchmove', onSwipeMove, { capture: true, passive: false });
    document.addEventListener('touchend', onSwipeEnd, { capture: true, passive: false });
    document.addEventListener('touchcancel', reset, true);
    return () => {
      document.removeEventListener('touchstart', onSwipeStart, true);
      document.removeEventListener('touchmove', onSwipeMove, true);
      document.removeEventListener('touchend', onSwipeEnd, true);
      document.removeEventListener('touchcancel', reset, true);
    };
  }, [open, setExpanded, side]);

  useEffect(() => {
    if (!open || !focusCategoryOnOpen.current) return;
    focusCategoryOnOpen.current = false;
    panelRef.current?.querySelector<HTMLButtonElement>('[role="radio"][aria-checked="true"], [role="radio"], [role="checkbox"]')?.focus({ preventScroll: true });
  }, [open]);

  useEffect(() => {
    if (!open) return;
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key !== 'Escape') return;
      setExpanded(false);
      requestAnimationFrame(() => handleRef.current?.focus({ preventScroll: true }));
    };
    document.addEventListener('keydown', onKeyDown);
    return () => document.removeEventListener('keydown', onKeyDown);
  }, [open, setExpanded]);

  useEffect(() => {
    if (!open || pinned) return;

    let trackingOutsideTouch = false;
    let touchStartX = 0;
    let touchStartY = 0;
    const isInsideFilter = (target: EventTarget | null) => target instanceof Element && Boolean(target.closest('[data-mobile-category-filter]'));
    const collapse = () => {
      if (panelGesture.current.active || drag.current.active) return;
      setExpanded(false);
    };
    const onTouchStart = (event: TouchEvent) => {
      const touch = event.touches[0];
      trackingOutsideTouch = Boolean(touch) && !isInsideFilter(event.target);
      if (!touch || !trackingOutsideTouch) return;
      touchStartX = touch.clientX;
      touchStartY = touch.clientY;
    };
    const onTouchMove = (event: TouchEvent) => {
      const touch = event.touches[0];
      if (!trackingOutsideTouch || !touch) return;
      const deltaX = touch.clientX - touchStartX;
      const deltaY = touch.clientY - touchStartY;
      if (Math.abs(deltaY) >= 8 && Math.abs(deltaY) > Math.abs(deltaX) * 1.15) collapse();
    };
    const stopTrackingTouch = () => { trackingOutsideTouch = false; };
    const onWheel = (event: WheelEvent) => {
      if (!isInsideFilter(event.target) && Math.abs(event.deltaY) > Math.abs(event.deltaX)) collapse();
    };
    const onScroll = () => collapse();

    document.addEventListener('touchstart', onTouchStart, { passive: true });
    document.addEventListener('touchmove', onTouchMove, { passive: true });
    document.addEventListener('touchend', stopTrackingTouch, { passive: true });
    document.addEventListener('touchcancel', stopTrackingTouch, { passive: true });
    window.addEventListener('wheel', onWheel, { passive: true });
    window.addEventListener('scroll', onScroll, { passive: true });
    return () => {
      document.removeEventListener('touchstart', onTouchStart);
      document.removeEventListener('touchmove', onTouchMove);
      document.removeEventListener('touchend', stopTrackingTouch);
      document.removeEventListener('touchcancel', stopTrackingTouch);
      window.removeEventListener('wheel', onWheel);
      window.removeEventListener('scroll', onScroll);
    };
  }, [open, pinned, setExpanded]);

  const togglePin = () => {
    const next = !pinned;
    setPinned(next);
    storage?.setItem(storagePinnedKey, next ? '1' : '0');
  };

  const selectCategory = (item: string, fromKeyboard: boolean) => {
    onCategoryChange(item);
    if (pinned) return;
    setExpanded(false);
    if (fromKeyboard) requestAnimationFrame(() => handleRef.current?.focus({ preventScroll: true }));
  };

  const beginDrag = (event: ReactPointerEvent<HTMLElement>) => {
    if (!event.isPrimary || event.button !== 0) return;
    drag.current = { active: true, pointerId: event.pointerId, startX: event.clientX, startY: event.clientY, startTop: handleTop, axis: 'pending' };
    event.currentTarget.setPointerCapture(event.pointerId);
  };

  const moveDrag = (event: ReactPointerEvent<HTMLElement>) => {
    const current = drag.current;
    if (!current.active || current.pointerId !== event.pointerId) return;
    const deltaX = event.clientX - current.startX;
    const deltaY = event.clientY - current.startY;
    if (current.axis === 'pending' && Math.max(Math.abs(deltaX), Math.abs(deltaY)) >= 4) {
      current.axis = Math.abs(deltaX) > Math.abs(deltaY) * 1.15 ? 'horizontal' : 'vertical';
    }
    if (current.axis === 'vertical') updateTop(current.startTop + deltaY);
  };

  const endDrag = (event: ReactPointerEvent<HTMLElement>) => {
    const current = drag.current;
    if (!current.active || current.pointerId !== event.pointerId) return;
    if (event.currentTarget.hasPointerCapture(event.pointerId)) event.currentTarget.releasePointerCapture(event.pointerId);
    suppressClick.current = current.axis !== 'pending';
    drag.current.active = false;
    if (current.axis === 'vertical') finishDrag(current.startTop, event.type === 'pointercancel');
    const inwardDistance = (event.clientX - current.startX) * (side === 'left' ? 1 : -1);
    if (event.type === 'pointerup' && current.axis === 'horizontal' &&
        (open ? -inwardDistance : inwardDistance) >= openSwipeDistance) setExpanded(!open);
  };

  const dragHandlers = { onPointerDown: beginDrag, onPointerMove: moveDrag, onPointerUp: endDrag, onPointerCancel: endDrag };
  const accent = categoryAccent(value);
  const handleHidden = open && !pinned;
  const handleLabel = pinned ? (open ? t('收起分类筛选') : t('展开分类筛选')) : t('展开分类筛选，可上下拖动');
  const HandleArrow = (side === 'left') !== open ? ChevronRight : ChevronLeft;
  // Move only horizontally, including when the handle is fixed to the bottom nav.
  const handleOffsetX = (side === 'left' ? bounds.panelWidth : -bounds.panelWidth) + panelOffsetX;
  const toggleAfterDrag = (next: boolean, fromKeyboard = false) => {
    if (suppressClick.current && !fromKeyboard) { suppressClick.current = false; return; }
    suppressClick.current = false;
    if (next && fromKeyboard) focusCategoryOnOpen.current = true;
    setExpanded(next);
  };

  const percentageFor = (item: string) => item === '全部' ? undefined : percentages?.[item] || undefined;
  const hasPercentages = categories.some(item => percentageFor(item) !== undefined);
  const manyCategories = categories.length > 12;
  const longPanel = manyCategories || bounds.panelHeight >= availableHeight;
  const maxPanelHeight = manyCategories ? `min(60dvh, ${availableHeight}px)` : availableHeight;
  const beginPanelGesture = (event: ReactPointerEvent<HTMLDivElement>) => {
    panelGesture.current = { active: true, pointerId: event.pointerId, startX: event.clientX, startY: event.clientY, startTop: panelTop, axis: 'pending' };
    setPanelDragging(true);
  };

  const updatePanelOffset = (next: number) => {
    panelOffsetRef.current = next;
    setPanelOffsetX(next);
  };

  const movePanelGesture = (event: ReactPointerEvent<HTMLDivElement>) => {
    const gesture = panelGesture.current;
    if (!gesture.active || gesture.pointerId !== event.pointerId) return;
    const deltaX = event.clientX - gesture.startX;
    const deltaY = event.clientY - gesture.startY;
    if (gesture.axis === 'pending' && Math.max(Math.abs(deltaX), Math.abs(deltaY)) >= 7) {
      gesture.axis = Math.abs(deltaX) > Math.abs(deltaY) * 1.15 ? 'horizontal' : 'vertical';
      if(longPanel&&gesture.axis==='vertical'){
        gesture.active=false;
        setPanelDragging(false);
        return;
      }
      event.currentTarget.setPointerCapture(event.pointerId);
    }
    if (gesture.axis !== 'pending') suppressPanelClick.current = true;
    if (gesture.axis === 'horizontal') { const direction=side==='right'?1:-1;updatePanelOffset(direction*Math.max(0,deltaX*direction)); }
    else if (gesture.axis === 'vertical') updateTop(gesture.startTop + deltaY);
  };

  const endPanelGesture = (event: ReactPointerEvent<HTMLDivElement>) => {
    const gesture = panelGesture.current;
    if (!gesture.active || gesture.pointerId !== event.pointerId) return;
    if (event.currentTarget.hasPointerCapture(event.pointerId)) event.currentTarget.releasePointerCapture(event.pointerId);
    gesture.active = false;
    if (gesture.axis === 'vertical') finishDrag(gesture.startTop, event.type === 'pointercancel');
    setPanelDragging(false);
    if (event.type !== 'pointercancel' && gesture.axis === 'horizontal' && Math.abs(panelOffsetRef.current) >= 48) {
      setExpanded(false);
    } else {
      updatePanelOffset(0);
    }
    window.setTimeout(() => { suppressPanelClick.current = false; }, 0);
  };

  return <div ref={shellRef} data-mobile-category-filter data-auto-collapse-on-scroll={pinned ? undefined : true} data-side={side} data-open={open} data-motion="spring" data-dragging={panelDragging} className={`category-filter-shell fixed z-30 md:hidden ${side==='left'?'left-0':'right-0'}`} style={{ top: panelTop }}>
    <div className="category-filter-reveal" aria-hidden={!open} inert={!open}>
    <div ref={panelRef} id={panelId} data-percentages={hasPercentages || undefined}
      className={`category-filter-panel flex ${longPanel?'touch-pan-y':'touch-none'} items-stretch overflow-hidden border border-border bg-card/95 shadow-xl backdrop-blur-xl ${side==='left'?'rounded-r-2xl border-l-0':'rounded-l-2xl border-r-0'}`}
      style={{
        maxHeight: maxPanelHeight,
        transform: `translate3d(${panelOffsetX}px,0,0)`,
        transition: panelDragging ? 'none' : 'transform 180ms cubic-bezier(.2,.8,.2,1)',
      }}
      onPointerDown={beginPanelGesture} onPointerMove={movePanelGesture} onPointerUp={endPanelGesture} onPointerCancel={endPanelGesture}
      onClickCapture={(event) => { if (suppressPanelClick.current) { event.preventDefault(); event.stopPropagation(); suppressPanelClick.current = false; } }}>
      <div className={`category-filter-content relative flex min-h-0 w-full min-w-0 flex-col items-start gap-0.5 py-1.5 ${longPanel ? 'touch-pan-y overflow-y-auto overscroll-contain' : ''}`}>
        <div className="flex w-full flex-col items-start gap-0.5" role="radiogroup" aria-label={t('帖子类型')}>
        {categories.map((item) => {
          const selected = value === item;
          const itemAccent = categoryAccent(item);
          const percent = percentageFor(item);
          return <button key={item} data-motion-item style={selected ? { color: itemAccent, backgroundColor: `color-mix(in srgb, ${itemAccent} 12%, transparent)` } : undefined} type="button" role="radio" aria-checked={selected} className={`flex w-fit max-w-full items-center rounded-full py-1 text-left text-sm leading-5 ${selected ? 'font-semibold text-foreground' : 'text-muted-foreground hover:bg-muted hover:text-foreground'}`} onClick={event => selectCategory(item, event.detail === 0)}>
            <span className="size-3 shrink-0 rounded-full" style={{ backgroundColor: itemAccent }} />
            <span data-measure={item} className={categoryLabel(item).length > 3 ? 'truncate' : 'whitespace-nowrap'} title={categoryLabel(item)}>{categoryLabel(item)}</span>
            {percent && <span data-measure={percent} className="ml-1 shrink-0 whitespace-nowrap text-xs tabular-nums opacity-65">{percent}</span>}
          </button>;
        })}
        </div>
        {/* Keep the pin in the space after 全部, scrolling with that row on long lists. */}
        <button type="button" aria-label={t('固定分类筛选')} aria-pressed={pinned} onClick={togglePin}
          className="category-filter-pin absolute top-0 right-0 grid h-9 place-items-center pt-1 text-muted-foreground aria-pressed:text-[#0b84f3]">
          <svg aria-hidden="true" width="16" height="16" viewBox="0 0 20 20" className={pinned ? undefined : 'rotate-[40deg]'}
            fill="none" stroke="currentColor" strokeWidth="1.65" strokeLinecap="round" strokeLinejoin="round">
            <path fill={pinned ? 'currentColor' : 'none'} d="M5 1.6h10v1.8l-1.9 1.5v4.3l2.4 1.9c.8.6 1.2 1.4 1.2 2.3H3.3c0-.9.4-1.7 1.2-2.3l2.4-1.9V4.9L5 3.4Z"/>
            <path d="M10 13.4v5"/>
          </svg>
        </button>
      </div>
    </div>
    </div>
    <button ref={handleRef} type="button" {...dragHandlers} aria-expanded={open} aria-controls={panelId} aria-hidden={handleHidden} inert={handleHidden}
      className={`category-filter-handle grid h-14 w-6.5 touch-none place-items-center text-white shadow-md transition-[filter] hover:brightness-95 ${side==='left'?'rounded-r-lg':'rounded-l-lg'}`}
      style={{ ...handlePosition, backgroundColor: accent, transform: pinned && open ? `translate3d(${handleOffsetX}px,0,0)` : undefined }}
      data-pinned={pinned || undefined} aria-label={handleLabel} title={pinned ? handleLabel : t('分类筛选')} onClick={(event) => toggleAfterDrag(!open, event.detail === 0)}>
      <HandleArrow className="size-4"/>
    </button>
  </div>;
}
