import type Hls from 'hls.js';
import type { XVideoQuality } from '../../../shared/x-video-quality';

type Level = { width: number; height: number; averageBitrate?: number; bitrate: number };

// Prefer the requested short edge or the closest lower one. A low-bandwidth
// preference uses advertised bitrate, even for non-standard sizes like 320p.
export function preferredLevel(levels: readonly Level[], preference: XVideoQuality) {
  const choices = levels.flatMap((level, index) => {
    const edge = Math.min(level.width, level.height);
    const bitrate = level.averageBitrate || level.bitrate;
    return Number.isFinite(edge) && edge > 0 && Number.isFinite(bitrate) && bitrate > 0
      ? [{index, edge, bitrate}] : [];
  });
  if (!choices.length) return null;
  if (preference === 'low') return choices.sort((a, b) => a.bitrate - b.bitrate)[0].index;
  if (preference === 'highest') return choices.sort((a, b) => b.edge - a.edge || b.bitrate - a.bitrate)[0].index;
  const limit = preference === 'default' ? 360 : Number.parseInt(preference, 10);
  const within = choices.filter(c => c.edge <= limit);
  if (!within.length) return choices.sort((a, b) => a.edge - b.edge || a.bitrate - b.bitrate)[0].index;
  return within.sort((a, b) => b.edge - a.edge || a.bitrate - b.bitrate)[0].index;
}

function xStream(input: string) {
  try {
    const url = new URL(input);
    return url.origin === 'https://video.twimg.com' && !url.username && !url.password;
  } catch { return false; }
}

// Retry the entire stream once in ClipPlayer. Avoid multiplying retries in
// the manifest, track and fragment loaders (especially after a timeout).
const loadPolicy = () => ({
  default: {maxTimeToFirstByteMs: 12000, maxLoadTimeMs: 20000, errorRetry: null, timeoutRetry: null},
});

// iOS can continue a native audio-only HLS playlist when the video layer
// and its MediaSource are gone. Other browsers get a separate HLS instance.
export function attachAudioStream(audio: HTMLAudioElement, url: string, failed: () => void) {
  if (!xStream(url)) throw new Error('无效的音频来源');
  if (audio.canPlayType('application/vnd.apple.mpegurl')) {
    audio.src = url;
    return;
  }
  let disposed = false, player: Hls | undefined;
  void import('hls.js').then(({ default: Hls }) => {
    if (disposed) return;
    const hls = player = new Hls({
      xhrSetup: (_, url) => { if (!xStream(url)) throw new Error('无效的音频来源'); },
    });
    hls.on(Hls.Events.ERROR, (_, data) => { if (!disposed && data.fatal) failed(); });
    hls.attachMedia(audio);
    hls.loadSource(url);
  }).catch(() => { if (!disposed) failed(); });
  return () => { disposed = true; player?.destroy(); };
}

export function nativeAudioUrl(text: string, manifest: string) {
  const lines = text.split(/\r?\n/);
  const groups = new Set(lines.filter(line => line.startsWith('#EXT-X-STREAM-INF:'))
    .map(line => line.match(/[:,]AUDIO="([^"]+)"/)?.[1]).filter(Boolean));
  for (const line of lines) {
    if (!line.startsWith('#EXT-X-MEDIA:') || !/[:,]TYPE=AUDIO(?:,|$)/.test(line)) continue;
    const uri = line.match(/[:,]URI="([^"]+)"/)?.[1];
    if (!uri || !groups.has(line.match(/[:,]GROUP-ID="([^"]+)"/)?.[1])) continue;
    try {
      const url = new URL(uri, manifest).href;
      if (xStream(url)) return url;
    } catch {}
  }
}

// Warm and neighbouring players do not request the stream.
// Only the current player starts the playlist. HLS also pairs X's separate audio.
export function createPreferredStream(manifest: string, preference: XVideoQuality, video: HTMLVideoElement,
  ready: (mode: 'managed' | 'native', audioUrl?: string) => void, failed: () => void, unsupported: () => void,
  separateAudio = false) {
  if (!xStream(manifest)) return;
  let player: Hls | undefined;
  let attached = false;
  let suspended = true;
  let disposed = false;
  let generation = 0;
  const remotePlayback = video.disableRemotePlayback;

  function release() {
    ++generation;
    const old = player;
    player = undefined;
    if (attached && !old) {
      // Native HLS can keep buffering in an off-screen, paused video.
      video.removeAttribute('src');
      video.load();
    }
    attached = false;
    old?.destroy();
    video.disableRemotePlayback = remotePlayback;
  }

  async function load(position: number) {
    const token = ++generation;
    try {
      const { default: Hls } = await import('hls.js');
      if (token !== generation) return;
      if (!Hls.isSupported()) {
        // Older WebKit can still play HLS without Media Source Extensions.
        if (!video.canPlayType('application/vnd.apple.mpegurl')) { unsupported(); return; }
        const audioUrl = separateAudio ? await fetch(manifest, {credentials: 'omit'})
          .then(r => r.ok ? r.text() : '').then(text => nativeAudioUrl(text, manifest)).catch(() => undefined) : undefined;
        if (token !== generation) return;
        video.src = manifest;
        attached = true;
        ready('native', audioUrl);
        return;
      }
      const hls = player = new Hls({
        ...(separateAudio ? {audioStreamController: undefined, audioTrackController: undefined} : {}),
        autoStartLoad: false, preserveManualLevelOnError: true,
        manifestLoadPolicy: loadPolicy(), playlistLoadPolicy: loadPolicy(),
        fragLoadPolicy: loadPolicy(), keyLoadPolicy: loadPolicy(),
        maxBufferLength: 6, maxMaxBufferLength: 9, backBufferLength: 10,
        xhrSetup: (_, url) => { if (!xStream(url)) throw new Error('无效的视频来源'); },
      });
      hls.on(Hls.Events.MANIFEST_PARSED, (_, data) => {
        if (player !== hls || attached) return;
        const index = preferredLevel(hls.levels, preference);
        if (index === null) { failed(); return; }
        try {
          hls.attachMedia(video);
          hls.startLevel = index;
          hls.loadLevel = index;
          hls.startLoad(position);
        } catch { failed(); return; }
        if (player !== hls) return;
        attached = true;
        const group = hls.levels[index].audioGroupId;
        const track = separateAudio && group ? data.audioTracks.find(t => t.groupId === group && xStream(t.url)) : undefined;
        ready('managed', track?.url);
      });
      hls.on(Hls.Events.ERROR, (_, data) => {
        // A segment error may still be non-fatal when our listener runs.
        // Do not wait for the native element to stall or switch levels.
        if (player === hls && (data.fatal || data.type === Hls.ErrorTypes.NETWORK_ERROR)) failed();
      });
      hls.loadSource(manifest);
    } catch {
      if (token === generation) failed();
    }
  }

  return {
    resume(position: number) {
      if (disposed) return false;
      if (suspended) {
        suspended = false;
        if (attached) player?.startLoad(video.currentTime);
        else void load(position);
      }
      return attached;
    },
    suspend() {
      suspended = true;
      if (attached && player) player.stopLoad();
      else release();
    },
    dispose() { disposed = true; release(); },
  };
}
