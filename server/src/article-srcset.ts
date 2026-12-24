/** Bounded HTML srcset tokenizer; callers still validate URLs before using them.
 * Internal URL commas are preserved. Descriptor commas and trailing URL commas
 * separate candidates; parentheses keep invalid descriptors together on recovery.
 * Limits: 16,384 input characters, 64 candidates and 8,192 characters per URL.
 */
export type SrcsetCandidate = { url: string; size: number; kind: 'w' | 'x' | 'none'; height?: number };
export type SrcsetResult = { candidates: SrcsetCandidate[]; valid: boolean; reason?: string; rawUrls: string[] };
const space = (c: string) => c === '\u0009' || c === '\u000a' || c === '\u000c' || c === '\u000d' || c === ' ';

export function parseBoundedSrcset(input: string, maxCandidates = 64): SrcsetResult {
  const rejected = (reason: string): SrcsetResult => ({ candidates: [], valid: false, reason, rawUrls: [] });
  if (typeof input !== 'string' || input.length > 16_384) return rejected('input-limit');
  if (!Number.isInteger(maxCandidates) || maxCandidates < 1 || maxCandidates > 64) return rejected('candidate-limit');
  const candidates: SrcsetCandidate[] = [], rawUrls: string[] = [];
  let position = 0, count = 0, valid = true;
  while (position < input.length) {
    while (position < input.length && (space(input[position]) || input[position] === ',')) {
      if (input[position] === ',') valid = false;
      position++;
    }
    if (position === input.length) break;
    if (++count > maxCandidates) return rejected('candidate-limit');
    const start = position;
    while (position < input.length && !space(input[position])) position++;
    let url = input.slice(start, position);
    const descriptors: string[] = [];
    if (url.endsWith(',')) {
      url = url.replace(/,+$/, '');
    } else {
      let token = '', parentheses = 0;
      while (position < input.length) {
        const c = input[position++];
        if (c === ',' && parentheses === 0) { if (token) descriptors.push(token); token = ''; break; }
        if (space(c) && parentheses === 0) { if (token) { descriptors.push(token); token = ''; } }
        else { token += c; if (c === '(') parentheses++; else if (c === ')' && parentheses > 0) parentheses--; }
      }
      if (token) descriptors.push(token);
    }
    // Retain even invalid candidates for callers with a whole-set scheme policy.
    rawUrls.push(url);
    let good = !!url && url.length <= 8192 && !/[\u0000-\u0020\u007f]/.test(url);
    let width: number | undefined, density: number | undefined, height: number | undefined;
    for (const descriptor of descriptors) {
      if (/^[0-9]+w$/.test(descriptor)) {
        const value = Number(descriptor.slice(0, -1));
        if (width !== undefined || density !== undefined || !Number.isSafeInteger(value) || value <= 0) good = false;
        else width = value;
      } else if (/^(?:[0-9]+(?:\.[0-9]+)?|\.[0-9]+)(?:[eE][+-]?[0-9]+)?x$/.test(descriptor)) {
        const value = Number(descriptor.slice(0, -1));
        if (density !== undefined || width !== undefined || height !== undefined || !Number.isFinite(value) || value <= 0) good = false;
        else density = value;
      } else if (/^[0-9]+h$/.test(descriptor)) {
        const value = Number(descriptor.slice(0, -1));
        if (height !== undefined || density !== undefined || !Number.isSafeInteger(value) || value <= 0) good = false;
        else height = value;
      } else good = false;
    }
    if (height !== undefined && width === undefined) good = false;
    if (good) candidates.push({ url, size: width ?? density ?? 1, kind: width !== undefined ? 'w' : density !== undefined ? 'x' : 'none', ...(height === undefined ? {} : { height }) });
    else valid = false;
  }
  return { candidates, valid, rawUrls };
}
