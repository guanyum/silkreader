export const mobileSourceBreakpoint = 768;

export function isMobileSourceViewport(width = typeof window === 'undefined' ? mobileSourceBreakpoint : window.innerWidth) {
  return width < mobileSourceBreakpoint;
}

export function isHttpUrl(value: string) {
  try {
    const url = new URL(value);
    return url.protocol === 'http:' || url.protocol === 'https:';
  } catch {
    return false;
  }
}

export function sourceBrowserHost(value: string) {
  try {
    return new URL(value).host;
  } catch {
    return '';
  }
}

export function shouldOpenSourceSheet(isMobile: boolean, url: string) {
  return isMobile && isHttpUrl(url);
}

export function isXSourceUrl(value: string) {
  const host = sourceBrowserHost(value).toLowerCase();
  return host === 'x.com' || host === 'twitter.com' || host.endsWith('.x.com') || host.endsWith('.twitter.com');
}

export type XEmbedTarget = { kind: 'post'; postId: string } | { kind: 'timeline' } | { kind: 'unsupported' };

export function xEmbedTarget(value: string): XEmbedTarget | null {
  if (!isXSourceUrl(value)) return null;
  try {
    const url = new URL(value);
    const postId = url.pathname.match(/\/status(?:es)?\/(\d+)/i)?.[1];
    if (postId) return { kind: 'post', postId };
    if (/^\/i\/lists\/\d+\/?$/i.test(url.pathname)) return { kind: 'timeline' };
    const profile = url.pathname.match(/^\/([A-Za-z0-9_]{1,15})\/?$/u)?.[1]?.toLowerCase();
    if (profile && !['home', 'explore', 'search', 'notifications', 'messages', 'compose', 'settings', 'login', 'logout', 'signup', 'tos', 'privacy'].includes(profile)) return { kind: 'timeline' };
    return { kind: 'unsupported' };
  } catch {
    return null;
  }
}
