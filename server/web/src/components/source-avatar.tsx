import { useState } from 'react';
import { parsePodcast, podcastPrefix } from '../../../shared/xiaoyuzhou';
import { parseYouTubeChannel, youtubeChannelId, youtubePostPrefix } from '../../../shared/youtube';

export function sourceAuthorKey(channel: { url: string; pid?: string; channelId?: string | null }, podcast: boolean): string | null {
  if (podcast) {
    const pid = parsePodcast(channel.pid ?? channel.url);
    return pid ? podcastPrefix + pid : null;
  }
  const id = channel.channelId ?? parseYouTubeChannel(channel.url)?.identifier;
  return id && youtubeChannelId.test(id) ? youtubePostPrefix + id : null;
}

export function SourceAvatar({ name, url, colors = 'bg-primary/10 text-primary' }: {
  name: string; url?: string | null; colors?: string;
}) {
  const [failedUrl, setFailedUrl] = useState<string>();
  return (
    <span aria-hidden="true" className={'relative grid size-10 shrink-0 place-items-center overflow-hidden rounded-full font-semibold ' + colors}>
      {[...name.replace(/^@/, '')][0]}
      {url && url !== failedUrl && (
        <img src={url} alt="" loading="lazy" decoding="async" className="absolute inset-0 size-full object-cover"
          onError={() => setFailedUrl(url)} />
      )}
    </span>
  );
}
