const shortLinkPattern = /https:\/\/t\.co\/[A-Za-z0-9]{1,30}\b/g;
const broadcastPathPattern = /^\/i\/broadcasts\/[A-Za-z0-9]+\/?$/;

export function shortLinksFromText(text: string): string[] {
  return [...new Set(text.match(shortLinkPattern) || [])].slice(0, 4);
}

export function broadcastUrlFromRedirect(location: string | null): string | null {
  if (!location) return null;
  try {
    const url = new URL(location);
    if (url.protocol !== 'https:' || !['x.com', 'www.x.com', 'twitter.com', 'www.twitter.com'].includes(url.hostname.toLowerCase()) || !broadcastPathPattern.test(url.pathname)) return null;
    return `https://x.com${url.pathname.replace(/\/$/, '')}`;
  } catch {
    return null;
  }
}

export async function resolveBroadcastUrl(text: string, fetcher: typeof fetch = fetch): Promise<string | null> {
  for (const shortLink of shortLinksFromText(text)) {
    try {
      const response = await fetcher(shortLink, { method: 'HEAD', redirect: 'manual', signal: AbortSignal.timeout(4_000) });
      const broadcastUrl = broadcastUrlFromRedirect(response.headers.get('location'));
      if (broadcastUrl) return broadcastUrl;
    } catch { /* Broken or unavailable short links are not broadcast cards. */ }
  }
  return null;
}
