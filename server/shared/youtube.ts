export const maxManualYouTubeChannels = 100;
export const youtubeSourceKind = 'youtube_channel';
export const youtubePostPrefix = 'yt:';
export const youtubeVideoId = /^[A-Za-z0-9_-]{11}$/;
export const youtubeChannelId = /^UC[A-Za-z0-9_-]{22}$/;
export const youtubeUploadsId = /^UU[A-Za-z0-9_-]{22}$/;

export function youtubeAuthorChannel(author: string | null | undefined): string | null {
  const channel = author?.startsWith(youtubePostPrefix) ? author.slice(youtubePostPrefix.length) : '';
  return youtubeChannelId.test(channel) ? channel : null;
}

// Temporary Silk reference for a manually added @handle. Never send this to YouTube.
export function youtubeManualSourceId(ref: string | null | undefined): number | null {
  const id = Number(/^manual-([1-9]\d*)$/.exec(ref ?? '')?.[1]);
  return Number.isSafeInteger(id) ? id : null;
}

export function youtubeAuthorRef(author: string | null | undefined): string | null {
  const ref = author?.startsWith(youtubePostPrefix) ? author.slice(youtubePostPrefix.length) : '';
  return youtubeManualSourceId(ref) ? ref : youtubeAuthorChannel(author);
}

export function isYouTubePost(id: unknown): boolean {
  return typeof id === 'string' && id.startsWith(youtubePostPrefix) && youtubeVideoId.test(id.slice(youtubePostPrefix.length));
}

export function parseYouTubeChannel(input: unknown) {
  if (typeof input !== 'string' || input.length > 512) return null;
  const handle = /^@[\p{L}\p{M}\p{N}_.·-]{2,40}$/u;
  const value = input.trim();
  let identifier = value;
  if (!handle.test(value) && !youtubeChannelId.test(value)) {
    try {
      const url = new URL(/^https:\/\//i.test(value) ? value : `https://${value}`);
      if (!['www.youtube.com', 'youtube.com', 'm.youtube.com'].includes(url.hostname) || url.username || url.password || url.port) return null;
      const parts = decodeURIComponent(url.pathname).split('/').filter(Boolean);
      const prefixLength = parts[0] === 'channel' ? 2 : 1;
      if (parts.length > prefixLength + 1 || (parts.length === prefixLength + 1 && !['featured', 'videos', 'shorts', 'streams'].includes(parts[prefixLength]))) return null;
      identifier = prefixLength === 2 ? parts[1] : parts[0];
      if (prefixLength === 2 ? !youtubeChannelId.test(identifier) : !handle.test(identifier)) return null;
    } catch { return null; }
  }
  return handle.test(identifier)
    ? { identifier: identifier.toLowerCase(), url: `https://www.youtube.com/${encodeURIComponent(identifier).replace('%40', '@')}` }
    : { identifier, url: `https://www.youtube.com/channel/${identifier}` };
}

export type YouTubePreview = {
  thumbnailUrl?: string; durationSeconds?: number; embeddable?: boolean;
  madeForKids?: boolean | null;
  embedWidth?: number; embedHeight?: number;
};

export function parseYouTubePreview(value: unknown): YouTubePreview | undefined {
  if (!value || typeof value !== 'object') return;
  const { thumbnailUrl, durationSeconds, embeddable, madeForKids, embedWidth, embedHeight } = value as YouTubePreview;
  const checked = typeof madeForKids === 'boolean' || madeForKids === null;
  const thumbnail = typeof thumbnailUrl === 'string' && thumbnailUrl.length <= 512 &&
    /^https:\/\/i\.ytimg\.com\/(?:vi|vi_webp)\/[\w-]{11}\/[\w-]+\.(?:jpg|webp)(?:\?[^#]*)?$/.test(thumbnailUrl)
    ? thumbnailUrl : undefined;
  const duration = typeof durationSeconds === 'number' && Number.isSafeInteger(durationSeconds) && durationSeconds > 0
    ? durationSeconds : undefined;
  const dimensions = typeof embedWidth === 'number' && Number.isSafeInteger(embedWidth) && embedWidth > 0 &&
    typeof embedHeight === 'number' && Number.isSafeInteger(embedHeight) && embedHeight > 0;
  if (thumbnail || duration || dimensions || typeof embeddable === 'boolean' || checked) return {
    ...(thumbnail ? { thumbnailUrl: thumbnail } : {}),
    ...(duration ? { durationSeconds: duration } : {}),
    ...(dimensions ? { embedWidth, embedHeight } : {}),
    ...(typeof embeddable === 'boolean' ? { embeddable } : {}),
    ...(checked ? { madeForKids } : {}),
  };
}

export function needsExternalYouTubePlayer(post: { xPostId: string; youtubePreview?: YouTubePreview }) {
  return post.youtubePreview?.embeddable === false ||
    (isYouTubePost(post.xPostId) && post.youtubePreview?.madeForKids !== false);
}

export function formatYouTubeDuration(seconds: number) {
  const second = String(seconds % 60).padStart(2, '0');
  const minutes = Math.floor(seconds / 60);
  if (minutes < 60) return `${minutes}:${second}`;
  return `${Math.floor(minutes / 60)}:${String(minutes % 60).padStart(2, '0')}:${second}`;
}
