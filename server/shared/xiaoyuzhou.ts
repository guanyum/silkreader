export const podcastIdPattern = /^[a-f0-9]{24}$/;
export const podcastPrefix = 'xyz:';
export const podcastMinimumScore = 6;
export const maxPodcastNotesHtml = 24000;
export const maxPodcastNoteImages = 32;
export type PodcastNote = { type: 'text'; text: string } | { type: 'image'; url: string; alt: string };

export function podcastImageUrl(value: unknown): string | null {
  if (typeof value !== 'string' || value.length > 2048) return null;
  try {
    const url = new URL(value);
    return url.protocol === 'https:' && url.hostname === 'image.xyzcdn.net' &&
      !url.username && !url.password && !url.port && url.pathname !== '/' ? url.href : null;
  } catch {
    return null;
  }
}

export function podcastIdFromKey(value: unknown): string | null {
  if (typeof value !== 'string' || !value.startsWith(podcastPrefix)) return null;
  const id = value.slice(podcastPrefix.length);
  return podcastIdPattern.test(id) ? id : null;
}
export function parsePodcast(input: unknown): string | null {
  if (typeof input !== 'string') return null;
  const value = input.trim();
  if (podcastIdPattern.test(value)) return value;
  try {
    const url = new URL(value);
    if (
      url.protocol !== 'https:' ||
      !['www.xiaoyuzhoufm.com', 'xiaoyuzhoufm.com'].includes(url.hostname) ||
      url.username ||
      url.password ||
      url.port
    )
      return null;
    return /^\/podcast\/([a-f0-9]{24})\/?$/.exec(url.pathname)?.[1] ?? null;
  } catch {
    return null;
  }
}

export type PodcastEpisode = {
  eid: string;
  pid: string;
  title: string;
  description: string;
  publishedAt: string;
  podcastName: string;
  audioUrl: string | null;
  playback: 'free' | 'trial' | 'unavailable';
  duration: number;
  coverUrl: string | null;
  notesHtml?: string;
};
