// This is a browser request boundary, not owner authentication.
export function readerRequestAllowed(request: Request, requireMarker = true): boolean {
  const url = new URL(request.url);
  const site = request.headers.get('sec-fetch-site');
  if (site && site !== 'same-origin' && site !== 'none') return false;
  const origin = request.headers.get('origin');
  if (origin) {
    try {
      const parsed = new URL(origin);
      const protocol = request.headers.get('x-forwarded-proto') || url.protocol.slice(0, -1);
      if (parsed.origin !== `${protocol}://${request.headers.get('host') || url.host}`) return false;
    } catch { return false; }
  }
  // HTML forms/images cannot set this header. No CORS permission is granted.
  return !requireMarker || request.headers.get('x-silk-request') === 'reader';
}
