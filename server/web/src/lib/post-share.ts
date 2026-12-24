export type SharePostData = { text: string; sourceUrl?: string; serverUrl: string; imageUrls: string[] };

export function postSharePayload(post: SharePostData, files: File[], shareImages: boolean): ShareData {
  const text = post.text.trim();
  if (shareImages) {
    const fullText = [text, post.sourceUrl?.trim()].filter(Boolean).join('\n\n');
    return { ...(fullText ? { text: fullText } : { url: post.serverUrl }), files };
  }
  if (!text) return { url: post.serverUrl };
  if (post.imageUrls.length) return { text };
  return { text: [text, post.sourceUrl?.trim()].filter(Boolean).join('\n\n') };
}
