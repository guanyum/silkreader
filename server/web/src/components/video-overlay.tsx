import { t } from '../i18n.ts';
import { Dialog } from '@base-ui/react/dialog';
import { Popover } from '@base-ui/react/popover';
import { ArrowUp, ChevronDown, ChevronRight, ChevronUp, CircleSlash, Repeat, Repeat1, RotateCwSquare, Volume2, VolumeX, X } from 'lucide-react';
import { createContext, useCallback, useContext, useEffect, useLayoutEffect, useRef, useState, useSyncExternalStore, type ReactNode } from 'react';
import { xVideoQualityLabels, type XVideoQuality } from '../../../shared/x-video-quality';
import type { Post } from '../App';
import { formatYouTubeDuration } from '../../../shared/youtube';
import { videoAuthor, videoCaption, type Clip } from '../lib/video-queue';
import type { RegisterCover } from '../lib/video-preload';
import { videoPager } from '../lib/video-pager';
import { observeVideoTitle } from '../lib/video-title';
import { layoutFor, type VideoLayout, type VideoLoop, type VideoPlayback } from '../lib/video-session';
import { currentTrack, notifyListening, subscribeListening } from '../lib/listening';
import { MiniPlayer } from './mini-player';
import { ClipPlayer } from './clip-player';
import './video-overlay.css';

export const OpenVideo = createContext<((post: Post, key: string, target: HTMLElement) => void) | null>(null);

export const VideoPreloadContext = createContext<RegisterCover | null>(null);

export function useVideoCover(post: Post, key: string) {
  const register = useContext(VideoPreloadContext);
  return useCallback((button: HTMLButtonElement | null) =>
    button && register ? register(button, post, key) : undefined, [register, post, key]);
}

function VideoTitle({title, tags, mode}: {title: string; tags: string; mode: VideoLayout}) {
  const lines = useRef<HTMLSpanElement>(null);
  useLayoutEffect(() => observeVideoTitle(lines.current!, mode === 'landscape'), [title, tags, mode]);
  return <span className="silk-film-lines" ref={lines}>{title}{tags && <span className="silk-film-tags">{tags}</span>}</span>;
}

function AutoQualityNotice({quality, frame}: {quality: XVideoQuality; frame: HTMLElement | null}) {
  const target = quality === 'default' ? t('默认的 360p') : t('你设置的「') + t(xVideoQualityLabels[quality]) + '」';
  return <Popover.Root>
    <Popover.Trigger className="silk-film-auto" aria-label={t('自动画质，查看说明')}>
      <span className="silk-film-badge">{t('自动画质')}</span>
    </Popover.Trigger>
    <Popover.Portal container={frame}>
      <Popover.Positioner disableAnchorTracking className="silk-quality-position"
        style={{position:'absolute', top:'50%', left:'50%', transform:'translate(-50%, -50%)'}}>
        <Popover.Popup className="silk-quality-note" aria-label={t('自动画质说明')} data-post-swipe-ignore>
          {t('浏览器正在自动选择画质。')}{target}{t('对这条视频不生效。')}
        </Popover.Popup>
      </Popover.Positioner>
    </Popover.Portal>
  </Popover.Root>;
}

const loopChoices = {
  none: {label: '无', icon: CircleSlash},
  all: {label: '循环', icon: Repeat},
  one: {label: '单条循环', icon: Repeat1},
};

function LoopPicker({value, choose, open, setOpen}: {
  value: VideoLoop; choose: (mode: VideoLoop) => void; open: boolean; setOpen: (open: boolean) => void;
}) {
  const anchor = useRef<HTMLDivElement>(null);
  const {label, icon: Icon} = loopChoices[value];
  return <div className="silk-loop-anchor" ref={anchor}>
    <Popover.Root open={open} onOpenChange={setOpen}>
      <Popover.Trigger className="silk-loop-trigger" aria-label={`${t('循环播放，当前为')}${t(label)}`} title={`${t('循环播放，当前为')}${t(label)}`}>
        <Icon size={21} strokeWidth={1.8} aria-hidden="true"/>
      </Popover.Trigger>
      <Popover.Portal container={anchor}>
        <Popover.Positioner className="silk-loop-position" disableAnchorTracking
          style={{position: 'absolute', top: 48, left: 'var(--loop-left, -33px)', transform: 'none'}}>
          <Popover.Popup className="silk-loop-menu" aria-label={t('循环播放')} data-post-swipe-ignore
            onKeyDown={event => { if (event.key.startsWith('Arrow')) event.stopPropagation(); }}>
            {(['none','all','one'] as const).map(mode =>
              <button key={mode} type="button" aria-pressed={mode === value}
                onClick={() => { choose(mode); setOpen(false); }}>{t(loopChoices[mode].label)}</button>)}
          </Popover.Popup>
        </Popover.Positioner>
      </Popover.Portal>
    </Popover.Root>
  </div>;
}

