import { swipeStep } from './video-queue.ts';

const settleDelay = 200;
const positionTolerance = 2;

// Same-document touches use the finger's displacement, never the fling distance.
// YouTube owns touches inside its iframe. Those use native scroll snapping with
// only one neighbour available on either side, preserving the player controls.
export function videoPager(area: HTMLElement, current: HTMLElement, options: {
  locked: () => boolean;
  suspend: () => void;
  settle: (direction: number) => void;
}) {
  let gesture: {x:number; y:number; at:number; mode:'pending'|'native'|'drag'; turned:boolean} | undefined;
  // clientX/Y are viewport coordinates. The scroll offset, snap points and
  // translateY are always measured in the local axes of the frame.
  const turned = () => getComputedStyle(area).getPropertyValue('--film-turned').trim() === '1';
  let suspended = false;
  let offset = 0;
  function translate(delta: number) {
    offset = delta;
    if (delta) area.style.setProperty('--video-drag', `${-delta}px`);
    else area.style.removeProperty('--video-drag');
  }
  let animation = 0, aligned = 0;
  let recovery: ReturnType<typeof setTimeout> | undefined;
  let observed = 0;
  let committed = false;
  function cancelRecovery() {
    clearTimeout(recovery);
    recovery = undefined;
    cancelAnimationFrame(aligned);
    aligned = 0;
  }
  const anchor = () => current.offsetTop;
  const distance = () => area.scrollTop - anchor();
  function suspend() {
    if (suspended) return;
    suspended = true;
    area.dataset.sliding = 'true';
    options.suspend();
  }
  function align(top: number) {
    area.style.scrollSnapType = 'none';
    area.scrollTop = top;
    area.style.scrollSnapType = '';
  }
  function done(direction: number) {
    cancelRecovery();
    suspended = false;
    // A step rotates the mounted pages. Ignore any late scroll events from the
    // old layout until React connects the pager for the new current page.
    committed = direction !== 0;
    if (!committed) {
      translate(0);
      align(anchor());
      delete area.dataset.sliding;
    }
    options.settle(direction);
  }
  function reset() {
    cancelAnimationFrame(animation);
    cancelRecovery();
    animation = 0;
    gesture = undefined;
    if (suspended) done(0);
    else { translate(0); align(anchor()); }
  }
  function settleNative() {
    if (committed || gesture || animation) return;
    if (options.locked()) { reset(); return; }
    const delta = distance();
    if (!suspended) {
      if (Math.abs(delta) <= 1) return;
      suspend();
    }
    const neighbor = delta > 0 ? current.nextElementSibling : current.previousElementSibling;
    const step = neighbor && Math.abs(delta) >= area.clientHeight / 2 ? Math.sign(delta) : 0;
    // A native iframe scroll can end between snap points. Always finish the
    // transition, even when returning to the same clip after a partial drag.
    if (step) align(anchor() + step * area.clientHeight);
    done(step);
  }
  function watchPosition(delta: number) {
    // Compare against the start of this window, not the preceding event.
    // Subpixel jitter should not extend it, but slow cumulative motion should.
    if (recovery !== undefined && Math.abs(delta - observed) <= positionTolerance) return;
    cancelRecovery();
    observed = delta;
    recovery = setTimeout(() => {
      // Native scrolling can update the position before delivering the event.
      const latest = distance();
      if (Math.abs(latest - observed) > positionTolerance) watchPosition(latest);
      else settleNative();
    }, settleDelay);
  }
  function scroll() {
    if (committed || animation || gesture?.mode === 'drag') return;
    if (options.locked()) { reset(); return; }
    const delta = distance();
    if (Math.abs(delta) > 1) suspend();
    if (!suspended || gesture) return;
    watchPosition(delta);
    if (Reflect.has(area, 'onscrollend')) return;
    cancelAnimationFrame(aligned);
    aligned = requestAnimationFrame(() => {
      aligned = requestAnimationFrame(() => {
        const delta = Math.abs(distance());
        if (delta <= 1 || Math.abs(delta - area.clientHeight) <= 1) settleNative();
      });
    });
  }
  function start(e: TouchEvent) {
    if (committed || animation || options.locked()) return;
    cancelRecovery();
    if (e.touches.length !== 1) { reset(); return; }
    const t = e.touches[0];
    gesture = {x:t.clientX, y:t.clientY, at:performance.now(), mode:'pending', turned:turned()};
  }
  function drag(e: TouchEvent) {
    if (!gesture || gesture.mode === 'native' || e.touches.length !== 1) return;
    const x = gesture.x - e.touches[0].clientX;
    const y = gesture.y - e.touches[0].clientY;
    const dx = gesture.turned ? y : x;
    const dy = gesture.turned ? -x : y;
    if (gesture.mode === 'pending') {
      if (Math.max(Math.abs(dx),Math.abs(dy)) < 7) return;
      // Keep tracking the held touch even when the browser owns the drag.
      if (Math.abs(dx) >= Math.abs(dy) || !e.cancelable) { gesture.mode = 'native'; return; }
      gesture.mode = 'drag';
      area.style.scrollSnapType = 'none';
    }
    e.preventDefault();
    // Do not let WebKit's scroll inertia race re-centring when React rotates
    // the three mounted slides. Only native iframe swipes change scrollTop.
    const limit = dy > 0 ? current.nextElementSibling : current.previousElementSibling;
    translate(limit ? Math.min(area.clientHeight, Math.max(-area.clientHeight,dy)) : 0);
    if (Math.abs(offset) > 1) suspend();
  }
  function end(e: TouchEvent) {
    const touch = gesture;
    gesture = undefined;
    if (touch?.mode !== 'drag') { scroll(); return; }
    const delta = offset;
    const height = area.clientHeight;
    const now = performance.now();
    const fast = Math.abs(delta) > 24 && Math.abs(delta) / Math.max(1,now-touch.at) > .45;
    const step = e.type === 'touchcancel' || options.locked() ? 0 : fast ? Math.sign(delta) : swipeStep(delta,height);
    const to = step * height;
    const duration = matchMedia('(prefers-reduced-motion: reduce)').matches ? 0 : 155;
    function finish() {
      cancelAnimationFrame(animation);
      animation = 0;
      done(step);
    }
    function tick(time: number) {
      const progress = duration ? Math.min(1, Math.max(0,time-now)/duration) : 1;
      translate(to + (delta-to) * (1-progress)**3);
      if (progress < 1) animation = requestAnimationFrame(tick);
      else finish();
    }
    // A throttled frame must not leave the translation in place after release.
    recovery = setTimeout(finish, settleDelay);
    animation = requestAnimationFrame(tick);
  }
  reset();
  let height = area.clientHeight, rotated = turned();
  const resize = new ResizeObserver(() => {
    const next = turned();
    if (height === area.clientHeight && rotated === next) return;
    height = area.clientHeight;
    rotated = next;
    reset();
  });
  resize.observe(area);
  area.addEventListener('touchstart', start, {passive:true});
  area.addEventListener('touchmove', drag, {passive:false});
  area.addEventListener('touchend', end);
  area.addEventListener('touchcancel', end);
  area.addEventListener('scroll', scroll, {passive:true});
  area.addEventListener('scrollend', settleNative);
  return () => {
    resize.disconnect();
    cancelAnimationFrame(animation);
    cancelRecovery();
    area.removeEventListener('touchstart', start);
    area.removeEventListener('touchmove', drag);
    area.removeEventListener('touchend', end);
    area.removeEventListener('touchcancel', end);
    area.removeEventListener('scroll', scroll);
    area.removeEventListener('scrollend', settleNative);
    translate(0);
    area.style.scrollSnapType = '';
    delete area.dataset.sliding;
  };
}
