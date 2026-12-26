import { t } from '../i18n.ts';
import { useContext, useState } from 'react';
import { ExternalLink, Play } from 'lucide-react';
import { formatYouTubeDuration, needsExternalYouTubePlayer } from '../../../shared/youtube';
import type { Post } from '../App';
import { OpenVideo, useVideoCover } from './video-overlay';

function YouTubePoster({videoId, posterUrl, portrait}: {videoId:string;posterUrl?:string;portrait:boolean}) {
  const base = `https://i.ytimg.com/vi/${videoId}/`;
  const images = [...new Set([posterUrl ?? `${base}maxresdefault.jpg`, `${base}hqdefault.jpg`])];
  const [index, setIndex] = useState(0);
  const source = images[index];
  function tryNext() { setIndex(current => current === index ? current + 1 : current); }
  return source
    ? <img src={source} alt="" loading="lazy" decoding="async"
        className={`absolute inset-0 size-full ${portrait ? 'object-cover' : 'object-contain'}`}
        onLoad={event => { if (event.currentTarget.naturalWidth < 240) tryNext(); }} onError={tryNext}/>
    : <span className="absolute inset-0 bg-gradient-to-br from-zinc-700 to-black"/>;
}

export function YouTubePlayback({ videoId, post, title, url, shortLayout, posterUrl, durationSeconds }: {
  videoId: string;
  post: Post;
  title: string;
  url: string;
  detail: boolean;
  shortLayout?: Post['shortLayout'];
  posterUrl?: string;
  durationSeconds?: number;
}) {
  const open = useContext(OpenVideo);
  const key = post.xPostId + '/yt/' + videoId;
  const cover = useVideoCover(post,key);
  const externalOnly = needsExternalYouTubePlayer(post);
  return <div data-youtube-playback={videoId} className={`relative w-full min-w-0 overflow-hidden bg-black ${shortLayout === 'portrait' ? 'aspect-[9/16]' : shortLayout === 'square' ? 'aspect-square' : 'aspect-video'}`}>
    <YouTubePoster key={videoId} videoId={videoId} posterUrl={posterUrl} portrait={!!shortLayout}/>
    {durationSeconds !== undefined && <span className="pointer-events-none absolute right-2 bottom-2 rounded bg-black/80 px-1.5 py-0.5 text-xs tabular-nums text-white">{formatYouTubeDuration(durationSeconds)}</span>}
    {externalOnly ? <a href={url} target="_blank" rel="noopener noreferrer" data-post-swipe-ignore
      aria-label={`${t('在 YouTube 播放')} ${title}`}
      className="absolute inset-0 grid place-items-center focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-white">
      <span className="flex items-center gap-2 rounded-full bg-black/80 px-4 py-2.5 text-sm font-medium text-white">
        <ExternalLink size={16} aria-hidden="true"/>{t('在 YouTube 播放')}
      </span>
    </a> : <button ref={cover} type="button" aria-label={`${t('播放')} ${title}`} data-post-swipe-ignore
      className="absolute inset-0 grid place-items-center focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-white"
      onClick={e=>open ? open(post, key, e.currentTarget) : window.open(url, '_blank', 'noopener')}>
      <span className="grid size-12 place-items-center rounded-full bg-black/75 text-white"><Play className="size-6 fill-current" aria-hidden="true"/></span>
    </button>}
  </div>;
}
