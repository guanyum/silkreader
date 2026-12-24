export const platforms = ['x','youtube','xyz'] as const;
export type PostPlatform = typeof platforms[number];
export const mediaTypes = { ordinary:0, video:1, long:2, short:3, audio:4 } as const;
export const mediaChoices = ['standard','long','short','audio'] as const;
export type MediaChoice = typeof mediaChoices[number];
const allVideos: MediaChoice[] = ['standard','long','short'];
type Selection<T> = T | T[];
export type ReaderContentFilter = {
  channel?: Selection<PostPlatform>;
  // Legacy 'video' means all three video formats. 'standard' alone is type 1.
  mediaType?: Selection<MediaChoice> | 'video';
  hasAiDialogue?: true;
  hasWebArticle?: true;
};

const booleanFlags = ['hasAiDialogue', 'hasWebArticle'] as const;
export const contentFlags = ['mediaType', ...booleanFlags] as const;

export function selectedChannels(value: ReaderContentFilter['channel']): PostPlatform[] {
  return Array.isArray(value) ? value : value ? [value] : [];
}

export function selectedMedia(value: ReaderContentFilter['mediaType']): MediaChoice[] {
  return value === 'video' ? allVideos : Array.isArray(value) ? value : value ? [value] : [];
}

// URLs use one comma-separated value. JSON settings and read scopes can also
// carry arrays. Keep singletons and the old all-video key stable for cursors.
function selection<T extends string>(value: unknown, choices: readonly T[]): Selection<T> | null {
  const list = typeof value === 'string' ? value.split(',') : value;
  if (!Array.isArray(list) || !list.length || list.length > choices.length ||
      list.some(item => !choices.includes(item))) return null;
  const ordered = choices.filter(item => list.includes(item));
  return ordered.length === 1 ? ordered[0] : ordered;
}

export function parseContentFilter(input: Record<string, unknown>): ReaderContentFilter | null {
  const result: ReaderContentFilter = {};
  if (input.channel !== undefined) {
    const channel = selection(input.channel, platforms);
    if (!channel) return null;
    result.channel = channel;
  }
  if (input.mediaType !== undefined) {
    const media = selection(input.mediaType === 'video' ? allVideos : input.mediaType, mediaChoices);
    if (!media) return null;
    result.mediaType = Array.isArray(media) && media.length === allVideos.length && !media.includes('audio') ? 'video' : media;
  }
  for (const flag of booleanFlags) {
    if (input[flag] === undefined) continue;
    if (input[flag] !== true && input[flag] !== '1') return null;
    result[flag] = true;
  }
  return result;
}

export function contentFilterParams(filter: ReaderContentFilter): URLSearchParams {
  const query = new URLSearchParams();
  if (filter.channel) query.set('channel', String(filter.channel));
  if (filter.mediaType) query.set('mediaType', String(filter.mediaType));
  for (const flag of booleanFlags) if (filter[flag]) query.set(flag, '1');
  return query;
}
