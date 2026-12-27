// Ranges use JavaScript string offsets in the complete assistant message, end exclusive.
export type AiCitation = { url: string; title?: string; start?: number; end?: number }

export function citationUrl(raw: unknown) {
  if (typeof raw !== 'string' || raw.length > 2048 || !/^https:\/\//i.test(raw)) return
  try {
    const url = new URL(raw)
    if (!url.username && !url.password && url.protocol === 'https:') return url
  } catch { /* Ignore malformed links in stored replies as well as live responses. */ }
}
