type Box = { top: number; bottom: number; left: number; right: number };
type Side = 'left' | 'right';
const gap = 8;

// Keep the saved category position intact. Only move a floating control
// when its intended rectangle would cover one of the other controls.
export function freeTop(box: Box, obstacles: Box[], min: number, max: number): number | undefined {
  const height = box.bottom - box.top;
  const relevant = obstacles.filter(b => box.left < b.right + gap && box.right > b.left - gap);
  const target = Math.max(min, Math.min(box.top, max));
  const candidates = [target, ...relevant.flatMap(b => [b.top - height - gap, b.bottom + gap])];
  return candidates.filter(y => y >= min && y <= max &&
    relevant.every(b => y + height + gap <= b.top || y >= b.bottom + gap))
    .sort((a,b) => Math.abs(a - target) - Math.abs(b - target))[0];
}

export function miniPlacement(box: Box, side: Side, filter: Box | undefined, min: number, max: number) {
  const top = Math.min(max, Math.max(min, box.top));
  const height = box.bottom - box.top;
  if (!filter || top + height + gap <= filter.top || top >= filter.bottom + gap) {
    return { top, reserved: 0, inset: 0 };
  }
  const occupied = Math.ceil(filter.right - filter.left + gap);
  // Across the screen, fit beside the drawer without moving the chosen height.
  if ((side === 'left') !== (filter.left === 0)) return { top, reserved: occupied, inset: 0 };
  const y = freeTop(box, [filter], min, max);
  // On the same edge, only move sideways if a tall drawer blocks every height.
  return y === undefined ? { top, reserved: occupied, inset: occupied } : { top: y, reserved: 0, inset: 0 };
}

function filterBox(): Box | undefined {
  const shell = document.querySelector<HTMLElement>('[data-mobile-category-filter]');
  if (!shell?.offsetWidth) return;
  const handle = shell.querySelector<HTMLElement>('.category-filter-handle')!;
  const h = handle.getBoundingClientRect();
  const open = shell.dataset.open === 'true';
  const pinned = !!handle.dataset.pinned;
  const panel = shell.getBoundingClientRect();
  // Measure the final docked edges, independent of the reveal animation.
  const width = (open ? panel.width : 0) + (!open || pinned ? h.width : 0);
  const left = shell.dataset.side === 'left' ? 0 : innerWidth - width;
  const extents = open && pinned ? [panel, h] : [open ? panel : h];
  return { left, right: left + width, top: Math.min(...extents.map(r => r.top)), bottom: Math.max(...extents.map(r => r.bottom)) };
}

export function positionMini(dock: HTMLElement, side: Side, requestedTop: number | undefined, aboveList: boolean) {
  const nav = document.querySelector<HTMLElement>('[data-reader-mobile-nav]');
  const toolbar = aboveList ? document.querySelector<HTMLElement>('[data-timeline-toolbar]') : null;
  function place() {
    const navHeight = nav?.offsetHeight ?? 0;
    dock.style.setProperty('--mini-bottom', navHeight ? (navHeight + gap) + 'px' : 'calc(16px + env(safe-area-inset-bottom, 0px))');
    dock.style.removeProperty('--mini-rise');
    dock.style.removeProperty('--mini-inset');
    dock.style.removeProperty('--mini-reserved');
    const filter = aboveList ? filterBox() : undefined;
    const base = dock.getBoundingClientRect();
    const desired = requestedTop ?? base.top;
    const safe = 12 + (parseFloat(getComputedStyle(dock).getPropertyValue('--mini-safe-top')) || 0);
    const min = Math.max(safe, (toolbar?.offsetHeight ?? 0) + gap);
    const {top, reserved, inset} = miniPlacement(
      {left:base.left, right:base.right, top:desired, bottom:desired+base.height}, side, filter, min, base.top);
    dock.style.setProperty('--mini-reserved', reserved + 'px');
    dock.style.setProperty('--mini-inset', inset + 'px');
    dock.style.setProperty('--mini-rise', (base.top - top) + 'px');
  }
  place();
  const observer = new ResizeObserver(place);
  observer.observe(dock);
  if (nav) observer.observe(nav, {box:'border-box'});
  if (toolbar) observer.observe(toolbar);
  window.addEventListener('resize', place);
  if (aboveList) document.addEventListener('silk-category-layout', place);
  return () => {
    observer.disconnect();
    window.removeEventListener('resize', place);
    document.removeEventListener('silk-category-layout', place);
  };
}
