import type { Post } from '../App';
import { isYouTubePost, needsExternalYouTubePlayer, youtubeChannelId, youtubePostPrefix } from '../../../shared/youtube.ts';

export type Clip = {
  key: string;
  post: Post;
  url: string;
  external: string;
  poster?: string;
  hls?: string;
  youtube?: string;
  short?: 'portrait' | 'square';
  duration?: number;
  readable: boolean;
};
export type VideoCard = {
  key: string;
  root: Post;
  matches: boolean;
  members: Post[];
  more?: string | null;
  cutoff?: string | null;
};
export type VideoPage = { cards: VideoCard[]; next: string | null };
export type VideoSource = {
  page: VideoPage;
  unread: boolean;
  load: (cursor: string, signal: AbortSignal) => Promise<VideoPage>;
  members: (card: VideoCard, cursor: string, signal: AbortSignal) => Promise<{ posts: Post[]; next: string | null }>;
};

export function youtubeVideoId(value: string) {
  try {
    const url = new URL(value);
    const host = url.hostname.toLowerCase().replace(/^www\./, '');
    let candidate = '';
    if (host === 'youtu.be') candidate = url.pathname.split('/').filter(Boolean)[0] || '';
    if (host === 'youtube.com' || host.endsWith('.youtube.com') || host === 'youtube-nocookie.com' || host.endsWith('.youtube-nocookie.com')) {
      if (url.pathname === '/watch') candidate = url.searchParams.get('v') || '';
      else if (/^\/(?:shorts|embed|live)\//.test(url.pathname)) candidate = url.pathname.split('/').filter(Boolean)[1] || '';
    }
    return /^[A-Za-z0-9_-]{6,20}$/.test(candidate) ? candidate : null;
  } catch { return null; }
}

// Route by the publishing post, even when an X post embeds a YouTube URL.
export function videoAuthor(post: Post) {
  if (isYouTubePost(post.xPostId)) {
    return post.youtubeChannelId && youtubeChannelId.test(post.youtubeChannelId)
      ? youtubePostPrefix + post.youtubeChannelId : null;
  }
  const handle = post.handle.trim();
  return /^@?[A-Za-z0-9_]{1,32}$/.test(handle) ? handle : null;
}

export function videoCaption(text: string) {
  const tags = text.match(/(?:^|\s)(?:#[^\s#]+\s*)+$/u);
  return tags && tags.index ? [text.slice(0, tags.index), tags[0]] : [text, ''];
}

export function videosOf(post: Post, readable = true): Clip[] {
  const clips: Clip[] = [];
  function addYouTube(id: string, poster?: string, short?: Clip['short']) {
    const url = 'https://www.youtube.com/watch?v=' + id;
    clips.push({ key: post.xPostId + '/yt/' + id, post, youtube: id, readable, url, external: url,
      poster: poster || 'https://i.ytimg.com/vi/' + id + '/hqdefault.jpg', short, duration: post.youtubePreview?.durationSeconds });
  }
  if (isYouTubePost(post.xPostId)) {
    if (needsExternalYouTubePlayer(post)) return clips;
    addYouTube(post.xPostId.slice(youtubePostPrefix.length), post.youtubePreview?.thumbnailUrl, post.shortLayout);
  } else if (!post.podcast) {
    for (const link of post.links) {
      const id = youtubeVideoId(link.url);
      if (id) addYouTube(id, link.imageUrl, /\/shorts\//.test(link.url) ? 'portrait' : undefined);
    }
    post.media.forEach((media, i) => {
      if (media.type === 'video') clips.push({ key: post.xPostId + '/media/' + i, post, url: media.url, readable,
        external: post.sourceUrl || 'https://x.com/i/status/' + post.xPostId, poster: media.posterUrl, hls: media.hlsUrl });
    });
  }
  return clips;
}

// Match the reader's video media types. Explicitly tapped external links still open.
function videoPost(post: Post) {
  return isYouTubePost(post.xPostId) || post.media.some(media => media.type === 'video');
}

// Keep the source list's card order, snapshot and cursor. Only consume more pages
// when there are no local candidates. A failed request leaves its cursor intact.
export function videoQueue(post: Post, key: string, source?: VideoSource, groupKey?: string) {
  const start = videosOf(post);
  const index = start.findIndex(item => item.key === key);
  if (index < 0) throw new Error('视频不存在');
  const first = start[index];
  const seen = new Set(start.map(item => item.key));
  let pending = start.slice(index + 1);
  let cards: VideoCard[] = [];
  let next: string | null = null;
  let offset = -1;
  function locate(page: VideoPage) {
    const cardIndex = page.cards.findIndex(card =>
      (!groupKey || groupKey === card.key) &&
      (card.root.xPostId === post.xPostId || card.members.some(p => p.xPostId === post.xPostId)));
    if (cardIndex < 0) return;
    cards = page.cards.slice(cardIndex);
    next = page.next;
    const card = cards[0];
    const root = card.root.xPostId === post.xPostId;
    offset = root ? 0 : card.members.findIndex(p => p.xPostId === post.xPostId) + 1;
    const matches = root ? card.matches : card.members[offset - 1].treeReadable !== false;
    for (const clip of start) clip.readable = matches;
  }
  if (source) locate(source.page);
  const visited = new Set<string>();
  async function take(signal: AbortSignal): Promise<Clip | null> {
    while (!pending.length) {
      signal.throwIfAborted();
      if (!source) return null;
      if (!cards.length) {
        if (!next) return null;
        const page = await source.load(next, signal);
        if (page.next === next || visited.has(next)) throw new Error('视频分页没有前进');
        visited.add(next);
        next = page.next;
        cards = page.cards.slice();
        offset = -1;
        continue;
      }
      const card = cards[0];
      if (offset >= card.members.length) {
        if (card.more) {
          const result = await source.members(card, card.more, signal);
          if (result.next === card.more) throw new Error('跟帖分页没有前进');
          cards[0] = { ...card, members: result.posts, more: result.next };
          offset = 0;
        } else {
          cards.shift();
          offset = -1;
        }
        continue;
      }
      const root = offset === -1;
      const p = root ? card.root : card.members[offset];
      offset++;
      if ((root ? !card.matches : p.treeReadable === false) || (source.unread && !p.unread) || !videoPost(p)) continue;
      pending = videosOf(p).filter(item => {
        if (seen.has(item.key)) return false;
        seen.add(item.key);
        return true;
      });
    }
    return pending.shift()!;
  }
  return { first, take };
}
export type VideoQueue = ReturnType<typeof videoQueue>;

export function swipeStep(delta: number, height: number) {
  return Math.abs(delta) >= Math.min(65, height * 0.22) ? Math.sign(delta) : 0;
}
