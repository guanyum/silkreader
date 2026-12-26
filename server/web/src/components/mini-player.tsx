import { t } from '../i18n.ts';
import { memo, useLayoutEffect, useRef, useState, useSyncExternalStore, type PointerEvent } from 'react';
import { Pause, Play, RotateCcw, X } from 'lucide-react';
import { currentMini, listeningRevision, mediaTime, subscribeListening, type MiniTrack } from '../lib/listening';
import { positionMini } from '../lib/mini-layout';
import { SourceAvatar } from './source-avatar';
import './mini-player.css';

type Placement = { side: 'left' | 'right'; aboveList?: boolean };
export function MiniPlayer({ restore, only, ...placement }: Placement & { restore: (track: MiniTrack, play?: boolean) => void; only?: string }) {
  useSyncExternalStore(subscribeListening, listeningRevision);
  const track = currentMini();
  if (!track || (only && track.source.key !== only)) return null;
  return <Dock {...placement} key={track.source.key} track={track} restore={play => restore(track, play)}/>;
}

const PostCaption = memo(function PostCaption({ source, author }: { source: MiniTrack['source']; author: string }) {
  const line = useRef<HTMLElement>(null);
  const text = (source.post.text.trim() || source.title.trim() || author).replace(/\s+/g, ' ');
  useLayoutEffect(() => {
    const box = line.current!;
    const content = box.firstElementChild!;
    const measure = () => box.toggleAttribute('data-overflow', content.getBoundingClientRect().width > box.getBoundingClientRect().width);
    // The drawer changes the available width. Font loading can change the text width independently.
    const observer = new ResizeObserver(measure);
    observer.observe(box);
    observer.observe(content);
    measure();
    return () => observer.disconnect();
  }, []);
  return <b ref={line}><span>{text}</span></b>;
});

type Drag = { id: number; x: number; y: number; top: number; axis?: 'x' | 'y' };
function Dock({track, restore, side, aboveList = false}: Placement & {track: MiniTrack; restore: (play?: boolean) => void}) {
  const [top, setTop] = useState<number>();
  const dock = useRef<HTMLElement>(null);
  useLayoutEffect(() => positionMini(dock.current!, side, top, aboveList), [side, top, aboveList]);
  const drag = useRef<Drag | null>(null);
  const moved = useRef(false);
  const { source, time, duration } = track;
  const sound = 'audio' in track ? track : undefined;
  const playing = sound?.playing, problem = sound?.problem, ended = sound?.audio.ended;
  const { post } = source;
  const author = post.author || post.handle || post.source;
  const label = (source.playback ? t('打开完整视频播放器') : t('打开单集播放器')) + ' · ' + author;
  function down(e: PointerEvent<HTMLElement>) {
    if (e.button || !e.isPrimary) return;
    moved.current = false;
    drag.current = {id: e.pointerId, x: e.clientX, y: e.clientY, top: e.currentTarget.getBoundingClientRect().top};
    (e.target as Element).setPointerCapture(e.pointerId);
  }
  function move(e: PointerEvent<HTMLElement>) {
    const start = drag.current;
    if (!start || start.id !== e.pointerId) return;
    const x = e.clientX - start.x, y = e.clientY - start.y;
    if (!start.axis && Math.hypot(x, y) < 7) return;
    moved.current = true;
    start.axis ??= Math.abs(x) > Math.abs(y) ? 'x' : 'y';
    if (start.axis === 'y') setTop(start.top + y);
  }
  const action = !sound ? t('打开并播放视频') : problem ? t('重试播放') : playing ? t('暂停') : ended ? t('重播') : t('播放');
  return <aside ref={dock} data-side={side} aria-label={t('迷你播放器')} data-post-swipe-ignore className="silk-mini"
    onPointerDown={down} onPointerMove={move} onPointerUp={() => drag.current = null}
    onPointerCancel={() => { drag.current = null; moved.current = true; }}
    onClickCapture={e => { if (moved.current && e.detail) { e.stopPropagation(); e.preventDefault(); } }}
    onClick={e=>e.stopPropagation()}>
    <button type="button" className="silk-mini-avatar" onClick={() => restore()}
      aria-label={label} title={label + ' · ' + source.title}>
      <SourceAvatar name={author} url={post.avatarUrl} colors="bg-avatar text-avatar-foreground text-sm"/>
      <span className="silk-mini-text">
        <PostCaption source={source} author={author}/>
        <small dir="ltr">
          <span>{mediaTime(time)}</span>
          <span>/</span>
          <span>{duration ? mediaTime(duration) : '--:--'}</span>
        </small>
      </span>
    </button>
    <button type="button" className="silk-mini-play" aria-label={action + t('，上下拖动移位')} title={problem || action}
      onClick={() => !sound ? restore(true) : playing ? sound.pause() : void sound.play()}>
      {playing ? <Pause size={21} fill="currentColor"/> : ended || problem ? <RotateCcw size={19}/> : <Play size={21} fill="currentColor"/>}
    </button>
    <button type="button" className="silk-mini-stop" aria-label={t('结束播放')} onClick={()=>track.stop()}><X size={18}/></button>
    {problem && <span role="status" className="sr-only">{problem}</span>}
  </aside>;
}
