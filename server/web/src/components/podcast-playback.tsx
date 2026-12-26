import { t } from '../i18n.ts';
import { useSyncExternalStore } from 'react';
import type { Post } from '../App';
import { currentTrack, listeningRevision, ListeningTrack, mediaTime, notifyListening, subscribeListening } from '../lib/listening';
import { Headphones, Pause, Play } from 'lucide-react';
import type { PodcastNote } from '../../../shared/xiaoyuzhou';

export type PodcastMedia = {
  pid: string;
  title: string;
  playback: 'free' | 'trial' | 'unavailable';
  audioUrl: string | null;
  duration: number;
  coverUrl: string | null;
  notes?: PodcastNote[];
};
let speedRevision = 0;
const speeds = [0.75, 1, 1.25, 1.5, 1.75, 2];
function speed() {
  try {
    const n = Number(localStorage.getItem('silk-podcast-speed'));
    return speeds.includes(n) ? n : 1;
  } catch {
    return 1;
  }
}
export function playPodcast(post: Post) {
  const media = post.podcast;
  if (!media?.audioUrl || media.playback === 'unavailable') return;
  const track = currentTrack();
  if (track?.source.key === post.xPostId) return track.play();
  return new ListeningTrack({
    key: post.xPostId, post, title: media.title, cover: media.coverUrl, url: media.audioUrl,
  }, speed()).play();
}

export function PodcastPlayback({ post }: { post: Post }) {
  const media = post.podcast!;
  const track = currentTrack();
  // Inactive cards update on ownership or speed changes, not on every timeupdate.
  useSyncExternalStore(subscribeListening, () => currentTrack()?.source.key === post.xPostId
    ? listeningRevision() : 'idle-' + speedRevision);
  const selected = track?.source.key === post.xPostId;
  const playing = selected && track.playing;
  const duration = selected ? track.duration : media.duration;
  const current = selected ? track.time : 0;
  return (
    <section
      data-post-swipe-ignore
      data-current-podcast-player={selected || undefined}
      aria-label={t('小宇宙播放器')}
      className="relative z-10 mt-3 rounded-2xl border border-border bg-muted/30 px-3 py-2"
      onClick={(e) => e.stopPropagation()}
    >
      <div className="flex items-center gap-2 text-sm">
        {media.audioUrl ? (
          <button
            type="button"
            className="grid size-10 shrink-0 place-items-center rounded-full bg-primary text-primary-foreground"
            aria-label={playing ? t('暂停单集') : t('播放单集')}
            onClick={() => playing ? track.pause() : void playPodcast(post)}
          >
            {playing ? <Pause size={17} /> : <Play size={17} />}
          </button>
        ) : (
          <Headphones size={18} />
        )}
        <span className="min-w-0 flex-1">
          {media.playback === 'trial' ? t('小宇宙 · 试听') : media.audioUrl ? t('小宇宙') : t('暂无公开音频')}
        </span>
        {media.audioUrl && (
          <select
            className="rounded-full bg-muted px-2 py-1 text-xs"
            aria-label={t('播放倍速')}
            value={speed()}
            onChange={(e) => {
              const rate = Number(e.target.value);
              try {
                localStorage.setItem('silk-podcast-speed', String(rate));
              } catch {}
              speedRevision++;
              const active = currentTrack();
              if (active?.source.post.podcast) active.audio.playbackRate = rate;
              notifyListening();
            }}
          >
            {speeds.map((rate) => (
              <option key={rate} value={rate}>
                {rate}×
              </option>
            ))}
          </select>
        )}
      </div>
      {media.audioUrl && (
        <div className="mt-1 flex items-center gap-2 text-xs tabular-nums text-muted-foreground">
          <span>{mediaTime(current)}</span>
          <input
            aria-label={t('播放进度')}
            className="min-w-0 flex-1 accent-primary"
            type="range"
            min={0}
            max={Math.max(1, duration)}
            step={1}
            value={current}
            disabled={!selected || !duration}
            onChange={(e) => {
              if (selected) track.seek(Number(e.target.value));
            }}
          />
          <span>{mediaTime(duration)}</span>
        </div>
      )}
      {selected && track.problem && (
        <p role="alert" className="text-xs text-destructive">
          {track.problem}
        </p>
      )}
    </section>
  );
}
