import { t } from '../i18n.ts';
import { useLayoutEffect, useRef, useState, type ReactNode } from 'react';
import { LoaderCircle, RotateCcw } from 'lucide-react';
import { createPreferredStream } from '../lib/video-quality';
import type { XVideoQuality } from '../../../shared/x-video-quality';
import type { Clip } from '../lib/video-queue';
import { currentTrack, xListeningEnabled } from '../lib/listening';
import { linkPicture } from '../lib/video-sound';
import type { PlaybackHandle, VideoPlayback, VideoSession } from '../lib/video-session';
import { loadYouTubePlayerApi, watchYouTubeStart, youtubeLoadTimeout, type YouTubePlayer, type PlayerOptions } from '../lib/youtube-playback';

type PlaybackBadge = 'native-hls' | 'mp4' | null;

export function ClipPlayer({ clip, session, playback, xVideoQuality = 'default', portrait = clip.short === 'portrait', children }: {
  clip: Clip; session: VideoSession; playback?: VideoPlayback; portrait?: boolean; xVideoQuality?: XVideoQuality | null;
  children?: (badge: PlaybackBadge) => ReactNode;
}) {
  const host = useRef<HTMLDivElement>(null);
  const embedded = useRef<{frame: HTMLIFrameElement; player: YouTubePlayer; sink: {events: PlayerOptions['events']}} | null>(null);
  const [phase, setPhase] = useState<'opening'|'show'|'failed'|'hls-failed'|'external'>('opening');
  const [slow, setSlow] = useState(false);
  const [blocked, setBlocked] = useState(false);
  const resume = useRef<(() => void) | null>(null);
  const [attempt, setAttempt] = useState<{clip: Clip; mode: 'retry'|'auto'|'mp4'} | null>(null);
  // Keep the selected transport local to this player, including during preloading and retries.
  const [badge, setBadge] = useState<PlaybackBadge>(null);
  function retry(mode: 'retry'|'mp4') {
    session.paused.delete(clip.key);
    setAttempt({clip, mode});
  }
  useLayoutEffect(() => {
    setBadge(null);
    if (xVideoQuality === null) return;
    if (session.requiresYouTubeSite(clip)) {
      setPhase('external');
      return;
    }
    const slot = host.current!;
    const key = clip.key;
    const split = !!playback && !clip.youtube && xListeningEnabled();
    const existing = split ? currentTrack() : undefined;
    const saved = existing?.source.key === key && existing.source.playback === playback ? existing : undefined;
    let start = saved?.time ?? session.positions.get(key) ?? 0;
    let audioUrl = saved && !saved.source.hls ? saved.source.url : undefined;
    let sound: ReturnType<typeof linkPicture> | undefined;
    let preferred: ReturnType<typeof createPreferredStream>;
    let disposed = false, failed = false, playing = false, audible = false;
    let native: HTMLVideoElement | undefined, yt: YouTubePlayer | undefined;
    let stall: (() => void) | undefined, timeout: number | undefined;
    let prompt: number | undefined, recovery: number | undefined;
    let requested = false, starting = false;
    let ticker: number | undefined;
    let resumeTime: number | undefined;
    let ready = false, generation = 0, hasPlayed = false, finished = false;
    let checkOnPlay = false;
    let loadInPlace = false;
    let waitingForVideo = false;
    let lastMuted: boolean | undefined, lastRate: number | undefined;
    let enteredPip = false, nativeFullscreen = false;
    const handle: PlaybackHandle = {enter, leave, canReuseYouTube: () =>
      alive() && ready && (hasPlayed || finished) && !!yt?.loadVideoById && !!yt.getVideoUrl && !mutedNow()};
    const alive = () => !disposed && !failed;
    const owns = () => alive() && session.owns(key, handle);
    const visible = () => owns() && (!document.hidden || enteredPip);
    setPhase('opening');
    setSlow(false);
    setBlocked(false);
    resume.current = () => {
      if (!visible()) return;
      session.paused.delete(key);
      session.blockedSoundKey = null;
      enter();
    };

    function dismiss() {
      starting = false;
      window.clearTimeout(recovery);
      window.clearTimeout(prompt);
      prompt = undefined;
      if (!disposed) { setSlow(false); setBlocked(false); }
    }
    function manual() {
      clear();
      dismiss();
      setBlocked(true);
    }

    function clear() {
      window.clearTimeout(timeout);
      stall?.();
      stall = undefined;
    }
    function fail() {
      if (!alive()) return;
      const hlsFailed = !!preferred;
      if (owns()) {
        session.locked = false;
        // Keep the last good position through a stream rebuild, including
        // when the replacement fails before loading its own metadata.
        if (native && hasPlayed && native.currentTime > 0 && !native.ended) {
          session.positions.set(key, native.currentTime);
        }
      }
      failed = true;
      setBadge(null);
      leave();
      preferred?.dispose();
      embedded.current = null;
      yt?.destroy();
      yt = undefined;
      slot.replaceChildren();
      if (hlsFailed) {
        if (attempt?.clip === clip && attempt.mode === 'auto') setPhase('hls-failed');
        else setAttempt({clip, mode: 'auto'});
      } else setPhase(session.requiresYouTubeSite(clip) ? 'external' : 'failed');
    }
    function watchdog() {
      clear();
      if (visible()) timeout = window.setTimeout(fail, youtubeLoadTimeout);
    }
    function startWatch() {
      clear();
      if (yt && visible()) stall = watchYouTubeStart(yt, () => {
        if (!yt || !visible()) return;
        if (yt.getPlayerState() === 1 && currentVideo()) started();
        else fail();
      });
    }
    function currentVideo() {
      if (!waitingForVideo) return true;
      const url = yt?.getVideoUrl();
      if (!url || !URL.canParse(url) || new URL(url).searchParams.get('v') !== clip.youtube) return false;
      waitingForVideo = false;
      return true;
    }
    const mutedNow = () => sound ? sound.track.audio.muted || !sound.track.audio.volume : native ? native.muted || !native.volume : !yt || yt.isMuted() || !yt.getVolume();
    const rateNow = () => native?.playbackRate ?? yt?.getPlaybackRate?.() ?? 1;
    const shouldMute = () => session.muted || session.blockedSoundKey === key;

    // The iframe can start at 1x, or be forced silent by the browser. Treat
    // its initial values as observations, never as the user's new settings.
    function observePreferences() {
      lastMuted = mutedNow();
      lastRate = rateNow();
    }
    function rememberPreferences() {
      if (lastMuted === undefined || lastRate === undefined) return;
      const muted = mutedNow();
      if (muted !== lastMuted) {
        if (!muted) session.blockedSoundKey = null;
        if (session.blockedSoundKey !== key) session.muted = muted;
        lastMuted = muted;
      }
      const rate = rateNow();
      if (rate > 0 && rate !== lastRate) {
        lastRate = rate;
        session.rate = rate;
      }
    }
    function restoreRate() {
      if (rateNow() === session.rate) return;
      if (native) native.playbackRate = session.rate;
      else if (yt?.getAvailablePlaybackRates?.()?.includes(session.rate)) yt.setPlaybackRate(session.rate);
    }
    function sample(active: boolean, ended = false) {
      if (!visible() || !hasPlayed) return;
      const position = sound?.track.time ?? native?.currentTime ?? yt?.getCurrentTime?.() ?? 0;
      rememberPreferences();
      session.sample(clip, handle, position, active, ended);
      playing = active;
      if (!active) { audible = false; return; }
      const muted = mutedNow();
      if (sound) return;
      if (!muted && !audible) document.dispatchEvent(new Event('silk-video-audible'));
      audible = !muted;
    }
    // A reused iframe can resume after a seek or buffering without another
    // PLAYING callback. Observe it on the same clock as the position samples.
    function trackPlayback() {
      ticker ??= window.setInterval(() => {
        if (playing) return sample(true);
        if (!yt || !visible() || yt.getPlayerState() !== 1 || !currentVideo()) {
          resumeTime = undefined;
          return;
        }
        const time = yt.getCurrentTime();
        if (resumeTime !== undefined && time > resumeTime) started();
        else resumeTime = time;
      }, 250);
    }
    function started() {
      if (!alive()) return;
      if (!visible()) { pause(); return; }
      if (checkOnPlay) {
        checkOnPlay = false;
        // A returning, paused player may have been adjusted before resuming.
        rememberPreferences();
        // Some YouTube players expose the complete rate list only at PLAYING.
        // Check once per entry, not on every rebuffer or manual resume.
        restoreRate();
        if (yt && shouldMute() && !mutedNow()) yt.mute();
        observePreferences();
      }
      dismiss();
      hasPlayed = true;
      finished = false;
      resumeTime = undefined;
      trackPlayback();
      session.paused.delete(key);
      clear();
      setPhase('show');
      sample(true);
    }
    function ended() {
      if (!visible() || !hasPlayed) return;
      dismiss();
      clear();
      sample(false, true);
      hasPlayed = false;
      native?.pause();
      finished = true;
      session.finish(clip, handle);
    }
    function pause() {
      dismiss();
      native?.pause();
      if (ready) yt?.pauseVideo();
      clearInterval(ticker);
      ticker = undefined;
      resumeTime = undefined;
      playing = audible = false;
      clear();
    }
    function leave() {
      ++generation;
      // focus() has already revoked ownership. Take a final synchronous
      // reading before pause, including changes made between 250ms samples.
      if (!failed && !disposed) rememberPreferences();
      lastMuted = undefined;
      lastRate = undefined;
      checkOnPlay = false;
      // Freeze the position before an asynchronous pause acknowledgement.
      if (native && Number.isFinite(native.duration) && native.duration > 0) {
        session.durations.set(key, native.duration);
        // A user can pause during the initial seek, before the first playing
        // event, or seek again after opening an already paused Mini.
        if (!sound && !failed && !hasPlayed && !native.ended && native.paused && native.readyState >= 1) {
          if (starting && !document.hidden) session.paused.add(key);
          if (session.paused.has(key)) session.positions.set(key, native.currentTime);
        }
      }
      if (hasPlayed && !failed) {
        if (playing && (native?.paused || yt?.getPlayerState?.() === 2)) session.paused.add(key);
        const time = sound?.track.time ?? native?.currentTime ?? yt?.getCurrentTime?.();
        if (time != null && Number.isFinite(time)) {
          session.positions.set(key, time);
          if (preferred) start = time;
        }
      }
      sound?.detach();
      sound = undefined;
      pause();
      preferred?.suspend();
    }
    function connectSound(url: string, hls: boolean) {
      if (!native || !playback || sound || !visible()) return;
      sound = linkPicture(native, playback, clip, url, hls, visible, playNative, ended, () => {
        native?.pause();
        manual();
      }, fail);
      return sound;
    }
    function enter() {
      if (!visible()) return;
      ++generation;
      if (preferred && !preferred.resume(start)) { watchdog(); return; }
      if (audioUrl && (!session.paused.has(key) || currentTrack()?.source.key === key)) {
        connectSound(audioUrl, !!preferred);
      }
      // Apply settings even on a paused visit. Changing the settings must
      // never implicitly resume playback.
      if (native || (ready && yt)) {
        lastMuted = undefined;
        lastRate = undefined;
        checkOnPlay = true;
        if (native) native.muted = !!sound || shouldMute();
        else if (shouldMute()) yt?.mute();
        else yt?.unMute();
        if (!loadInPlace) restoreRate();
      }
      if (yt && ready) trackPlayback();
      if (session.paused.has(key)) {
        if (ready || native) { observePreferences(); sound?.align(true); setPhase('show'); }
        else watchdog();
        return;
      }
      starting = true;
      setBlocked(false);
      if (finished) {
        if (native) native.currentTime = 0;
        else yt?.seekTo(0, true);
      }
      // Player API readiness does not guarantee a frame. Keep the poster and
      // offer a way out even if the provider is reporting buffer progress.
      if (prompt === undefined) {
        prompt = window.setTimeout(() => {
          if (visible() && !playing) setSlow(true);
        }, 8000);
      }
      if (sound) {
        sound.play();
      } else if (native) {
        playNative();
      } else if (yt && ready) {
        startWatch();
        if (loadInPlace && clip.youtube) {
          loadInPlace = false;
          waitingForVideo = true;
          yt.loadVideoById({videoId: clip.youtube, startSeconds: start});
        } else yt.playVideo();
        // An interrupted first buffer may stay unstarted without reporting a
        // block. Only retry a resumed request, never override a user pause.
        if (requested) {
          const token = generation;
          recovery = window.setTimeout(() => {
            if (!yt || !visible() || !starting || token !== generation || session.paused.has(key)) return;
            const state = yt.getPlayerState();
            if (state === 1 && currentVideo()) { started(); return; }
            if (state === 3 || state === 0) return;
            if (!session.muted) session.blockedSoundKey = key;
            yt.mute();
            yt.playVideo();
          }, 1200);
        }
        requested = true;
      } else watchdog();
    }
    function paused() {
      // A pause acknowledgement from the slide we just suspended can
      // arrive after a new play request. Keep its startup watchdog running.
      if (!owns() || !hasPlayed || starting) return;
      if (!document.hidden) session.paused.add(key);
      dismiss();
      sample(false);
      clear();
    }
    function listening() { if (owns() && !sound && audible) { sample(false); session.paused.add(key); pause(); } }
    function lock() {
      if (!owns()) return;
      session.locked = enteredPip || nativeFullscreen || !!document.fullscreenElement;
      if (!session.locked) session.resumePendingLoop?.();
    }
    function visibility() {
      if (!owns() || enteredPip) return;
      if (document.hidden) {
        if (sound?.track.audio.muted) sound.track.pause();
        pause();
      } else if (sound) {
        if (sound.track.playing) session.paused.delete(key);
        else session.paused.add(key);
        sound.follow();
      } else if (!hasPlayed) { enter(); session.resumePendingLoop?.(); }
    }
    function pip(on: boolean) { enteredPip = on; lock(); }
    document.addEventListener('silk-listening-playing', listening);
    document.addEventListener('fullscreenchange', lock);
    document.addEventListener('visibilitychange', visibility);

    // Only lack of browser support permits an automatic MP4 substitution.
    // Transport errors and timeouts must stay on HLS until the reader opts in.
    function useMp4(video: HTMLVideoElement) {
      video.src = clip.url;
      setBadge('mp4');
    }
    function unsupportedHls() {
      if (!preferred || !native || !alive()) return;
      preferred.dispose();
      preferred = undefined;
      useMp4(native);
      if (visible()) enter();
    }
    function playNative() {
      if (!native || !visible()) return;
      const token = generation;
      watchdog();
      void native.play().catch(error => {
        if (!visible() || token !== generation || !native || error.name === 'AbortError') return;
        if (error.name !== 'NotAllowedError') { fail(); return; }
        if (!native.muted) { session.blockedSoundKey = key; native.muted = true; playNative(); }
        else manual();
      });
    }
    if (clip.youtube) {
      const events: PlayerOptions['events'] = {
        onReady() {
          if (!alive() || !yt) return;
          ready = true;
          clear();
          if (visible()) enter();
        },
        onStateChange({data}) {
          if (!alive() || !yt || !currentVideo()) return;
          if (data === 1) started();
          else if (data === 0) ended();
          else if (data === 2) paused();
          else if (data === 3 && visible()) {
            sample(false);
            if (!stall) startWatch();
          }
        },
        onPlaybackRateChange() { if (visible()) rememberPreferences(); },
        onAutoplayBlocked() {
          if (!visible() || !yt || session.paused.has(key)) return;
          if (!shouldMute()) {
            session.blockedSoundKey = key;
            startWatch();
            yt.mute();
            yt.playVideo();
          } else manual();
        },
        onError({data}) {
          if (!alive() || loadInPlace || !currentVideo()) return;
          if (clip.youtube && (data === 101 || data === 150)) session.deniedEmbeds.add(clip.youtube);
          fail();
        },
      };
      const existing = embedded.current;
      const frame = existing?.frame ?? document.createElement('iframe');
      frame.title = clip.post.text || t('YouTube 视频');
      frame.onerror = fail;
      if (existing) {
        existing.sink.events = events;
        yt = existing.player;
        ready = true;
        loadInPlace = true;
      } else {
        const query = new URLSearchParams({ playsinline: '1', rel: '0', enablejsapi: '1', origin: location.origin });
        if (start) query.set('start', String(Math.floor(start)));
        frame.src = 'https://www.youtube-nocookie.com/embed/' + clip.youtube + '?' + query;
        frame.allow = 'autoplay; encrypted-media; gyroscope; picture-in-picture; fullscreen; web-share';
        frame.allowFullscreen = true;
        frame.referrerPolicy = 'strict-origin-when-cross-origin';
        slot.replaceChildren(frame);
        void loadYouTubePlayerApi().then(api => {
          if (!alive()) return;
          // Bind callbacks to this iframe, not to a later retry's player.
          const sink = {events};
          yt = new api.Player(frame, {events: {
            onReady: () => sink.events.onReady(),
            onStateChange: e => sink.events.onStateChange(e),
            onPlaybackRateChange: e => sink.events.onPlaybackRateChange(e),
            onAutoplayBlocked: () => sink.events.onAutoplayBlocked(),
            onError: e => sink.events.onError(e),
          }});
          embedded.current = {frame, player: yt, sink};
        }).catch(fail);
      }
    } else {
      const video = document.createElement('video');
      native = video;
      video.controls = true;
      video.playsInline = true;
      video.preload = 'metadata';
      if (clip.poster) video.poster = clip.poster;
      video.onplay = () => {
        if (audioUrl && !sound && visible() && !video.paused) connectSound(audioUrl, !!preferred)?.play();
      };
      video.onplaying = () => {
        // Use MP4 as audio only after the browser confirms an actual sound track.
        const probe = video as HTMLVideoElement & { audioTracks?: {length: number}; mozHasAudio?: boolean; webkitAudioDecodedByteCount?: number };
        if (split && !preferred && !sound && visible() && !video.muted &&
          (probe.audioTracks?.length || probe.mozHasAudio || probe.webkitAudioDecodedByteCount)) {
          audioUrl = clip.url;
          connectSound(audioUrl, false)?.play();
        }
        started();
      };
      video.onended = () => { if (!sound) ended(); };
      video.onpause = () => {
        if (!video.paused || video.ended || video.error) return;
        if (!sound && visible() && starting && !hasPlayed && video.seeking && video.currentTime > 0) {
          // Pausing during the initial seek can make Chromium acknowledge it
          // at zero. Retry that seek once, without starting the video again.
          const target = video.currentTime;
          const token = generation;
          session.paused.add(key);
          video.addEventListener('seeked', () => {
            if (token === generation && visible() && video.paused && video.currentTime === 0) video.currentTime = target;
          }, {once:true});
          clear();
          dismiss();
          setPhase('show');
          return;
        }
        paused();
      };
      video.onwaiting = () => { if (visible()) { sample(false); watchdog(); } };
      video.onprogress = () => { if (visible() && !playing && !video.paused) watchdog(); };
      video.onseeking = () => sample(false);
      video.onseeked = () => { if (!video.paused && !video.ended) sample(true); };
      video.onratechange = () => { if (visible()) rememberPreferences(); };
      video.onvolumechange = () => {
        if (!visible()) return;
        if (playing) sample(true); else rememberPreferences();
      };
      video.onloadedmetadata = () => {
        if (!alive()) return;
        if (sound) sound.align(true);
        else if (start && start < video.duration) video.currentTime = start;
        video.playbackRate = session.rate;
      };
      video.addEventListener('enterpictureinpicture', () => pip(true));
      video.addEventListener('leavepictureinpicture', () => pip(false));
      video.addEventListener('webkitbeginfullscreen', () => { nativeFullscreen = true; lock(); });
      video.addEventListener('webkitendfullscreen', () => { nativeFullscreen = false; lock(); });
      video.addEventListener('webkitpresentationmodechanged', () => {
        pip((video as HTMLVideoElement & {webkitPresentationMode?:string}).webkitPresentationMode === 'picture-in-picture');
      });
      video.onerror = () => { if (video.error) fail(); };
      slot.replaceChildren(video);
      if (clip.hls && !(attempt?.clip === clip && attempt.mode === 'mp4')) {
        preferred = createPreferredStream(clip.hls, xVideoQuality, video, (mode, track) => {
          if (!alive()) return;
          audioUrl = track;
          setBadge(mode === 'native' ? 'native-hls' : null);
          enter();
        }, fail, unsupportedHls, split);
      }
      if (!preferred) useMp4(video);
    }
    const detach = session.attach(key, handle);
    return () => {
      disposed = true;
      resume.current = null;
      dismiss();
      detach();
      preferred?.dispose();
      clear();
      clearInterval(ticker);
      document.removeEventListener('silk-listening-playing', listening);
      document.removeEventListener('fullscreenchange', lock);
      document.removeEventListener('visibilitychange', visibility);
      if (native) {
        native.pause();
        native.removeAttribute('src');
        native.load();
      }
      if (!embedded.current) slot.replaceChildren();
    };
  }, [clip, session, playback, attempt, xVideoQuality]);
  // After detaching the clip, keep the iframe between videos but release
  // it on unmount or a retry. Moving the iframe would reload its document.
  useLayoutEffect(() => () => {
    const old = embedded.current;
    embedded.current = null;
    old?.player.destroy();
  }, [attempt]);
  const shape = portrait ? 'portrait' : !clip.youtube ? 'native' : clip.short === 'square' ? 'square' : 'wide';
  const stage = <div className="silk-film-stage" data-shape={shape}>
    {phase !== 'show' && clip.poster && <img className="silk-film-standby" src={clip.poster} alt="" draggable={false}/>}
    {phase === 'opening' && !slow && !blocked && <div className="silk-film-loading" role="status" aria-label={t('视频加载中')}><LoaderCircle className="size-7 animate-spin"/></div>}
    <div ref={host} className="silk-film" inert={phase!=='show'} data-loading={phase!=='show'} />
    {phase === 'external' ? <div className="silk-film-error">
      <p>{t('此视频不允许嵌入播放')}</p>
      <a href={clip.external} target="_blank" rel="noopener noreferrer">{t('在 YouTube 播放')}</a>
    </div> : (phase === 'failed' || phase === 'hls-failed' || slow || blocked) && <div className="silk-film-error" data-hls={phase === 'hls-failed' || undefined}>
      <p>{blocked ? t('需要手动播放') : slow ? t('视频仍在加载') : phase === 'hls-failed' ? t('视频加载失败') : t('视频暂时无法播放')}</p>
      <div>{blocked ? <button type="button" onClick={()=>resume.current?.()}>{t('点击播放')}</button> :
        <button type="button" onClick={()=>retry('retry')}><RotateCcw size={15}/>{t('重试')}</button>}
        {phase === 'hls-failed' && <button type="button" onClick={()=>retry('mp4')}>{t('使用 MP4 播放')}</button>}
        <a href={clip.external} target="_blank" rel="noreferrer">{t('打开原站')}</a></div>
    </div>}
  </div>;
  return <>{stage}{children?.(badge)}</>;
}
