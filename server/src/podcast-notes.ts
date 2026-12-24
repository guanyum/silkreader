import { parseFragment, type DefaultTreeAdapterMap } from 'parse5';
import { maxPodcastNoteImages, podcastImageUrl, type PodcastNote } from '../shared/xiaoyuzhou.ts';

const blockTags = new Set(['p','div','section','li','blockquote','figure','figcaption','pre','h1','h2','h3','h4','h5','h6']);
const excludedTags = new Set(['script','style','template','noscript','iframe','object','svg']);

export function parsePodcastNotes(html: string | undefined): PodcastNote[] | null {
  if (!html || !/<img\b/i.test(html)) return null;
  const notes: PodcastNote[] = [];
  const images = new Set<string>();
  let text = '';
  function flush() {
    const trimmed = text.trim();
    if (trimmed) notes.push({ type: 'text', text: trimmed });
    text = '';
  }
  function visit(node: DefaultTreeAdapterMap['node'], depth: number) {
    if (depth > 64) return;
    if ('value' in node) {
      text += node.value;
      return;
    }
    if ('tagName' in node) {
      if (excludedTags.has(node.tagName) || node.attrs.some(({name}) => name === 'hidden')) return;
      if (node.tagName === 'img') {
        const attr = (name: string) => node.attrs.find(item => item.name === name)?.value;
        const url = podcastImageUrl(attr('data-src')) ?? podcastImageUrl(attr('src'));
        if (url && !images.has(url) && images.size < maxPodcastNoteImages) {
          flush();
          images.add(url);
          notes.push({ type: 'image', url, alt: attr('alt')?.trim().slice(0,300) || '' });
        }
        return;
      }
      if (node.tagName === 'br' || blockTags.has(node.tagName)) text += '\n';
      for (const child of node.childNodes) visit(child, depth + 1);
      if (blockTags.has(node.tagName)) text += '\n';
      return;
    }
    if ('childNodes' in node) for (const child of node.childNodes) visit(child, depth + 1);
  }
  visit(parseFragment(html), 0);
  flush();
  return images.size ? notes : null;
}
