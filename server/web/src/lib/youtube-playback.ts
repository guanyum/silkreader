export const youtubeMinimumSize = 200;
export const youtubeLoadTimeout = 12_000;

// A buffering video can take several seconds to deliver its first frame.
// Only offer manual recovery when loading has actually stopped advancing.
export function watchYouTubeStart(player: YouTubePlayer, onStall: () => void) {
  let loaded = player.getVideoLoadedFraction();
  let buffering = player.getPlayerState() === 3;
  let lastProgress = Date.now();
  const timer = setInterval(() => {
    const fraction = player.getVideoLoadedFraction();
    const waiting = player.getPlayerState() === 3;
    if (fraction > loaded || waiting !== buffering) lastProgress = Date.now();
    buffering = waiting;
    loaded = fraction;
    const idleLimit = buffering ? 30_000 : youtubeLoadTimeout;
    if (Date.now() - lastProgress >= idleLimit) {
      clearInterval(timer);
      onStall();
    }
  }, 1000);
  return () => clearInterval(timer);
}

export type YouTubePlayer = {
  loadVideoById(options: { videoId: string; startSeconds: number }): void;
  getVideoUrl(): string;
  getPlaybackRate(): number;
  getAvailablePlaybackRates(): number[];
  setPlaybackRate(rate: number): void;
  destroy(): void;
  playVideo(): void;
  pauseVideo(): void;
  mute(): void;
  unMute(): void;
  isMuted(): boolean;
  getVolume(): number;
  getCurrentTime(): number;
  getVideoLoadedFraction(): number;
  getPlayerState(): number;
  seekTo(seconds: number, allowSeekAhead: boolean): void;
};
export type PlayerOptions = {
  events: {
    onReady: () => void;
    onStateChange: (event: { data: number }) => void;
    onError: (event: { data: number }) => void;
    onPlaybackRateChange: (event: { data: number }) => void;
    onAutoplayBlocked: () => void;
  };
};
type PlayerApi = { Player: new (frame: HTMLIFrameElement, options: PlayerOptions) => YouTubePlayer };
type YouTubeWindow = Window & { YT?: PlayerApi; onYouTubeIframeAPIReady?: () => void };

export function loadYouTubePlayerApi() {
  return loadPlayerApi(window as YouTubeWindow, document);
}

let apiLoad: Promise<PlayerApi> | undefined;

function loadPlayerApi(browser: YouTubeWindow, page: Document): Promise<PlayerApi> {
  if (typeof browser.YT?.Player === 'function') return Promise.resolve(browser.YT);
  if (apiLoad) return apiLoad;

  const script = page.createElement('script');
  script.src = 'https://www.youtube.com/iframe_api';
  script.async = true;
  const previous = browser.onYouTubeIframeAPIReady;
  apiLoad = new Promise<PlayerApi>((resolve, reject) => {
    const finish = (api?: PlayerApi) => {
      browser.clearTimeout(timeout);
      script.onerror = null;
      if (browser.onYouTubeIframeAPIReady === ready) browser.onYouTubeIframeAPIReady = previous;
      if (api) {
        resolve(api);
      } else {
        script.remove();
        reject(new Error('YouTube 播放器加载失败'));
      }
    };
    const ready = () => {
      if (typeof browser.YT?.Player === 'function') finish(browser.YT);
      previous?.();
    };
    const timeout = browser.setTimeout(() => finish(), youtubeLoadTimeout);
    browser.onYouTubeIframeAPIReady = ready;
    script.onerror = () => finish();
    page.head.append(script);
  }).catch(error => {
    apiLoad = undefined;
    throw error;
  });
  return apiLoad;
}
