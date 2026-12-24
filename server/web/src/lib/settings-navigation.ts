import { useLayoutEffect, useRef, useState } from 'react';
import type { SettingsPage } from '@/components/settings-panel';
import type { ModelEditorState } from '@/components/model-settings';
import type { ChannelPage } from '@/components/youtube-sources-setting';
import type { SettingsMemory } from './settings-memory';

type SettingsLocation = {
  page: SettingsPage;
  youtubePage?: ChannelPage;
  podcastPage?: ChannelPage;
  modelEditor?: ModelEditorState;
};
type Entry = { id: number; parent?: number; route: SettingsLocation };
type Position = { top: number; fields: SettingsMemory };

function nested(route: SettingsLocation) {
  return !!(route.youtubePage || route.podcastPage || route.modelEditor ||
    route.page === 'sources' || route.page === 'blocked');
}

function currentEntry(): Entry | undefined {
  return window.history.state?.silkSettingsEntry;
}

// The subscription list and search results may still be loading on Back.
// Retry on content resize, but never pull the user back after they interact.
function restorePosition(entry: Entry, position: Position) {
  const top = position.top;
  const active = () => currentEntry()?.id === entry.id && window.location.pathname === '/settings';
  let restoring = true;
  const restore = () => {
    if (restoring && active()) window.scrollTo({top, behavior:'instant'});
  };
  const observer = new ResizeObserver(restore);
  const stop = () => {
    restoring = false;
    observer.disconnect();
  };
  const remember = () => {
    if (active() && !restoring) position.top = Math.max(0, window.scrollY);
  };
  const events = ['pointerdown','wheel','touchstart','keydown'];
  for (const event of events) window.addEventListener(event, stop, {passive:true});
  window.addEventListener('scroll', remember, {passive:true});
  restore();
  const frame = requestAnimationFrame(restore);
  if (top > 0) observer.observe(document.body);
  const timeout = window.setTimeout(stop, top > 0 ? 10000 : 100);
  return () => {
    stop();
    window.clearTimeout(timeout);
    cancelAnimationFrame(frame);
    window.removeEventListener('scroll', remember);
    for (const event of events) window.removeEventListener(event, stop);
  };
}

export function useSettingsNavigation(active: boolean) {
  const positions = useRef(new Map<number, Position>());
  const sequence = useRef(Date.now());
  const [entry, setEntry] = useState<Entry>(() => currentEntry() ?? {id:0, route:{page:null}});
  const latest = useRef(entry);
  latest.current = entry;
  function position(id: number) {
    const cache = positions.current;
    // Repeated child visits must not evict the active parent.
    const saved = cache.get(id) ?? {top:0, fields:new Map()};
    cache.delete(id);
    if (cache.size >= 32) cache.delete(cache.keys().next().value!);
    cache.set(id, saved);
    return saved;
  }
  const screen = position(entry.id);
  useLayoutEffect(() => {
    if (active) return restorePosition(entry, screen);
  }, [active, entry, screen]);

  function write(next: Entry, push = false) {
    const state = {...window.history.state, silkSettingsEntry:next};
    if (push) window.history.pushState(state, '');
    else window.history.replaceState(state, '');
    setEntry(next);
  }
  function restore() {
    const current = currentEntry();
    if (current) setEntry(current);
    else write({id:++sequence.current, route:{page:null}});
  }
  function remember() {
    const current = currentEntry();
    if (current?.id === entry.id) position(current.id).top = Math.max(0,window.scrollY);
  }
  function change(route: SettingsLocation) {
    if (window.location.pathname !== '/settings') return;
    const current = currentEntry();
    // A badge can open a child directly from the already active subscriptions tab.
    if (current && !nested(current.route) && !nested(route) && current.route.page === route.page) return;
    if (current?.parent !== undefined && !nested(route)) {
      remember();
      window.history.back();
    } else if (current && !nested(current.route) && nested(route)) {
      remember();
      write({id:++sequence.current, parent:current.id, route}, true);
    } else {
      write({id:++sequence.current, parent:current?.parent, route});
    }
  }
  function open(pending: boolean, setup: boolean) {
    const current = currentEntry();
    if (current?.parent !== undefined) {
      change({page:current.route.modelEditor ? null : 'subscriptions'});
      return;
    }
    change({ page: pending || setup ? 'subscriptions' : current?.route.page ?? null });
    if (pending) change({page:'subscriptions', youtubePage:'pending'});
  }
  return {
    open, restore, remember,
    props: {
      ...entry.route,
      memory: screen.fields,
      parentMemory: entry.parent === undefined ? screen.fields : position(entry.parent).fields,
      onPage: (page: SettingsPage) => change({page}),
      onYouTubePage: (youtubePage: ChannelPage) => change({page:'subscriptions', youtubePage}),
      onPodcastPage: (podcastPage: ChannelPage) => change({page:'subscriptions', podcastPage}),
      onModelEditor: (modelEditor?: ModelEditorState) => {
        // Ignore a late save after Back and subsequent navigation.
        if (latest.current === entry) change({page:null, modelEditor});
      },
    },
  };
}
