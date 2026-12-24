import type { ReadDiagnostics } from './read-diagnostics';

export const readVisiblePixels = 50;

type Bounds = Pick<DOMRect, 'top' | 'bottom' | 'left' | 'right'>;

export function visibleHeight(card: Bounds, viewport: Bounds) {
  if (Math.min(card.right, viewport.right) <= Math.max(card.left, viewport.left)) return 0;
  return Math.max(0, Math.min(card.bottom, viewport.bottom) - Math.max(card.top, viewport.top));
}

type ReaderSurface = {
  surface: HTMLElement;
  scroller?: HTMLElement;
  header?: HTMLElement | null;
  footer?: HTMLElement | null;
  detail?: boolean;
  diagnostics?: ReadDiagnostics;
  ready: () => boolean;
  eligible: (id: string) => boolean;
  onVisible: (ids: string[]) => void;
};

export function observeVisibleReads(options: ReaderSurface) {
  const { surface, scroller, header, footer, diagnostics } = options;
  const doc = surface.ownerDocument;
  const win = doc.defaultView!;
  const visual = win.visualViewport;
  const selector = options.detail ? 'article[data-detail-readable="true"][data-post-id]' : 'article[data-post-id]';
  const tracked = new Set<HTMLElement>();
  const candidates = new Set<HTMLElement>();
  // Remember already-read occurrences too. Manually marking one unread must
  // survive a rerender until the card leaves and enters the reading area again.
  const entered = new Map<HTMLElement, string>();
  let disposed = false, started = false;
  let frame: number | undefined;

  function measure() {
    frame = undefined;
    if (disposed || doc.hidden || !surface.isConnected || !options.ready() ||
        surface.closest('[hidden],[inert],[aria-hidden="true"]')) return;
    const top = visual?.offsetTop ?? 0, left = visual?.offsetLeft ?? 0;
    const clip = scroller?.getBoundingClientRect();
    const head = header?.getBoundingClientRect(), foot = footer?.getBoundingClientRect();
    const viewport = {
      top: Math.max(top, clip?.top ?? top, head?.height ? head.bottom : top),
      bottom: Math.min(top + (visual?.height ?? win.innerHeight), clip?.bottom ?? Infinity, foot?.height ? foot.top : Infinity),
      left: Math.max(left, clip?.left ?? left),
      right: Math.min(left + (visual?.width ?? win.innerWidth), clip?.right ?? Infinity),
    };
    const ids = new Set<string>();
    for (const article of candidates) {
      const id = article.dataset.postId;
      const pixels = visibleHeight(article.getBoundingClientRect(), viewport);
      if (!id || !pixels || article.closest('[hidden],[inert],[aria-hidden="true"]') ||
          win.getComputedStyle(article).visibility !== 'visible') {
        entered.delete(article);
        continue;
      }
      const trace = diagnostics?.find(article);
      trace?.observe(pixels);
      if (pixels < readVisiblePixels) {
        entered.delete(article);
        continue;
      }
      if (entered.get(article) === id) continue;
      entered.set(article, id);
      if (article.dataset.unread !== 'true' || !options.eligible(id)) continue;
      trace?.reached(pixels);
      ids.add(id);
    }
    if (ids.size) options.onVisible([...ids]);
  }

  function refresh() {
    if (!disposed && started && frame === undefined) frame = win.requestAnimationFrame(measure);
  }
  // Intersection only selects nearby cards. A transition from 1 to 50 pixels
  // need not trigger another intersection, so scroll and resize measure too.
  const intersection = win.IntersectionObserver && new win.IntersectionObserver(entries => {
    for (const entry of entries) {
      const article = entry.target as HTMLElement;
      if (!tracked.has(article)) continue;
      if (entry.isIntersecting) candidates.add(article);
      else { candidates.delete(article); entered.delete(article); }
    }
    refresh();
  }, { root: scroller ?? null, rootMargin: '100% 0px' });
  const resize = win.ResizeObserver && new win.ResizeObserver(refresh);
  function syncCards() {
    const current = new Set(surface.querySelectorAll<HTMLElement>(selector));
    for (const article of tracked) {
      if (current.has(article)) continue;
      intersection?.unobserve(article);
      resize?.unobserve(article);
      tracked.delete(article);
      candidates.delete(article);
      entered.delete(article);
    }
    for (const article of current) {
      if (tracked.has(article)) continue;
      tracked.add(article);
      if (intersection) intersection.observe(article);
      else candidates.add(article);
      resize?.observe(article);
    }
    refresh();
  }
  const mutations = new win.MutationObserver(records => {
    if (records.some(record => record.attributeName === 'data-post-id' || record.attributeName === 'data-detail-readable' ||
      [...record.addedNodes, ...record.removedNodes].some(node => node instanceof win.Element &&
        (node.matches(selector) || node.querySelector(selector))))) syncCards();
    else refresh();
  });
  mutations.observe(surface, { subtree: true, childList: true, attributes: true,
    attributeFilter: ['hidden','inert','aria-hidden','data-post-id','data-detail-readable','data-unread'] });
  // Modal dialogs temporarily hide the list from accessibility and interaction.
  for (let el = surface.parentElement; el; el = el.parentElement) {
    mutations.observe(el, { attributes: true, attributeFilter: ['inert','aria-hidden','hidden'] });
  }
  for (const el of [surface, header, footer]) if (el) resize?.observe(el);
  const events: [EventTarget, string][] = [
    [scroller ?? win, 'scroll'], [scroller ?? win, 'scrollend'], [win, 'resize'],
    [win, 'pageshow'], [doc, 'visibilitychange'], [surface, 'transitionend'],
  ];
  if (visual) events.push([visual, 'scroll'], [visual, 'resize']);
  if (header) events.push([header, 'transitionend']);
  for (const [target, name] of events) target.addEventListener(name, refresh, { passive: true });
  syncCards();
  // List restoration and detail focus both position the page in two frames.
  frame = win.requestAnimationFrame(() => {
    if (disposed) return;
    frame = win.requestAnimationFrame(() => { started = true; frame = undefined; refresh(); });
  });
  return {
    refresh,
    dispose() {
      disposed = true;
      if (frame !== undefined) win.cancelAnimationFrame(frame);
      for (const [target, name] of events) target.removeEventListener(name, refresh);
      intersection?.disconnect();
      resize?.disconnect();
      mutations.disconnect();
    },
  };
}
