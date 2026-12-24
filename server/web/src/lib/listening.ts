import type { Post } from '../App';
import type { VideoPlayback } from './video-session';
import { attachAudioStream } from './video-quality.ts';

type Source = {
  post: Post; key: string; url: string; hls?: boolean;
  title: string; cover?: string | null; playback?: VideoPlayback;
};
const changes = new EventTarget();
export type MiniTrack = ListeningTrack | SavedVideo;
let active: MiniTrack | undefined;
let revision = 0;

const xListeningKey = 'silk-x-listening';
export function xListeningEnabled() {
  try { return localStorage.getItem(xListeningKey) !== 'off'; } catch { return true; }
}
export function setXListening(enabled: boolean) {
  try { localStorage.setItem(xListeningKey, enabled ? 'on' : 'off'); } catch { return false; }
  const track = currentTrack();
  if (!enabled && track?.source.playback) track.stop();
  return true;
}

export const currentMini = () => active;
export const currentTrack = () => active instanceof ListeningTrack ? active : undefined;
export const listeningRevision = () => revision;
export function subscribeListening(listener: () => void) {
  changes.addEventListener('change', listener);
  return () => changes.removeEventListener('change', listener);
}
export function notifyListening() {
  revision++;
  changes.dispatchEvent(new Event('change'));
}

export function mediaTime(seconds: number) {
  const n = Math.max(0, Math.floor(seconds) || 0);
  return Math.floor(n / 60) + ':' + String(n % 60).padStart(2, '0');
}

// A video without background sound keeps its queue and position, never a
// running clock, a second media element or the system audio controls.
class SavedVideo {
  readonly source: Source & { playback: VideoPlayback };
  readonly time: number;
  readonly duration: number;
  constructor(playback: VideoPlayback) {
    const { key, post, url } = playback.items[playback.index];
    this.source = { key, post, url, playback, title: post.text || post.author };
    this.time = playback.session.positions.get(key) ?? 0;
    this.duration = playback.session.durations.get(key) ?? 0;
  }
  stop(replacing?: VideoPlayback) {
    if (active !== this) return;
    active = undefined;
    if (this.source.playback !== replacing) this.source.playback.close();
    notifyListening();
  }
}

// Only leaving the full overlay collapses a video. Swipe and warm-player
// cleanup also release the picture but must never create a Mini.
export function collapseVideo(playback: VideoPlayback) {
  const clip = playback.items[playback.index];
  playback.session.focus(null);
  const sound = currentTrack();
  if (clip.youtube || (sound?.source.playback === playback && sound.source.key === clip.key)
      || (sound?.playing && sound.source.playback !== playback)) {
    playback.close();
    return;
  }
  active?.stop(playback);
  playback.collapsed = true;
  active = new SavedVideo(playback);
  notifyListening();
}

// Each source has its own element. A late pause, play() rejection or HLS error
// from a replaced source must never update the new session.
export class ListeningTrack {
  readonly source: Source;
  readonly audio = new Audio();
  problem = '';
  blocked = false;
  private request = 0;
  private releaseStream?: () => void;
  private system = false;
  private start: number;
  private abort = new AbortController();
  constructor(source: Source, rate: number, position = 0) {
    active?.stop(source.playback);
    active = this;
    this.source = source;
    this.start = position;
    const { audio } = this;
    audio.preload = 'metadata';
    audio.defaultPlaybackRate = audio.playbackRate = rate;
    audio.preservesPitch = true;
    const options = { signal: this.abort.signal };
    audio.addEventListener('loadedmetadata', () => {
      if (this.start && this.start < audio.duration) audio.currentTime = this.start;
      this.start = 0;
    }, options);
    for (const event of ['play', 'playing', 'timeupdate', 'durationchange', 'pause', 'ended', 'ratechange', 'seeked']) {
      audio.addEventListener(event, () => {
        if (active !== this) return;
        if (event === 'playing' && !audio.paused) {
          this.problem = '';
          document.dispatchEvent(new Event('silk-listening-playing'));
          this.claimSystem();
        }
        this.updateSystem();
        notifyListening();
      }, options);
    }
    audio.addEventListener('error', () => this.fail(), options);
    document.addEventListener('silk-video-audible', () => {
      this.pause();
      this.releaseSystem();
    }, options);
    if (source.playback) source.playback.listening = true;
    this.load();
    notifyListening();
  }
  private load() {
    const { audio, source } = this;
    this.releaseStream?.();
    if (source.hls) this.releaseStream = attachAudioStream(audio, source.url, () => this.fail());
    else audio.src = source.url;
  }

