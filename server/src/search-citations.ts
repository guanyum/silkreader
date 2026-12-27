import { citationUrl, type AiCitation } from '../shared/ai-citations.ts'

export type Annotation = {
  type?: string
  url?: string
  title?: string
  start_index?: number
  end_index?: number
}

// Annotations are relative to a single content part. The same one can arrive
// as an annotation event, in output_item.done and again in response.completed.
export class SearchCitations {
  private parts = new Map<string, string>()
  private annotations = new Map<string, { part: string; source: AiCitation }>()

  append(output = 0, content = 0, text: string) {
    const key = output + ':' + content
    this.parts.set(key, (this.parts.get(key) ?? '') + text)
  }

  add(output = 0, content = 0, annotation?: Annotation) {
    if (annotation?.type !== 'url_citation' || this.annotations.size >= 64) return
    const url = citationUrl(annotation.url)
    if (!url) return
    const part = output + ':' + content
    const source: AiCitation = { url: url.href }
    const { title, start_index: start, end_index: end } = annotation
    if (typeof title === 'string' && title.trim()) source.title = title.trim().slice(0, 256)
    if (typeof start === 'number' && typeof end === 'number' && Number.isSafeInteger(start)
      && Number.isSafeInteger(end) && start >= 0 && end >= start) {
      source.start = start
      source.end = end
    }
    this.annotations.set(JSON.stringify([part, source.start, source.end, url.href]), { part, source })
  }

  finish() {
    if (!this.annotations.size) return []
    const result: AiCitation[] = []
    const unplaced = new Map<string, AiCitation>()
    let offset = 0
    for (const [part, text] of this.parts) {
      const entries = [...this.annotations.values()].filter(entry => entry.part === part)
      // Map character positions to JS offsets once per part, including astral characters.
      const offsets = [0]
      if (entries.length) for (const char of text) offsets.push(offsets[offsets.length - 1] + char.length)
      for (const {source} of entries) {
        const {start, end} = source
        if (start === undefined || end === undefined || end >= offsets.length) continue
        result.push({...source, start: offset + offsets[start], end: offset + offsets[end]})
      }
      offset += text.length
    }
    const placed = new Set(result.map(item => item.url))
    for (const {source: {url, title}} of this.annotations.values()) {
      if (!placed.has(url)) unplaced.set(url, title ? {url, title} : {url})
    }
    return [...result.sort((a,b) => a.start! - b.start!), ...unplaced.values()]
  }
}