function useFilmControls({key, youtube}: Clip, enabled: boolean) {
  const [menuOpen, setMenuOpen] = useState(false);
  const [hidden, setHidden] = useState(false);
  const timer = useRef<number | undefined>(undefined);
  useLayoutEffect(() => { setMenuOpen(false); }, [key, enabled]);

  const canHide = enabled && !menuOpen;
  const reveal = useCallback(() => {
    window.clearTimeout(timer.current);
    setHidden(false);
    if (canHide) timer.current = window.setTimeout(() => setHidden(true), 5000);
  }, [canHide]);
  useLayoutEffect(() => {
    reveal();
    return () => window.clearTimeout(timer.current);
  }, [reveal, key]);
  useEffect(() => {
    // YouTube owns taps inside its iframe. Its transient activation reaches
    // the parent, but one activation can span several taps. Only use its edge.
    if (!canHide || !youtube || !navigator.userActivation) return;
    let active = navigator.userActivation.isActive;
    const watch = window.setInterval(() => {
      const next = navigator.userActivation.isActive;
      if (!active && next && !document.hidden) reveal();
      active = next;
    }, 100);
    return () => window.clearInterval(watch);
  }, [canHide, youtube, key, reveal]);
  return { hidden: canHide && hidden, reveal, menuOpen, setMenuOpen };
}

type Props = {
  miniPlayerSide: 'left' | 'right';
  active: boolean;
  playback: VideoPlayback;
  xVideoQuality: XVideoQuality | null;
  openChannel: (handle: string) => void;
  close: () => void;
  detail: boolean;
  showDetail: () => void;
  read: (clip: Clip) => Promise<boolean>;
  resolve: (post: Post) => Post;
  actions: (post: Post) => ReactNode;
  translated: boolean;
  problem: string;
};