  get time() { return this.start || this.audio.currentTime; }
  get duration() {
    if (Number.isFinite(this.audio.duration)) return this.audio.duration;
    const episode = this.source.post.podcast;
    return episode?.playback === 'free' ? episode.duration : 0;
  }
  get playing() { return !this.audio.paused && !this.audio.ended && !this.problem; }
  seek(seconds: number) {
    if (active !== this || !Number.isFinite(seconds)) return;
    const to = Math.max(0, Math.min(seconds, this.duration || Infinity));
    if (!this.audio.readyState) this.start = to;
    else this.audio.currentTime = to;
    notifyListening();
  }
  async play() {
    if (active !== this || this.playing) return;
    if (this.problem && !this.blocked) {
      this.start = this.time;
      this.load();
    }
    this.blocked = false;
    const token = ++this.request;
    this.problem = '';
    if (this.audio.ended) this.seek(0);
    try {
      await this.audio.play();
    } catch (error) {
      if (active !== this || token !== this.request || (error as Error).name === 'AbortError') return;
      this.blocked = (error as Error).name === 'NotAllowedError';
      this.fail(this.blocked ? '点播放按钮收听' : undefined);
    }
  }
  pause() {
    if (active !== this) return;
    this.request++;
    this.audio.pause();
    notifyListening();
  }
  stop(replacing?: VideoPlayback) {
    if (active !== this) return;
    active = undefined;
    const { playback, key } = this.source;
    if (playback) {
      if (!this.problem && playback !== replacing) playback.session.paused.add(key);
      playback.session.positions.set(key, this.time);
      playback.listening = false;
      if (playback.collapsed) playback.close();
    }
    this.abort.abort();
    this.releaseSystem();
    this.request++;
    this.audio.pause();
    this.releaseStream?.();
    this.audio.removeAttribute('src');
    this.audio.load();
    notifyListening();
  }
  private fail(message = '音频未能播放，点播放重试') {
    if (active !== this) return;
    this.problem = message;
    this.pause();
  }
  private claimSystem() {
    if (this.system || !navigator.mediaSession) return;
    this.system = true;
    const { title, post } = this.source;
    try {
      navigator.mediaSession.metadata = new MediaMetadata({title, artist: post.author});
      navigator.mediaSession.setActionHandler('play', () => void this.play());
      navigator.mediaSession.setActionHandler('pause', () => this.pause());
      navigator.mediaSession.setActionHandler('seekto', e => this.seek(e.seekTime ?? this.time));
    } catch { /* Some WebKit versions implement only a subset of actions. */ }
  }
  private updateSystem() {
    if (!this.system) return;
    try {
      navigator.mediaSession.playbackState = this.playing ? 'playing' : 'paused';
      if (this.duration > 0) navigator.mediaSession.setPositionState?.({
        duration: this.duration, position: Math.min(this.duration, this.time), playbackRate: this.audio.playbackRate,
      });
    } catch { /* A system seek can race a duration change. */ }
  }
  private releaseSystem() {
    if (!this.system) return;
    this.system = false;
    const system = navigator.mediaSession;
    system.metadata = null;
    system.playbackState = 'none';
    for (const action of ['play', 'pause', 'seekto'] as const) {
      try { system.setActionHandler(action, null); } catch {}
    }
    try { system.setPositionState?.(); } catch {}
  }
}
