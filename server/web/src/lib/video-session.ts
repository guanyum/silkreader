import type { Clip, VideoQueue } from './video-queue.ts';
import { needsExternalYouTubePlayer } from '../../../shared/youtube.ts';

export type VideoLoop = 'none' | 'all' | 'one';

export type PlaybackHandle = {
  enter: () => void;
  leave: () => void;
  canReuseYouTube?: () => boolean;
};

// A player can outlive the slide, including late iframe and play() callbacks.
// Revoke ownership before pause(), even if pause dispatches synchronous events.
export class VideoSession {
  private players = new Map<string, PlaybackHandle>();
  private owner: string | null = null;
  private marked = new Set<string>();
  private loop?: VideoLoop;
  private waiting?: PlaybackHandle;
  private finished = new Set<string>();
  resumePendingLoop?: () => void;
  // An embed denial applies to this video, never to the shared iframe's next video.
  readonly deniedEmbeds = new Set<string>();
  positions = new Map<string, number>();
  durations = new Map<string, number>();
  paused = new Set<string>();
  muted = false;
  // A blocked start can be resumed silently on a small drag that snaps back.
  // A real change of video must try the listener's preference again.
  blockedSoundKey: string | null = null;
  rate = 1;
  locked = false;
  read: (clip: Clip) => Promise<boolean>;

  constructor(read: VideoSession['read']) {
    this.read = read;
  }

  attach(key: string, handle: PlaybackHandle) {
    this.players.set(key, handle);
    if (this.owner === key) handle.enter();
    return () => {
      if (this.players.get(key) !== handle) return;
      this.players.delete(key);
      if (this.owner === key) this.stop(handle);
    };
  }

  private stop(handle?: PlaybackHandle) {
    this.waiting = undefined;
    this.locked = false;
    handle?.leave();
  }

  // Only the current slide gets focus. Its player may still be loading,
  // blocked by autoplay policy, or unavailable altogether.
  focus(clip: Clip | null) {
    const key = clip?.key ?? null;
    if (this.owner === key) return;
    const old = this.owner;
    this.owner = null;
    if (old) this.stop(this.players.get(old));
    this.owner = key;
    if (!clip) return;
    if (clip.key !== this.blockedSoundKey) this.blockedSoundKey = null;
    this.markVisible(clip);
    this.players.get(clip.key)?.enter();
  }

  private markVisible(clip: Clip) {
    const id = clip.post.id;
    if (!clip.readable || !clip.post.unread || !/^\d+$/.test(id) || this.marked.has(id)) return;
    this.marked.add(id);
    void this.read(clip).then(ok => { if (!ok) this.marked.delete(id); }, () => this.marked.delete(id));
  }

  owns(key: string, handle: PlaybackHandle) {
    return this.owner === key && this.players.get(key) === handle;
  }

  loopFor(clip: Clip): VideoLoop {
    return this.loop ?? (clip.short ? 'one' : 'none');
  }

  setLoop(mode: VideoLoop) {
    this.loop = mode;
    if (mode === 'all' || !this.waiting || !this.owner) return;
    const player = this.waiting;
    this.waiting = undefined;
    if (mode === 'one') this.replay(this.owner, player);
  }

  private replay(key: string, player: PlaybackHandle) {
    this.paused.delete(key);
    player.enter();
  }

  finish(clip: Clip, player: PlaybackHandle) {
    if (!this.owns(clip.key, player)) return;
    this.finished.add(clip.key);
    const mode = this.loopFor(clip);
    if (mode === 'one') return this.replay(clip.key, player);
    this.paused.add(clip.key);
    if (mode === 'all') {
      this.waiting = player;
      this.resumePendingLoop?.();
    }
  }

