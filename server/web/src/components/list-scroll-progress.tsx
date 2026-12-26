import { t } from '../i18n.ts';
import { useEffect, useRef } from 'react';
import { feedReadProgress, listScrollProgress, topicReadProgress, type FeedProgressInput, type FeedProgressState } from '../lib/list-scroll-progress';

type TopicProgress = { total: number; postIds: string[]; hasMore: boolean; loading: boolean; ready: boolean };

export function ListScrollProgress({ accent, topic, feed, feedState, postRows=false }: { accent: string; topic?: TopicProgress; feed?: FeedProgressInput; feedState?: FeedProgressState; postRows?:boolean }) {
  const track = useRef<HTMLDivElement>(null);
  const fill = useRef<HTMLDivElement>(null);
  const ordinals = useRef(new Map<string, number>());
  const initialTotal = useRef(topic?.total ?? 0);
  useEffect(() => {
    if (topic) for (const id of topic.postIds) if (!ordinals.current.has(id)) ordinals.current.set(id, ordinals.current.size + 1);
    let frame: number | null = null;
    const update = () => {
      frame = null;
      const surface = document.scrollingElement ?? document.documentElement;
      let progress = listScrollProgress(surface.scrollTop, surface.scrollHeight, surface.clientHeight);
      if (topic) {
        if (!topic.ready) {
          progress = 0;
        } else {
          const viewportBottom = window.innerHeight;
          let ordinal = 0, fraction = 0;
          for (const row of document.querySelectorAll<HTMLElement>('article[data-topic-progress-post]')) {
            const rank = ordinals.current.get(row.dataset.topicProgressPost ?? '');
            if (!rank) continue;
            const rect = row.getBoundingClientRect();
            if (rect.top >= viewportBottom) continue;
            if (rank < ordinal) continue;
            ordinal = rank;
            fraction = Math.max(0, Math.min(1, (viewportBottom - rect.top) / Math.max(rect.height, 1)));
          }
          const footer = document.querySelector<HTMLElement>('[data-topic-list-footer]');
          const complete = !topic.hasMore && !topic.loading && !!footer && footer.getBoundingClientRect().top <= viewportBottom;
          progress = surface.scrollTop <= 0 ? 0 : topicReadProgress(initialTotal.current, ordinal, fraction, complete);
        }
      }
      if (feed && feedState) {
        const viewportBottom = window.innerHeight - (window.innerWidth < 768 ? 80 : 0);
        const rows = [...document.querySelectorAll<HTMLElement>(postRows?'article[data-topic-progress-post]':'[data-timeline-key]')].map(row => {
          const rect = row.getBoundingClientRect();
          return { key: (postRows?row.dataset.topicProgressPost:row.dataset.timelineKey) ?? '', top: rect.top, height: rect.height };
        });
        const footer = document.querySelector<HTMLElement>('[data-list-pagination-footer]');
        progress = feedReadProgress(feedState, feed, rows, viewportBottom, surface.scrollTop <= 0,
          !!footer && footer.getBoundingClientRect().top <= viewportBottom);
      }
      if (feed && feedState) track.current?.setAttribute('aria-valuetext', feedState.total === null ? t('正在获取完整列表数量') : `${Math.min(progress < 1 ? 99 : 100, Math.round(progress * 100))}% ${postRows?t('当前主题阅读位置'):t('当前列表浏览位置')}`);
      if (fill.current) fill.current.style.transform = `scaleX(${progress})`;
      track.current?.setAttribute('aria-valuenow', String(progress < 1 ? Math.min(99, Math.round(progress * 100)) : 100));
    };
    const schedule = () => {
      if (frame === null) frame = window.requestAnimationFrame(update);
    };
    const resize = new ResizeObserver(schedule);
    resize.observe(document.documentElement);
    resize.observe(document.body);
    window.addEventListener('scroll', schedule, { passive: true });
    window.addEventListener('resize', schedule);
    document.addEventListener('load', schedule, true);
    update();
    return () => {
      resize.disconnect();
      window.removeEventListener('scroll', schedule);
      window.removeEventListener('resize', schedule);
      document.removeEventListener('load', schedule, true);
      if (frame !== null) window.cancelAnimationFrame(frame);
    };
  }, [topic, feed, feedState, postRows]);
  return <div ref={track} data-list-scroll-progress role="progressbar" aria-label={topic||postRows?t('当前主题阅读位置'):feed?t('当前列表浏览位置'):t('当前已加载列表的滚动位置')} aria-valuemin={0} aria-valuemax={100} aria-valuenow={0} aria-valuetext={feed&&feedState?.total===null?t('正在获取完整列表数量'):undefined} className="pointer-events-none overflow-hidden" style={{ height: '1.8px', backgroundColor: `color-mix(in srgb, ${accent} 12%, var(--card))` }}>
    <div ref={fill} className="h-full w-full origin-left rounded-r" style={{ backgroundColor: accent, transform: 'scaleX(0)' }} />
  </div>;
}
