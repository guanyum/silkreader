// Motion only: each reader keeps ownership of its modal, focus, and history.
export function bindReaderSheetDrag({ getSurface, getScrollSurface = getSurface, getOverlay, bottom, handleOnly = false, onClose }: {
  getSurface: () => HTMLElement | null;
  getScrollSurface?: () => HTMLElement | null;
  getOverlay: () => HTMLElement | null;
  bottom: boolean;
  handleOnly?: boolean;
  onClose: () => void;
}): () => void {
  let startX = 0;
  let startY = 0;
  let restingTop = 0;
  let startedAt = 0;
  let currentOffset = 0;
  let ownership: 'idle' | 'pending' | 'native-scroll' | 'drag-dismiss' = 'idle';
  let fromHandle = false;
  let animationFrame: number | null = null;
  let pendingOffset = 0;
  const overlay = getOverlay();
  let animationTimer: number | null = null;
  let pointerId: number | null = null;
  let dismissing = false;
  const paint = (offset: number) => {
    animationFrame = null;
    const surface = getSurface();
    if (!surface) return;
    const progress = Math.min(1, Math.abs(offset) / Math.max(1, bottom ? surface.clientHeight : window.innerWidth));
    surface.style.transform = bottom ? `translate3d(0, ${Math.max(0,offset)}px, 0)` : `translate3d(${offset}px, 0, 0)`;
    if(!bottom)surface.style.borderRadius = `${Math.min(26, Math.abs(offset) * 0.1)}px`;
    surface.style.boxShadow = '0 0 36px rgb(0 0 0 / 18%)';
    surface.style.willChange = 'transform, border-radius';
    if (overlay) overlay.style.opacity = String(Math.max(0, 1 - progress * 1.4));
  };
  const queuePaint = (offset: number) => {
    pendingOffset = offset;
    if (animationFrame === null) animationFrame = window.requestAnimationFrame(() => paint(pendingOffset));
  };
  const clearStyles = () => {
    const surface = getSurface();
    if (surface) { surface.style.transition = ''; surface.style.transform = ''; surface.style.borderRadius = ''; surface.style.boxShadow = ''; surface.style.willChange = ''; }
    if (overlay) { overlay.style.transition = ''; overlay.style.opacity = ''; }
  };
  const settle = (complete: boolean) => {
    const dragged = ownership === 'drag-dismiss';
    ownership = 'idle';
    // A tap, native scroll or undecided gesture never moved the sheet.
    if (!dragged) return;
    if (animationFrame !== null) { window.cancelAnimationFrame(animationFrame); animationFrame = null; }
    const surface = getSurface();
    if (!surface) return;
    surface.style.transition = 'transform 220ms cubic-bezier(.22,1,.36,1), border-radius 220ms ease-out';
    if (overlay) overlay.style.transition = 'opacity 180ms ease-out';
    if (complete) {
      dismissing = true;
      if(bottom){
        // Use actual placement for centered detail and bottom-aligned article panels.
        const exitDistance = window.innerHeight - restingTop + 32;
        surface.style.transform = `translate3d(0, ${exitDistance}px, 0)`;
      }
      else{
        const direction = currentOffset < 0 ? -1 : 1;
        const exitDistance = direction * (surface.getBoundingClientRect().width + 32);
        surface.style.transform = `translate3d(${exitDistance}px, 0, 0)`;
        surface.style.borderRadius = '28px';
      }
      if (overlay) overlay.style.opacity = '0';
      animationTimer = window.setTimeout(() => { animationTimer = null; onClose(); }, 220);
    } else {
      surface.style.transform = 'translate3d(0, 0, 0)';
      if(!bottom)surface.style.borderRadius = '0';
      if (overlay) overlay.style.opacity = '1';
      animationTimer = window.setTimeout(() => { animationTimer = null; clearStyles(); }, 220);
    }
  };
  const start = (target: EventTarget | null, x: number, y: number, requireHandle: boolean) => {
    const surface = getSurface();
    if (dismissing || !surface || !(target instanceof Element) || !surface.contains(target)) return false;
    const handle = target.closest('[data-reader-sheet-handle]');
    if (target.closest('button, a, input, textarea, select, [role="button"]') || (requireHandle && !handle)) return false;
    if (bottom && !handle && (getScrollSurface()?.scrollTop ?? 0) > 0) return false;
    if (animationTimer !== null) { window.clearTimeout(animationTimer); animationTimer = null; clearStyles(); }
    restingTop = surface.getBoundingClientRect().top;
    startX = x;
    startY = y;
    startedAt = performance.now();
    currentOffset = 0;
    fromHandle = Boolean(handle);
    ownership = 'pending';
    return true;
  };
  const onTouchStart = (event: TouchEvent) => {
    if (event.touches.length !== 1) { settle(false); return; }
    if (pointerId !== null) return;
    start(event.target, event.touches[0].clientX, event.touches[0].clientY, handleOnly);
  };
  const move = (x: number, y: number, event: { cancelable?: boolean; preventDefault(): void }) => {
    if (ownership !== 'pending' && ownership !== 'drag-dismiss') return;
    const deltaX = x - startX;
    const deltaY = y - startY;
    const horizontal = Math.abs(deltaX);
    const vertical = Math.abs(deltaY);
    if (ownership === 'pending') {
      if (Math.max(horizontal, vertical) < 10) return;
      const horizontalGesture = horizontal > vertical * 1.15;
      if (event.cancelable === false || (bottom ? horizontalGesture || deltaY <= 0 || (!fromHandle && (getScrollSurface()?.scrollTop ?? 0) > 0) : !horizontalGesture)) {
        // Ownership is final for this contact: do not steal a native scroll
        // when it reverses direction later in the same gesture.
        ownership = 'native-scroll';
        return;
      }
      ownership = 'drag-dismiss';
      const surface = getSurface();
      if (surface) surface.style.transition = 'none';
      if (overlay) overlay.style.transition = 'none';
    }
    // Once claimed, a returning drag remains ours until end/cancel, including
    // crossing its origin. Never hand a previously prevented touch to scrolling.
    if (event.cancelable !== false) event.preventDefault();
    currentOffset = bottom ? Math.max(0,Math.min(window.innerHeight,deltaY)) : Math.max(-window.innerWidth, Math.min(window.innerWidth, deltaX));
    queuePaint(currentOffset);
  };
  const onTouchMove = (event: TouchEvent) => {
    if (event.touches.length !== 1) { settle(false); return; }
    move(event.touches[0].clientX, event.touches[0].clientY, event);
  };
  const onTouchEnd = () => {
    if (ownership !== 'drag-dismiss') { ownership = 'idle'; return; }
    const elapsed = Math.max(1, performance.now() - startedAt);
    const velocity = Math.abs(currentOffset) / elapsed;
    settle(Math.abs(currentOffset) >= (bottom ? 88 : 72) || (Math.abs(currentOffset) >= 36 && velocity >= (bottom ? .45 : .5)));
  };
  const onTouchCancel = () => { settle(false); };
  const onPointerDown = (event: PointerEvent) => {
    if (event.pointerType === 'touch' || event.button !== 0 || pointerId !== null) return;
    if (start(event.target, event.clientX, event.clientY, true)) { pointerId = event.pointerId; event.preventDefault(); }
  };
  const onPointerMove = (event: PointerEvent) => {
    if (event.pointerId === pointerId) move(event.clientX, event.clientY, event);
  };
  const onPointerUp = (event: PointerEvent) => {
    if (event.pointerId !== pointerId) return;
    pointerId = null;
    onTouchEnd();
  };
  const onPointerCancel = (event: PointerEvent) => {
    if (event.pointerId !== pointerId) return;
    pointerId = null;
    onTouchCancel();
  };
  document.addEventListener('pointerdown', onPointerDown, true);
  document.addEventListener('pointermove', onPointerMove, true);
  document.addEventListener('pointerup', onPointerUp, true);
  document.addEventListener('pointercancel', onPointerCancel, true);
  document.addEventListener('touchstart', onTouchStart, { capture: true, passive: true });
  document.addEventListener('touchmove', onTouchMove, { capture: true, passive: false });
  document.addEventListener('touchend', onTouchEnd, { capture: true, passive: true });
  document.addEventListener('touchcancel', onTouchCancel, { capture: true, passive: true });
  return () => {
    document.removeEventListener('pointerdown', onPointerDown, true);
    document.removeEventListener('pointermove', onPointerMove, true);
    document.removeEventListener('pointerup', onPointerUp, true);
    document.removeEventListener('pointercancel', onPointerCancel, true);
    if (animationFrame !== null) window.cancelAnimationFrame(animationFrame);
    document.removeEventListener('touchstart', onTouchStart, true);
    document.removeEventListener('touchmove', onTouchMove, true);
    document.removeEventListener('touchend', onTouchEnd, true);
    document.removeEventListener('touchcancel', onTouchCancel, true);
    if (animationTimer !== null) { window.clearTimeout(animationTimer); animationTimer = null; }
    clearStyles();
  };
}
