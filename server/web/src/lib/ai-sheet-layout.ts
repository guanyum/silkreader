export function aiSheetLayout(layoutHeight: number, visibleHeight: number, offsetTop: number) {
  const height = Math.max(0, visibleHeight);
  const visibleBottom = Math.round(Math.max(0, offsetTop) + height);
  const rootHeight = Math.max(Math.round(layoutHeight), visibleBottom);
  return {
    rootHeight,
    sheetHeight: Math.round(height * 0.92),
    bottomInset: rootHeight - visibleBottom,
  };
}

export function lockAiBackgroundScroll(browser = window) {
  const { body, documentElement: root } = browser.document;
  const previousRoot = {
    overflowY: root.style.overflowY,
    overscrollBehaviorY: root.style.overscrollBehaviorY,
    scrollbarGutter: root.style.scrollbarGutter,
  };
  const previousBody = {
    position: body.style.position,
    top: body.style.top,
    left: body.style.left,
    width: body.style.width,
  };
  const left = browser.scrollX;
  const top = browser.scrollY;

  if (browser.innerWidth > root.clientWidth && !browser.getComputedStyle(root).scrollbarGutter?.includes('stable')) {
    root.style.scrollbarGutter = 'stable';
  }
  root.style.overflowY = 'hidden';
  root.style.overscrollBehaviorY = 'none';
  // Mobile browsers can still move their visual viewport during a gesture.
  // Anchor the page itself to the saved reading position while it is locked.
  Object.assign(body.style, { position: 'fixed', top: `${-top}px`, left: `${-left}px`, width: '100%' });

  return () => {
    Object.assign(body.style, previousBody);
    Object.assign(root.style, previousRoot);
    if (browser.scrollX !== left || browser.scrollY !== top) browser.scrollTo({ left, top, behavior: 'instant' });
  };
}