export function VideoOverlay({miniPlayerSide, active, playback, xVideoQuality, openChannel, close, detail, showDetail, read, resolve, actions, translated, problem}: Props) {
  const { session } = playback;
  const [items, setItems] = useState(playback.items);
  const [index, setIndex] = useState(playback.index);
  const [playerSlot, setPlayerSlot] = useState<number | string>(playback.index);
  // Keep the current iframe in place when it can play with sound. Give its
  // old slide a distinct slot if that slide is still visible as a neighbour.
  function slotFor(at: number) {
    if (at === index) return playerSlot;
    return at === playerSlot ? 'standby-' + at : at;
  }
  const [loop, setLoop] = useState<VideoLoop>();
  const [layouts, setLayouts] = useState(playback.layouts);
  const [status, setStatus] = useState(playback.status);
  const [area, setArea] = useState<HTMLDivElement|null>(null);
  const clip = items[index];
  const track = useSyncExternalStore(subscribeListening, currentTrack);
  const paired = track?.source.playback === playback && track.source.key === clip.key ? track : null;
  const muted = useSyncExternalStore(subscribeListening, () => paired?.audio.muted);
  useLayoutEffect(() => { playback.index = index; }, [playback, index]);
  const layout = layoutFor(layouts, clip);
  const post = resolve(clip.post);
  const next = items[index + 1];
  const controls = useFilmControls(clip, active && !detail);
  useLayoutEffect(() => { if (active) session.read = read; });
  useEffect(() => {
    if (!active || status !== 'more' || items.length - index > 3) return;
    let pending = true;
    void playback.loadMore().then(() => {
      if (!pending) return;
      setItems(playback.items);
      setStatus(playback.status);
    });
    return () => { pending = false; };
  }, [active, items, index, playback, status]);

  function author(entry: Post, withAvatar = false) {
    const handle = videoAuthor(entry);
    const name = <>
      {withAvatar && <span className="silk-film-avatar" aria-hidden="true">
        {entry.initials}{entry.avatarUrl && <img key={entry.avatarUrl} alt="" src={entry.avatarUrl} onError={event=>{event.currentTarget.hidden=true;}}/>}
      </span>}
      <span className="truncate">{entry.author}</span>
    </>;
    if (!handle) return <span className="silk-film-author">{name}</span>;
    return <button type="button" className="silk-film-author" aria-label={`${t('查看')} ${entry.author} ${t('的主页')}`}
      onClick={() => {
        playback.index = index;
        session.focus(null);
        openChannel(handle);
      }}>{name}<ChevronRight size={14}/></button>;
  }

  function locked() {
    return !!(session.locked || document.fullscreenElement || document.pictureInPictureElement || detail);
  }
  function move(delta: number) {
    if (locked()) return;
    const target = index + Math.sign(delta);
    if (target === index || !items[target]) { session.focus(clip); return; }
    goTo(target);
  }
  function goTo(target: number) {
    session.focus(null);
    if (paired?.playing && !items[target].youtube) paired.pause();
    if (!session.canReuseYouTube(clip, items[target])) setPlayerSlot(slotFor(target));
    setIndex(target);
  }
  // Reuse the pager's outstanding load and retry. An empty next slot alone
  // does not mean that the queue has ended.
  useLayoutEffect(() => {
    if (!active || detail) return;
    session.resumePendingLoop = () => {
      if (locked() || document.hidden || (!next && status !== 'end')) return;
      const target = next ? index + 1 : 0;
      if (session.advanceLoop(clip, items[target])) goTo(target);
    };
    session.resumePendingLoop();
    return () => { session.resumePendingLoop = undefined; };
  }, [active, detail, session, index, items, status, playerSlot]);
  const navigate = useRef(move);
  useLayoutEffect(() => { navigate.current = move; });
  const previous = items[index - 1];
  useLayoutEffect(() => {
    if (!active || detail || !area) return;
    const current = area.querySelector<HTMLElement>('[data-current="true"]')!;
    const disconnect = videoPager(area, current, {
      locked, suspend: () => session.focus(null), settle: delta => navigate.current(delta),
    });
    session.focus(clip);
    return () => { disconnect(); session.focus(null); };
  }, [active, area, clip, session, detail]);

  const label = (item: Clip) => item.youtube ? (item.short ? 'YouTube Shorts' : 'YouTube') : 'X';
  function slide(item: Clip, at: number) {
    const selected = active && item === clip;
    const entry = resolve(item.post);
    const text = translated && entry.translation ? entry.translation : entry.text;
    const [title, tags] = videoCaption(text || entry.author);
    const following = items[at + 1];
    const mode = layoutFor(layouts, item);
    const portrait = mode === 'portrait';
    const landscape = mode === 'landscape';
    const issue = selected && problem;
    const last = !issue && !following && status === 'end';
    const showFooter = mode === 'regular' || (portrait && last) || issue || (!following && status === 'error');
    return <section className="silk-film-page" key={slotFor(at)} data-current={selected} data-portrait={portrait} data-landscape={landscape} inert={!selected}>
      <ClipPlayer session={session} playback={playback} clip={item} portrait={portrait} xVideoQuality={item.youtube || !item.hls ? 'default' : xVideoQuality}>
        {badge => active && <div className="silk-film-info">
          <button type="button" className="silk-film-title" onClick={showDetail}>
            <VideoTitle title={title} tags={tags} mode={mode}/>
          </button>
          <div className="silk-film-meta">
            {author(entry, landscape)}
            <span className="silk-film-platform">
              {item.youtube && <svg width="16" height="15" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true">
                <path fillRule="evenodd" d="M3 5Q12 4 21 5Q24 5 24 12Q24 19 21 19Q12 20 3 19Q0 19 0 12Q0 5 3 5M10 9V15L16 12Z"/>
              </svg>}
              <span className="truncate">{label(item)}{item.duration ? <span className="silk-film-duration"><span> · </span>{formatYouTubeDuration(item.duration)}</span> : null}</span>
              {badge === 'mp4' && <span className="silk-film-badge">MP4</span>}
              {badge === 'native-hls' && selected && !detail && xVideoQuality &&
                <AutoQualityNotice key={item.key} quality={xVideoQuality} frame={area?.parentElement ?? null}/>}
            </span>
            <div className="silk-film-actions">{actions(entry)}</div>
          </div>
          {showFooter && <div className="silk-film-next" data-end={last}>
            {issue ? <div role="alert" className="truncate text-xs">{issue}</div> :
             following ? <button type="button" onClick={()=>move(1)}><ArrowUp size={13}/> <span className="truncate">{t('下一条 ·')} {following.post.author}{following.duration ? ' · ' + formatYouTubeDuration(following.duration) : ''}</span></button>
              : status === 'error' ? <button type="button" onClick={()=>setStatus('more')}>{t('下一条加载失败，点此重试')}</button>
              : last ? <span role="status">{t('没有更多视频了')}</span> : null}
          </div>}
        </div>}
      </ClipPlayer>
    </section>;
  }
  // Moving a YouTube iframe to another DOM parent reloads it. Open the same
  // hidden portal on a warm hit, without activating focus or playback early.
  return <Dialog.Root open={active} onOpenChange={open=>{if (active && !open) close();}}>
    <Dialog.Portal keepMounted>
      {active && <Dialog.Backdrop forceRender className="silk-film-shade"/>}
      <Dialog.Popup className="silk-cinema" inert={!active} data-post-swipe-ignore data-video-overlay={active ? "" : undefined} data-layout={layout}
        onPointerDownCapture={controls.reveal}
        onPointerMove={event => { if (event.pointerType === 'mouse') controls.reveal(); }}
        onKeyDownCapture={controls.reveal}
        onKeyDown={event => {
          if (detail || event.target instanceof HTMLVideoElement) return;
          if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
            event.preventDefault(); move(event.key === 'ArrowDown' ? 1 : -1);
          }
        }}>
        <Dialog.Title className="sr-only">{t('视频播放')}</Dialog.Title>
        <div className="silk-film-frame">
          <button type="button" className="silk-dismiss" inert={controls.hidden} aria-label={detail?t('返回视频'):clip.youtube?t('关闭播放器'):t('收起播放器')} onClick={close}>
            {!detail && !clip.youtube ? <ChevronDown size={22}/> : <X size={20}/>}</button>
          {active && !detail && <div className="silk-film-tools" inert={controls.hidden}>
            <div className="silk-film-layout" role="group" aria-label={t('播放器版式')}>
              {(['regular', 'portrait', 'landscape'] as const).map(mode => <button key={mode} type="button"
                aria-label={mode === 'portrait' ? t('竖版播放器') : mode === 'landscape' ? t('横版播放器') : t('普通播放器')} aria-pressed={layout === mode}
                onClick={() => {
                  if (!locked() && mode !== layout) setLayouts(playback.setLayout(clip, mode));
                }}>
                {mode === 'landscape' ? <RotateCwSquare size={21} strokeWidth={1.8}/> :
                  <svg width="21" height="21" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" aria-hidden="true">
                    <rect x="1.9" y="5.6" width="20.2" height="12.8" rx="2.45" transform={mode === 'portrait' ? 'rotate(90 12 12)' : undefined}/>
                  </svg>}
              </button>)}
            </div>
            <LoopPicker key={clip.key} open={controls.menuOpen} setOpen={controls.setMenuOpen} value={loop ?? session.loopFor(clip)} choose={mode => {
              session.setLoop(mode);
              setLoop(mode);
            }}/>
            {paired && <button type="button" className="silk-loop-trigger" aria-label={muted?t('开启声音'):t('静音')}
              onClick={() => {
                paired.audio.muted = session.muted = !paired.audio.muted;
                notifyListening();
              }}>{muted ? <VolumeX size={19}/> : <Volume2 size={19}/>}</button>}
          </div>}
          {detail && paired && <MiniPlayer side={miniPlayerSide} only={clip.key} restore={close}/>}
          <div className="silk-film-scroll" ref={setArea} inert={detail} aria-hidden={detail}>
            {items.slice(Math.max(0,index-1), index+2).map((item,i)=>slide(item,Math.max(0,index-1)+i))}
          </div>
          {detail && <div className="silk-film-text">
            <h2>{author(post)}</h2><small>{post.fullTime} · {label(clip)}</small>
            <p>{post.text}</p>{post.translation && <p>{post.translation}</p>}
            {post.quote && <blockquote>{post.quote.author}<p>{post.quote.text}</p></blockquote>}
            {post.sourceUrl && <a href={post.sourceUrl} target="_blank" rel="noreferrer">{t('打开原帖 ↗')}</a>}
          </div>}
          {!detail && <div className="silk-film-nav">
            <button disabled={!previous} aria-label={t('上一条视频')} onClick={()=>move(-1)}><ChevronUp/></button>
            <button disabled={!next} aria-label={t('下一条视频')} onClick={()=>move(1)}><ChevronDown/></button>
          </div>}
        </div>
      </Dialog.Popup>
    </Dialog.Portal>
  </Dialog.Root>;
}
