import type { Post } from '../App';
import { videosOf } from './video-queue.ts';
import { VideoPlayback } from './video-session.ts';

type Cover = {post: Post; key: string};
export type RegisterCover = (button: HTMLElement, post: Post, key: string) => () => void;

// A visible corner is enough for very tall portrait covers, but an occluded
// timeline behind a detail sheet must never win over the foreground list.
export function nearestCover(visible: Iterable<HTMLElement>, width: number, height: number,
  hit: (x: number, y: number) => Element | null) {
  let best: HTMLElement | null = null;
  let score = Infinity;
  for (const button of visible) {
    const r = button.getBoundingClientRect();
    const top = Math.max(0, r.top), bottom = Math.min(height, r.bottom);
    const left = Math.max(0, r.left), right = Math.min(width, r.right);
    if (bottom <= top || right <= left) continue;
    const distance = Math.hypot((r.left + r.right - width) / 2, (r.top + r.bottom - height) / 2);
    if (distance >= score || !button.contains(hit((left + right) / 2, (top + bottom) / 2))) continue;
    best = button;
    score = distance;
  }
  return best;
}

export function createVideoPreloader() {
  const covers = new Map<HTMLElement, Cover>();
  let observer: IntersectionObserver | undefined;
  const visible = new Set<HTMLElement>();
  const register: RegisterCover = (button, post, key) => {
    covers.set(button, {post, key});
    observer?.observe(button);
    return () => {
      covers.delete(button);
      observer?.unobserve(button);
      if (visible.delete(button)) schedule?.();
    };
  };
  let schedule: (() => void) | undefined;
  function observe(change: (value: VideoPlayback | null) => void) {
    if (typeof IntersectionObserver === 'undefined') return;
    let timer: ReturnType<typeof setTimeout> | undefined;
    let candidate: Cover | undefined;
    let disposed = false;
    const select = () => {
      if (disposed) return;
      const el = !document.hidden && nearestCover(visible, innerWidth, innerHeight, (x,y) => document.elementFromPoint(x,y));
      const next = el ? covers.get(el) : undefined;
      if (next === candidate) return;
      candidate = next;
      // The source, cursor and read eligibility are bound only on click.
      const first = next && videosOf(next.post, false).find(video => video.key === next.key);
      change(first ? new VideoPlayback({first, take: async () => null}, async () => false) : null);
    };
    const defer = () => {
      clearTimeout(timer);
      if (document.hidden) select();
      else timer = setTimeout(select, 300);
    };
    schedule = defer;
    const current = new IntersectionObserver(entries => {
      if (disposed) return;
      for (const entry of entries) {
        const button = entry.target as HTMLElement;
        if (entry.isIntersecting && covers.has(button)) visible.add(button);
        else visible.delete(button);
      }
      defer();
    });
    observer = current;
    covers.forEach((_, button) => current.observe(button));
    document.addEventListener('scroll', defer, {capture:true, passive:true});
    window.addEventListener('resize', defer);
    document.addEventListener('visibilitychange', defer);
    return () => {
      clearTimeout(timer);
      disposed = true;
      schedule = undefined;
      current.disconnect();
      observer = undefined;
      visible.clear();
      document.removeEventListener('scroll', defer, true);
      window.removeEventListener('resize', defer);
      document.removeEventListener('visibilitychange', defer);
    };
  }
  return { register, observe };
}