  // Only consume an end event once a real successor (or a confirmed wrap)
  // exists. Changing focus or resuming the clip invalidates a pending turn.
  advanceLoop(current: Clip, target: Clip) {
    const player = this.waiting;
    if (!player || !this.owns(current.key, player)) return false;
    this.waiting = undefined;
    if (target.key === current.key) {
      this.replay(current.key, player);
      return false;
    }
    // A natural ending can be played again. Preserve a deliberate user pause.
    if (this.finished.has(target.key)) this.paused.delete(target.key);
    return true;
  }

  requiresYouTubeSite(clip: Clip) {
    return !!clip.youtube && (needsExternalYouTubePlayer(clip.post) || this.deniedEmbeds.has(clip.youtube));
  }

  canReuseYouTube(current: Clip, next: Clip) {
    // loadVideoById starts playback. A paused destination must remain cued.
    return !!next.youtube && !this.requiresYouTubeSite(next) && !this.paused.has(next.key) && !this.muted
      && !!this.players.get(current.key)?.canReuseYouTube?.();
  }

  sample(clip: Clip, handle: PlaybackHandle, seconds: number, playing: boolean, ended = false) {
    if (!this.owns(clip.key, handle)) return;
    if (playing) {
      this.waiting = undefined;
      this.finished.delete(clip.key);
    }
    if (Number.isFinite(seconds)) this.positions.set(clip.key, ended ? 0 : seconds);
  }
}

let playbackId = 0;

type ClipLayout = 'regular' | 'portrait';
export type VideoLayout = ClipLayout | 'landscape';
type VideoLayouts = {
  landscape: boolean;
  byClip: ReadonlyMap<string, ClipLayout>;
};

export function layoutFor(layouts: VideoLayouts, clip: Clip): VideoLayout {
  if (layouts.landscape) return 'landscape';
  return layouts.byClip.get(clip.key) ?? (clip.short === 'portrait' ? 'portrait' : 'regular');
}

// An author visit unmounts every player. Keep the in-memory queue, including
// an outstanding page, until the user returns or actually closes the video.
export class VideoPlayback {
  readonly id = ++playbackId;
  readonly session: VideoSession;
  private queue: VideoQueue;
  private controller = new AbortController();
  private pending?: Promise<void>;
  items: Clip[];
  layouts: VideoLayouts = { landscape: false, byClip: new Map() };
  index = 0;
  status: 'more' | 'end' | 'error' = 'more';

  constructor(queue: VideoQueue, read: VideoSession['read']) {
    this.queue = queue;
    this.items = [queue.first];
    this.session = new VideoSession(read);
  }

  // Landscape belongs only to this overlay. Never store it on a clip,
  // so revisiting an earlier clip cannot turn it back on.
  setLayout(clip: Clip, layout: VideoLayout) {
    const { byClip } = this.layouts;
    this.layouts = layout === 'landscape'
      ? { landscape: true, byClip }
      : { landscape: false, byClip: new Map(byClip).set(clip.key, layout) };
    return this.layouts;
  }

  matches(first: Clip) {
    const item = this.items[0];
    return item.key === first.key && item.url === first.url && item.hls === first.hls;
  }

  // Keep the warm player's clip identity, but take all list context, post state
  // and read eligibility from the actual click.
  activate(queue: VideoQueue, read: VideoSession['read']) {
    if (!this.matches(queue.first)) throw new Error('视频已变化');
    Object.assign(this.items[0], queue.first);
    this.queue = queue;
    this.session.read = read;
    return this;
  }

  loadMore() {
    if (this.pending) return this.pending;
    if (this.status === 'end' || this.controller.signal.aborted) return Promise.resolve();
    this.status = 'more';
    this.pending = this.queue.take(this.controller.signal).then(item => {
      if (item) this.items = [...this.items, item];
      else this.status = 'end';
    }, () => { this.status = 'error'; }).finally(() => { this.pending = undefined; });
    return this.pending;
  }

  listening = false;
  collapsed = false;

  close() {
    this.session.focus(null);
    this.collapsed = true;
    if (this.listening) return;
    this.controller.abort();
  }
}
