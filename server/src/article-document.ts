import { parse, parseFragment, serialize, type DefaultTreeAdapterMap } from 'parse5';
import { createHash } from 'node:crypto';

type Node = DefaultTreeAdapterMap['node'];
type Element = DefaultTreeAdapterMap['element'];
export type ArticleSegment = { id: string; text: string; tokens: Record<string, string> };
export type ArticleImages = Record<string, { url: string }>;
export type ArticleDocument = { images?: ArticleImages; title: string; sourceUrl: string; sourceHash: string; template: string; segments: ArticleSegment[]; originalHtml: string };
export const ARTICLE_MAX_SEGMENTS = 10_000;
const ARTICLE_MAX_NODES = 100_000;
const ARTICLE_MAX_DEPTH = 128;
const blocks = new Set(['div','section','article','p','h1','h2','h3','h4','h5','h6','ul','ol','li','table','thead','tbody','tfoot','tr','td','th','figure','figcaption','blockquote','pre','hr']);
const allowed = new Set([...blocks,'a','strong','em','b','i','s','del','u','mark','small','sub','sup','span','code','kbd','samp','br','img','time','dl','dt','dd','caption']);
const segmentTags = new Set(['p','h1','h2','h3','h4','h5','h6','li','td','th','figcaption','caption','dt','dd','blockquote','div','span','a','strong','em','b','i','small','time']);
const svgTags = new Set(['svg','g','path','rect','circle','ellipse','line','polyline','polygon','text','tspan','title','desc']);
const svgAttrs = new Set(['viewBox','x','y','x1','y1','x2','y2','cx','cy','r','rx','ry','width','height','d','points','fill','stroke','stroke-width','stroke-opacity','fill-opacity','opacity','font-size','font-weight','text-anchor','dominant-baseline','transform','stroke-linecap','stroke-linejoin']);
export function escapeHtml(value: string): string { return value.replaceAll('&','&amp;').replaceAll('<','&lt;').replaceAll('>','&gt;').replaceAll('"','&quot;').replaceAll("'",'&#39;'); }
function children(n: Node): Node[] { return 'childNodes' in n ? n.childNodes : []; }
function tag(n: Node): string { return 'tagName' in n ? n.tagName : ''; }
function attr(n: Node, key: string): string { return 'attrs' in n ? n.attrs.find(a => a.name === key)?.value ?? '' : ''; }
function plain(n: Node): string { return n.nodeName === '#text' ? (n as DefaultTreeAdapterMap['textNode']).value : children(n).map(plain).join(''); }
function hasBlock(n: Node): boolean { return children(n).some(c => blocks.has(tag(c)) || hasBlock(c)); }
function webUrl(value: string, base: string, sameOrigin = false): string {
  try { const u = new URL(value,base); if (!['http:','https:'].includes(u.protocol) || u.username || u.password) return ''; if (sameOrigin && (u.origin !== new URL(base).origin || u.protocol !== 'https:')) return ''; return u.href; } catch { return ''; }
}
// Source dimensions are upper bounds, not permission to enlarge a small image.
// Keep the existing 9999px input bound; it is not an icon/content classifier.
// Never infer pixels from viewBox or import arbitrary source CSS/relative units.
function imageSizeAttributes(node: Node): string {
  let attrs = '';
  const limits: string[] = [];
  for (const name of ['width', 'height']) {
    const raw = attr(node, name).trim();
    if (!/^(?:\d+(?:\.\d+)?|\.\d+)(?:px)?$/.test(raw)) continue;
    const value = Number(raw.replace(/px$/, ''));
    if (!Number.isFinite(value) || value <= 0 || value > 9999) continue;
    // HTML dimension attributes are integers; fractional SVG/CSS pixel sizes
    // belong only in generated CSS, never in an invalid HTML width/height.
    if (Number.isInteger(value)) attrs += ` ${name}="${value}"`;
    limits.push(name === 'width' ? `max-width:min(100%,${value}px)` : `max-height:${value}px`);
  }
  return attrs + (limits.length ? ` style="width:auto;${limits.join(';')}"` : '');
}
function svgImage(node: Node): string {
  const colors: Record<string,string> = {'--l6-fg':'#24272b','--l6-fg-2':'#49515b','--l6-fg-3':'#69727e','--l6-fg-4':'#939ba5','--l6-red':'#db4f4b','--l6-border':'#d9dde2','--l6-page':'#ffffff','--l6-bg':'#ffffff','--l6-code-bg':'#f4f5f7'};
  function render(n: Node): string {
    if (n.nodeName === '#text') return escapeHtml(plain(n));
    const t=tag(n); if (!svgTags.has(t)) return '';
    const attrs = ((n as Element).attrs ?? []).filter(a => svgAttrs.has(a.name)).map(a => {
      let value=a.value.replace(/var\((--[\w-]+)\)/g,(_,name)=>colors[name] ?? '#69727e');
      if (/url\s*\(|[<>]|javascript:|data:/i.test(value)) return '';
      return ` ${a.name}="${escapeHtml(value)}"`;
    }).join('');
    return `<${t}${attrs}${t==='svg'?' xmlns="http://www.w3.org/2000/svg"':''}>${children(n).map(render).join('')}</${t}>`;
  }
  return `<img class="article-diagram"${imageSizeAttributes(node)} alt="${escapeHtml(attr(node,'aria-label') || '原文图表')}" src="data:image/svg+xml;base64,${Buffer.from(render(node)).toString('base64')}" loading="lazy" />`;
}
function codeText(n: Node): string {
  if (isArticleExcluded(n)) return '';
  if (n.nodeName === '#text') return plain(n);
  if (tag(n)==='br') return '\n';
  // SSR syntax highlighters often encode each code line as a flex span.
  const lines=children(n).filter(c=>['div','p'].includes(tag(c)) || (tag(c)==='span' && /(?:^|\s)flex(?:\s|$)/.test(attr(c,'class'))));
  if (lines.length && lines.length===children(n).filter(c=>tag(c)||plain(c).trim()).length) return lines.map(c=>children(c).map(codeText).join('')).join('\n');
  return children(n).map(codeText).join('');
}
const hasAttr = (node: Node, key: string): boolean => 'attrs' in node && node.attrs.some(a => a.name === key);
const discarded = new Set(['script', 'style', 'iframe', 'object', 'embed', 'form', 'input', 'select', 'textarea', 'noscript', 'template', 'footer', 'dialog']);

function contentNavigation(node: Node): boolean {
  if (tag(node) !== 'nav' || !('parentNode' in node) || !node.parentNode) return false;
  // A directory introduced by a content heading/label is itself page content.
  // Site headers, menus and breadcrumb bars remain excluded.
  for (let parent: Node | undefined = node.parentNode; parent; parent = 'parentNode' in parent ? parent.parentNode ?? undefined : undefined) {
    if (tag(parent) === 'header') return false;
    if (['main', 'article'].includes(tag(parent))) {
      const siblings = children(node.parentNode);
      const before = siblings.slice(0, siblings.indexOf(node)).reverse().find(n => tag(n) || plain(n).trim());
      return !!before && (/^h[1-6]$/.test(tag(before)) || attr(before, 'class').split(/\s+/).includes('label'))
        && !/(?:breadcrumb|menu|navigation)/i.test(attr(node, 'aria-label'));
    }
  }
  return false;
}

function controlButton(node: Node): boolean {
  if (tag(node) !== 'button') return false;
  if (/^(?:submit|reset)$/i.test(attr(node, 'type'))) return true;
  if (!('parentNode' in node) || !node.parentNode) return false;
  // Preserve author names, FAQ questions and image/feature cards. Only buttons
  // alongside actual form controls are discarded with that control row.
  return children(node.parentNode).some(n => ['input', 'select', 'textarea'].includes(tag(n)))
    && !children(node).some(n => blocks.has(tag(n)) || ['img', 'picture'].includes(tag(n)));
}

function explicitlyHidden(node: Node): boolean {
  return hasAttr(node, 'hidden') || attr(node, 'aria-hidden').toLowerCase() === 'true'
    || /(?:^|;)\s*(?:display\s*:\s*none|visibility\s*:\s*(?:hidden|collapse))\s*(?:!important\s*)?(?:;|$)/i.test(attr(node, 'style'));
}

const linkedPanels = new WeakMap<Node, boolean>();
function linkedContentPanel(node: Node): boolean {
  const tab = attr(node, 'role') === 'tabpanel';
  const install = tag(node) === 'code' && /^[a-z][\w-]{0,30}$/i.test(attr(node, 'data-install-panel'));
  if ((!attr(node, 'id') && !install) || attr(node, 'data-route')) return false;
  const cached = linkedPanels.get(node);
  if (cached !== undefined) return cached;
  const labels = attr(node, 'aria-labelledby').split(/\s+/).filter(Boolean);
  let parent: Node | undefined = 'parentNode' in node ? node.parentNode ?? undefined : undefined;
  if (!tab && !install) {
    // Disclosures need a content scope. A header/menu button controlling a
    // hidden navigation flyout is not a FAQ answer or article section.
    let contentScope = false;
    for (let ancestor = parent; ancestor; ancestor = 'parentNode' in ancestor ? ancestor.parentNode ?? undefined : undefined) {
      if (['nav','header','aside','footer','dialog','form'].includes(tag(ancestor))) break;
      if (['main','article'].includes(tag(ancestor))) { contentScope = true; break; }
    }
    if (!contentScope || /(?:menu|dropdown|flyout)/i.test(attr(node, 'class') + ' ' + attr(node, 'role'))) return false;
    const pending: Node[] = [node];
    let substantive = false;
    for (let count = 0; pending.length && count < 256; count++) {
      const current = pending.pop()!;
      if (['p','ul','ol','pre','table'].includes(tag(current))) { substantive = true; break; }
      if (!discarded.has(tag(current))) pending.push(...children(current));
    }
    if (!substantive) return false;
  }
  // Inspect only the local tab group, with a fixed traversal budget. Do not
  // search every hidden node against the full document (quadratic work).
  for (let level = 0; parent && level < 3; level++, parent = 'parentNode' in parent ? parent.parentNode ?? undefined : undefined) {
    const pending: Node[] = [parent];
    let count = 0;
    while (pending.length && ++count <= 256) {
      const current = pending.pop()!;
      if (current === node || attr(current, 'role') === 'tabpanel' || discarded.has(tag(current)) || explicitlyHidden(current)) continue;
      const controls = attr(current, 'aria-controls').split(/\s+/).includes(attr(node, 'id'));
      const linked = install
        ? attr(parent, 'data-install-switcher') === 'true' && attr(current, 'role') === 'tab' && attr(current, 'data-install-tab') === attr(node, 'data-install-panel')
        : tab ? attr(current, 'role') === 'tab' && labels.includes(attr(current, 'id')) && controls
        : /^(?:true|false)$/.test(attr(current, 'aria-expanded')) && controls && (!labels.length || labels.includes(attr(current, 'id')));
      if (tag(current) === 'button' && linked) {
        linkedPanels.set(node, true);
        return true;
      }
      pending.push(...children(current));
    }
    if (['main', 'article', 'body'].includes(tag(parent))) break;
  }
  linkedPanels.set(node, false);
  return false;
}

function linkedScheduleDescription(node: Node): boolean {
  // Linux Foundation schedules publish the full modal description as a hidden
  // SEO sibling of each visible, independently linked session. Keep this narrow
  // static representation instead of executing the modal's JavaScript.
  if (!hasAttr(node, 'hidden') || !attr(node, 'class').split(/\s+/).includes('sess__seo')
    || !('parentNode' in node) || !node.parentNode || !attr(node.parentNode, 'class').split(/\s+/).includes('sess-wrap')) return false;
  return children(node.parentNode).some(sibling => {
    const id = attr(sibling, 'data-session-id');
    if (tag(sibling) !== 'a' || explicitlyHidden(sibling) || !/^\d+$/.test(id)) return false;
    try { return new URL(attr(sibling, 'href')).searchParams.get('id') === id; } catch { return false; }
  });
}

/** Only explicit, viewport-independent evidence. Responsive classes are not
 * blanket exclusions. Linked tab contents are safely expanded as static HTML. */
export function isArticleHidden(node: Node): boolean {
  return explicitlyHidden(node) && !linkedContentPanel(node) && !linkedScheduleDescription(node);
}

/** Shared by selection, rendering and image discovery, before descending. */
export function isArticleExcluded(node: Node): boolean {
  return discarded.has(tag(node)) || isArticleHidden(node) || controlButton(node)
    || (tag(node) === 'nav' && !contentNavigation(node)) || attr(node, 'role') === 'dialog' || attr(node, 'aria-modal') === 'true'
    || attr(node, 'class').split(/\s+/).includes('modal-overlay');
}

type Stats = { chars: number; prose: number; paragraphs: number; headings: number; code: number };
const empty = (): Stats => ({ chars: 0, prose: 0, paragraphs: 0, headings: 0, code: 0 });
const words = (value: string) => value.toLowerCase().normalize('NFKC').replace(/[^\p{L}\p{N}]+/gu, ' ').trim();

function nodeDepth(node: Node): number {
  let depth = 0;
  for (let parent = node; 'parentNode' in parent && parent.parentNode; parent = parent.parentNode) depth++;
  return depth;
}

function protectedArticleScope(node: Node): boolean {
  return ['dialog','menu','menubar'].includes(attr(node, 'role')) || attr(node, 'aria-modal') === 'true'
    || ['data-auth','data-private','data-paywall','data-requires-login'].some(key => hasAttr(node, key))
    || /(?:^|[\s_-])(?:account|auth|login|signin|private|protected|paywall|restricted|members-only)(?:$|[\s_-])/i.test(attr(node, 'id') + ' ' + attr(node, 'class') + ' ' + attr(node, 'role'));
}

function restoreCursorSkills(root: Node, nodes: Node[], url: URL, main: Node, visible: (node: Node, allowNavigation?: boolean) => boolean): void {
  if (!('childNodes' in root)) return;
  const route = /^\/marketplace\/([a-z0-9][a-z0-9-]{0,63})\/([a-z0-9][a-z0-9-]{0,63})\/?$/.exec(url.pathname);
  if (!route) return;
  const withinMain = (node: Node): boolean => {
    for (let parent: Node | undefined = node; parent; parent = 'parentNode' in parent ? parent.parentNode ?? undefined : undefined) if (parent === main) return true;
    return false;
  };
  const buttons = nodes.filter(node => tag(node) === 'button' && articleText(node).trim() === 'View 49 more' && withinMain(node) && visible(node));
  if (buttons.length !== 1 || !('parentNode' in buttons[0]) || !buttons[0].parentNode) return;
  const button = buttons[0], group = buttons[0].parentNode;
  const headers = children(group).filter(node => tag(node) === 'a' && attr(node, 'href') === 'https://cursor.com/docs/context/skills' && articleText(node).trim() === 'Skills54');
  const lists = children(group).filter(node => tag(node) === 'div');
  const list = lists.length === 1 ? lists[0] : undefined;
  if (headers.length !== 1 || !list || !visible(list)) return;
  const rows = children(list).filter(node => tag(node) === 'a');
  if (rows.length !== 5 || children(list).some(node => tag(node) && tag(node) !== 'a')) return;
  const headings = nodes.filter(node => tag(node) === 'h1' && withinMain(node) && visible(node, true));
  if (headings.length !== 1) return;
  const candidates: Array<{ id: string; value: Record<string, unknown> }> = [];
  for (const script of nodes) {
    if (tag(script) !== 'script' || attr(script, 'src') || hasAttr(script, 'type') || explicitlyHidden(script) || protectedArticleScope(script)
      || !('parentNode' in script) || !script.parentNode || !visible(script.parentNode)) continue;
    const raw = plain(script);
    if (!raw.includes('initialPluginJson') || raw.length > 2 * 1024 * 1024) continue;
    const literal = /^self\.__next_f\.push\((\[[\s\S]*\])\);?$/.exec(raw);
    if (!literal) continue;
    let payload: unknown;
    try { payload = JSON.parse(literal[1]); } catch { continue; }
    if (!Array.isArray(payload) || payload.length !== 2 || payload[0] !== 1 || typeof payload[1] !== 'string') continue;
    const data = payload[1];
    const prefix = /^[a-f0-9]{1,8}:\[\["\$","\$L[a-f0-9]+",null,\{"pluginId":"(\d{1,20})","initialPluginJson":/gm;
    for (const match of data.matchAll(prefix)) {
      if (candidates.length) return; // No ambiguous plugin records.
      const start = match.index! + match[0].length;
      if (data[start] !== '{') return;
      let depth = 0, end = -1, quoted = false, escaped = false;
      for (let at = start; at < data.length && at - start < 128 * 1024; at++) {
        const ch = data[at];
        if (quoted) { if (escaped) escaped = false; else if (ch === '\\') escaped = true; else if (ch === '"') quoted = false; continue; }
        if (ch === '"') quoted = true;
        else if (ch === '{' || ch === '[') { if (++depth > 16) return; }
        else if (ch === '}' || ch === ']') { if (--depth === 0) { end = at + 1; break; } }
      }
      if (end < 0 || Buffer.byteLength(data.slice(start, end)) > 128 * 1024) return;
      try {
        const value: unknown = JSON.parse(data.slice(start, end));
        if (!value || typeof value !== 'object' || Array.isArray(value)) return;
        candidates.push({ id: match[1], value: value as Record<string, unknown> });
      } catch { return; }
    }
  }
  if (candidates.length !== 1) return;
  const { id, value: plugin } = candidates[0];
  const publisher = plugin.publisher as Record<string, unknown> | undefined;
  const marketplace = plugin.marketplace as Record<string, unknown> | undefined;
  if (plugin.id !== id || plugin.name !== route[2] || !publisher || publisher.name !== route[1]
    || plugin.displayName !== articleText(headings[0]).trim() || plugin.isPublished !== true || plugin.status !== 'PLUGIN_STATUS_APPROVED'
    || !marketplace || marketplace.name !== 'cursor-public' || typeof plugin.repositoryUrl !== 'string'
    || !/^https:\/\/github\.com\/[A-Za-z0-9][A-Za-z0-9_.-]{0,99}\/[A-Za-z0-9][A-Za-z0-9_.-]{0,99}$/.test(plugin.repositoryUrl)
    || plugin.gitUrl !== plugin.repositoryUrl || typeof plugin.gitRef !== 'string' || !/^[a-f0-9]{40}$/.test(plugin.gitRef)
    || plugin.gitPath !== route[2] || !Array.isArray(plugin.skills) || plugin.skills.length !== 54) return;
  const skills: Array<{ name: string; description: string; sourceUrl: string }> = [];
  const names = new Set<string>();
  for (const item of plugin.skills) {
    if (!item || typeof item !== 'object' || Array.isArray(item)) return;
    const skill = item as Record<string, unknown>;
    if (typeof skill.name !== 'string' || !/^[a-z0-9][a-z0-9-]{0,99}$/.test(skill.name) || names.has(skill.name)
      || typeof skill.description !== 'string' || !skill.description.trim() || skill.description.length > 4000
      || skill.sourcePath !== `${plugin.gitPath}/skills/${skill.name}/SKILL.md`
      || skill.sourceUrl !== `${plugin.repositoryUrl}/blob/${plugin.gitRef}/${skill.sourcePath}`) return;
    names.add(skill.name);
    skills.push({ name: skill.name, description: skill.description, sourceUrl: skill.sourceUrl as string });
  }
  for (let i = 0; i < rows.length; i++) {
    const text: string[] = [];
    function spans(node: Node) {
      if (isArticleExcluded(node) || tag(node) === 'svg') return;
      if (tag(node) === 'span' && !children(node).some(child => tag(child))) { text.push(articleText(node).trim()); return; }
      for (const child of children(node)) spans(child);
    }
    spans(rows[i]);
    if (attr(rows[i], 'href') !== skills[i].sourceUrl || text.length !== 2 || text[0] !== skills[i].name || text[1] !== skills[i].description || !visible(rows[i])) return;
  }
  const extraHtml = skills.slice(5).map(skill => `<a href="${escapeHtml(skill.sourceUrl)}"><strong>${escapeHtml(skill.name)}</strong><p>${escapeHtml(skill.description)}</p></a>`).join('');
  if (Buffer.byteLength(serialize(root)) + Buffer.byteLength(extraHtml) > 2 * 1024 * 1024) return;
  const extra = parseFragment(extraHtml);
  const pending: Array<{ node: Node; depth: number }> = children(extra).map(node => ({ node, depth: 1 }));
  let added = 0;
  while (pending.length) {
    const current = pending.pop()!;
    if (++added > 1024 || nodes.length + added > ARTICLE_MAX_NODES || nodeDepth(list) + current.depth > ARTICLE_MAX_DEPTH) return;
    for (const child of children(current.node)) pending.push({ node: child, depth: current.depth + 1 });
  }
  if (!('childNodes' in list)) return;
  for (const node of extra.childNodes) { node.parentNode = list as Element; list.childNodes.push(node); }
  children(group).splice(children(group).indexOf(button), 1);
}

function restoreStaticArticleContent(root: Node, sourceUrl: string): void {
  let url: URL;
  try { url = new URL(sourceUrl); } catch { return; }
  const cursor = url.origin === 'https://cursor.com' && url.pathname.startsWith('/marketplace/');
  if (!cursor) return;
  const nodes: Node[] = [];
  const ids = new Map<string, Node | null>();
  function index(node: Node) {
    nodes.push(node);
    const id = attr(node, 'id');
    if (id) ids.set(id, ids.has(id) ? null : node);
    for (const child of children(node)) index(child);
  }
  index(root);
  const visibleAncestors = (node: Node, allowNavigation = false): boolean => {
    for (let parent: Node | undefined = node; parent; parent = 'parentNode' in parent ? parent.parentNode ?? undefined : undefined) {
      if (explicitlyHidden(parent) || discarded.has(tag(parent)) || protectedArticleScope(parent) || attr(parent, 'data-route')
        || ['dialog','menu','menubar'].includes(attr(parent, 'role')) || attr(parent, 'aria-modal') === 'true'
        || (!allowNavigation && ['nav','header','aside'].includes(tag(parent)))) return false;
    }
    return true;
  };
  const bounded = (node: Node, budget: number, destinationDepth = nodeDepth(node)): number => {
    const pending = [{ node, depth: 0 }];
    let size = 0;
    while (pending.length) {
      const current = pending.pop()!;
      if (++size > budget || current.depth > 32 || destinationDepth + current.depth > ARTICLE_MAX_DEPTH || protectedArticleScope(current.node)) return 0;
      for (const child of children(current.node)) pending.push({ node: child, depth: current.depth + 1 });
    }
    return size;
  };
  if (cursor) {
    // This is a recognized transport signature, never interpreted JavaScript.
    // Unknown runtimes, expressions, IDs or Suspense shapes remain hidden.
    const bootstrapHash = '7a3c441a297b4368e7168f53d44323873b11a160d3567f2d4695187785c22646';
    const mappings: Array<{ script: Node; match: RegExpExecArray }> = [];
    for (const script of nodes) {
      if (tag(script) !== 'script' || attr(script, 'src') || hasAttr(script, 'type')) continue;
      const code = plain(script);
      if (code.length > 8192) continue;
      const match = /^([\s\S]+;)\$RC\("B:(\d{1,3})","S:\2"\);?$/.exec(code);
      if (match && createHash('sha256').update(match[1]).digest('hex') === bootstrapHash) mappings.push({ script, match });
    }
    // Exactly one known content boundary, all or nothing. A second invocation
    // cannot consume another batch after earlier source nodes have been moved.
    for (const { script, match } of mappings.length === 1 ? mappings : []) {
      if (explicitlyHidden(script) || protectedArticleScope(script) || !('parentNode' in script) || !script.parentNode || !visibleAncestors(script.parentNode)) continue;
      const target = ids.get('B:' + match[2]);
      const source = ids.get('S:' + match[2]);
      if (!target || !source || tag(target) !== 'template' || tag(source) !== 'div'
        || !('parentNode' in target) || !target.parentNode || !('parentNode' in source) || !source.parentNode
        || tag(source.parentNode) !== 'body' || !hasAttr(source, 'hidden')
        || !('attrs' in source) || source.attrs.some(a => !['hidden','id'].includes(a.name))
        || !visibleAncestors(target.parentNode) || !visibleAncestors(source.parentNode)) continue;
      let main: Node | undefined = target.parentNode;
      while (main && tag(main) !== 'main') main = 'parentNode' in main ? main.parentNode ?? undefined : undefined;
      if (!main) continue;
      const siblings = children(target.parentNode);
      const start = siblings.indexOf(target);
      const before = siblings[start - 1];
      if (!before || before.nodeName !== '#comment' || !('data' in before) || before.data !== '$?') continue;
      let end = start + 1;
      let status = false;
      while (end < siblings.length && end - start <= 8) {
        const node = siblings[end];
        if (node.nodeName === '#comment') break;
        if (node.nodeName === '#text' && !plain(node).trim()) { end++; continue; }
        if (attr(node, 'role') !== 'status' || attr(node, 'aria-busy') !== 'true') break;
        status = true;
        end++;
      }
      const closing = siblings[end];
      if (!status || !closing || closing.nodeName !== '#comment' || !('data' in closing) || closing.data !== '/$') continue;
      const size = bounded(source, 4096, nodeDepth(target.parentNode));
      if (!size || !children(source).length) continue;
      const moved = children(source).slice();
      for (const child of moved) if ('parentNode' in child) child.parentNode = target.parentNode;
      siblings.splice(start - 1, end - start + 2, ...moved);
      const sourceSiblings = children(source.parentNode);
      sourceSiblings.splice(sourceSiblings.indexOf(source), 1);
      source.childNodes = [];
      restoreCursorSkills(root, nodes, url, main, visibleAncestors);
    }
  }

}

function footnoteContainer(node: Node): boolean {
  return /^(?:doc-footnote|doc-endnotes)$/.test(attr(node, 'role'))
    || /(?:^|-)footnotes?$/.test(tag(node))
    || attr(node, 'class').split(/\s+/).some(value => /(?:^|[-_])footnotes?(?:$|[-_])/.test(value));
}

/** Move only directly referenced, visible notes into the selected container so
 * image discovery and rendering see exactly the same content. Never chase links
 * from a note. Limits are additional to the whole-document safety bounds. */
function includeReferencedFootnotes(body: Node): void {
  if (!('childNodes' in body) || !['article','section','div','td'].includes(tag(body))) return;
  let main: Node | undefined = body;
  while (main && tag(main) !== 'main' && attr(main, 'role') !== 'main') main = 'parentNode' in main ? main.parentNode ?? undefined : undefined;
  if (!main || main === body) return;
  let bodyDepth = 0;
  let root: Node = body;
  const bodyAncestors = new Set<Node>([body]);
  while ('parentNode' in root && root.parentNode) { root = root.parentNode; bodyAncestors.add(root); bodyDepth++; }
  for (let parent: Node | undefined = main; parent; parent = 'parentNode' in parent ? parent.parentNode ?? undefined : undefined) if (explicitlyHidden(parent) || isArticleExcluded(parent)) return;
  const inside = new Set<Node>();
  const references = new Set<string>();
  let includedNoteNodes = 0;
  function inspectBody(node: Node, inNote = false, excluded = false) {
    inside.add(node);
    inNote ||= footnoteContainer(node);
    if (inNote) includedNoteNodes++;
    excluded ||= isArticleExcluded(node);
    const href = attr(node, 'href');
    if (!excluded && !inNote && references.size < 32 && tag(node) === 'a' && /^#[A-Za-z][\w:.-]{0,100}$/.test(href)
      && (attr(node, 'role') === 'doc-noteref' || children(node).some(n => tag(n) === 'sup')
        || ('parentNode' in node && node.parentNode && tag(node.parentNode) === 'sup'))) references.add(href.slice(1));
    for (const child of children(node)) inspectBody(child, inNote, excluded);
  }
  inspectBody(body);
  if (!references.size) return;
  // Include hidden duplicates in this index: ambiguous IDs are never adopted.
  const targets = new Map<string, Node | null>();
  function index(node: Node) {
    const id = attr(node, 'id');
    if (references.has(id)) targets.set(id, targets.has(id) ? null : node);
    for (const child of children(node)) index(child);
  }
  index(root);
  // Count all nodes in existing notes, including excluded descendants, so a
  // second selection/reparse cannot reset the combined adoption budget.
  let remaining = Math.max(0, 2048 - includedNoteNodes);
  for (const id of references) {
    const note = targets.get(id);
    if (!note || inside.has(note) || bodyAncestors.has(note) || !['div','section','p','li','dd'].includes(tag(note)) || !('parentNode' in note) || !note.parentNode) continue;
    let semantic = false;
    let safe = true;
    let ancestor: Node | undefined = note;
    for (; ancestor && ancestor !== main; ancestor = 'parentNode' in ancestor ? ancestor.parentNode ?? undefined : undefined) {
      if (explicitlyHidden(ancestor) || isArticleExcluded(ancestor) || attr(ancestor, 'data-route')
        || ['nav','header','footer','aside','article','form','dialog'].includes(tag(ancestor))) { safe = false; break; }
      semantic ||= footnoteContainer(ancestor);
    }
    if (!safe || !semantic || ancestor !== main) continue;
    const pending: Array<{ node: Node; depth: number }> = [{ node: note, depth: 0 }];
    let size = 0;
    while (pending.length) {
      const current = pending.pop()!;
      if (++size > remaining || current.depth > 32 || bodyDepth + 1 + current.depth > ARTICLE_MAX_DEPTH || tag(current.node) === 'h1') { safe = false; break; }
      for (const child of children(current.node)) pending.push({ node: child, depth: current.depth + 1 });
    }
    if (!safe) continue;
    remaining -= size;
    const siblings = children(note.parentNode);
    siblings.splice(siblings.indexOf(note), 1);
    // Preserve note semantics after moving it out of its original container.
    // This also prevents a later selection/reparse from following its links.
    const element = note as Element;
    element.attrs = element.attrs.filter(a => a.name !== 'role');
    element.attrs.push({ name: 'role', value: 'doc-footnote' });
    element.parentNode = body as Element;
    body.childNodes.push(element);
  }
}

/** Independent of image URLs/IDs; adopts bounded, referenced footnotes before
 * image discovery. Callers enforce 2 MiB / 100k nodes / 128 depth beforehand. */
export function selectArticleBody(root: Node, sourceUrl: string): Node | undefined {
  restoreStaticArticleContent(root, sourceUrl);
  const body = selectPrimaryArticleBody(root, sourceUrl);
  if (body && isLandianStoryUrl(sourceUrl)) {
    // Generic selection can include siblings that the former story-only
    // boundary excluded. Preserve refusal of protected/route content across
    // that selected boundary, including hidden descendants and all ancestors.
    // The exact advertisement was already removed with its paired scan skip.
    const unsafe = (node: Node) => protectedArticleScope(node) || hasAttr(node, 'inert') || hasAttr(node, 'data-route');
    for (let node: Node | undefined = body; node; node = 'parentNode' in node ? node.parentNode ?? undefined : undefined) {
      if (unsafe(node)) return undefined;
    }
    const pending: Node[] = [body];
    let checked = 0;
    while (pending.length) {
      const node = pending.pop()!;
      if (++checked > ARTICLE_MAX_NODES || unsafe(node)) return undefined;
      for (const child of children(node)) pending.push(child);
    }
    // This publisher boundary never adopts external referenced footnotes.
  } else if (body) includeReferencedFootnotes(body);
  return body;
}

function isLandianStoryUrl(sourceUrl: string): boolean {
  try {
    const url = new URL(sourceUrl);
    return url.origin === 'https://www.landian.news' && /^\/archives\/[1-9][0-9]*\.html$/.test(url.pathname)
      && !url.hash && [...url.searchParams.keys()].every(key => ['utm_source','utm_medium','utm_campaign','utm_content','utm_term'].includes(key));
  } catch { return false; }
}

function selectPrimaryArticleBody(root: Node, sourceUrl: string): Node | undefined {
  const nodes: Node[] = [];
  const stats = new Map<Node, Stats>();
  function visit(node: Node): Stats {
    const value = empty();
    if (isArticleExcluded(node)) { stats.set(node, value); return value; }
    nodes.push(node);
    if (node.nodeName === '#text') value.chars = (node as DefaultTreeAdapterMap['textNode']).value.trim().length;
    for (const child of children(node)) {
      const sub = visit(child);
      for (const key of ['chars', 'prose', 'paragraphs', 'headings', 'code'] as const) value[key] += sub[key];
    }
    const t = tag(node);
    if (t === 'p') { value.prose += value.chars; value.paragraphs++; }
    if (/^h[1-6]$/.test(t)) value.headings++;
    if (t === 'pre') { value.prose += value.chars; value.code++; }
    stats.set(node, value);
    return value;
  }
  visit(root);
  const get = (node: Node) => stats.get(node) ?? empty();
  const within = (node: Node, ancestor: Node): boolean => {
    for (let parent: Node | undefined = node; parent; parent = 'parentNode' in parent ? parent.parentNode ?? undefined : undefined) if (parent === ancestor) return true;
    return false;
  };
  const useful = (node: Node) => get(node).chars > 0;
  const bySize = (a: Node, b: Node) => get(b).chars - get(a).chars;

  // Static multi-route applications can ship every page in one main. The URL
  // identifies the requested route; never concatenate unrelated hidden pages.
  const routes = nodes.filter(n => ['div', 'section', 'main', 'article'].includes(tag(n))
    && attr(n, 'data-route').startsWith('/') && (get(n).headings || get(n).paragraphs));
  if (routes.length > 1 && !isLandianStoryUrl(sourceUrl)) {
    try {
      const url = new URL(sourceUrl);
      const route = routes.filter(n => {
        const target = new URL(attr(n, 'data-route'), url);
        return target.origin === url.origin && target.pathname.replace(/\/$/, '') === url.pathname.replace(/\/$/, '');
      });
      if (route.length === 1 && useful(route[0])) return route[0];
      // An app with distinct routes but no unique matching page is not a body.
      if (routes.some(n => get(n).headings || get(n).paragraphs)) return undefined;
    } catch { return undefined; }
  }

  const mains = nodes.filter(n => (tag(n) === 'main' || attr(n, 'role') === 'main') && useful(n)).sort(bySize);
  const main = mains[0];
  const scope = main ?? nodes.find(n => tag(n) === 'body') ?? root;
  const scoped = nodes.filter(n => within(n, scope));
  const scopeStats = get(scope);
  // Keep this publisher's established identity and protected-content refusals.
  // A valid public story continues into generic body selection; the exact ad
  // removal remains paired with its safety-scan exclusion below.
  try {
    const url = new URL(sourceUrl);
    if (isLandianStoryUrl(sourceUrl)) {
      const canonical = nodes.filter(n => tag(n) === 'link' && attr(n, 'rel') === 'canonical');
      const ogUrls = nodes.filter(n => tag(n) === 'meta' && attr(n, 'property') === 'og:url');
      const pageTitles = nodes.filter(n => tag(n) === 'meta' && attr(n, 'property') === 'og:title');
      const entries = scoped.filter(n => tag(n) === 'article' && attr(n, 'class') === 'entry module-bg module-radius');
      const publicScope = (n: Node): boolean => {
        for (let p: Node | undefined = n; p; p = 'parentNode' in p ? p.parentNode ?? undefined : undefined) {
          if (explicitlyHidden(p) || isArticleExcluded(p) || protectedArticleScope(p) || hasAttr(p, 'inert') || hasAttr(p, 'data-route')
            || hasAttr(p, 'style') || /(?:^|\s)(?:hidden|invisible|collapse)(?:\s|$)/.test(attr(p, 'class'))) return false;
        }
        return true;
      };
      if (canonical.length === 1 && attr(canonical[0], 'href') === url.origin + url.pathname
        && ogUrls.length === 1 && attr(ogUrls[0], 'content') === url.origin + url.pathname
        && pageTitles.length === 1) {
        if (entries.length !== 1) return undefined;
        const entry = entries[0];
        const headings = scoped.filter(n => tag(n) === 'h1' && within(n, entry));
        if (!publicScope(entry) || headings.some(n => !publicScope(n))) return undefined;
        const content = scoped.filter(n => tag(n) === 'div' && attr(n, 'class') === 'content-post' && within(n, entry));
        if (content.some(n => !publicScope(n))) return undefined;
        const advertisements: Node[] = content.length === 1 && 'childNodes' in content[0] ? content[0].childNodes.filter(n => tag(n) === 'p'
          && attr(n, 'class') === 'single-activity-ticker' && attr(n, 'aria-label') === '热门推荐') : [];
        // A recognized story with protected descendants must not fall back to
        // the broad main element, which could expose those same descendants.
        // The precisely identified advertisement is discarded in its entirety.
        if (content.length === 1) {
          // The generic stats walk omits hidden nodes, so inspect the raw
          // subtree instead of its already-filtered scoped node list.
          const pending: Node[] = [content[0], ...headings];
          let checked = 0;
          while (pending.length) {
            const n = pending.pop()!;
            if (++checked > 100_000) return undefined;
            if (advertisements.includes(n)) continue;
            if ((hasAttr(n, 'style') && !(tag(n) === 'div' && attr(n, 'class') === 'salong-message-content'
              && attr(n, 'style') === 'min-width:0;flex:1;font-size:16px'))
              || explicitlyHidden(n) || protectedArticleScope(n) || hasAttr(n, 'inert') || hasAttr(n, 'data-route')
              || /(?:^|\s)(?:hidden|invisible|collapse)(?:\s|$)/.test(attr(n, 'class'))) return undefined;
            if ('childNodes' in n) for (const child of n.childNodes) pending.push(child);
          }
        }
        if (headings.length === 1 && words(articleText(headings[0], true)).length >= 10
          && words(attr(pageTitles[0], 'content')).includes(words(articleText(headings[0], true)))
          && content.length === 1 && 'parentNode' in content[0] && content[0].parentNode === entry
          && publicScope(content[0]) && get(content[0]).paragraphs >= 3 && get(content[0]).prose >= 160) {
          const story = content[0];
          // This exact child is the site's labelled rotating advertisement,
          // outside the prose; do not remove other matching words or links.
          if ('childNodes' in story) story.childNodes = story.childNodes.filter(child => !(tag(child) === 'p'
            && attr(child, 'class') === 'single-activity-ticker' && attr(child, 'aria-label') === '热门推荐'));
        } else return undefined;
      }
    }
  } catch { /* Unsupported identity: keep the existing general selector. */ }
  const markdownArticles = scoped.filter(n => tag(n) === 'article' && attr(n, 'class').split(/\s+/).includes('markdown-body') && useful(n));
  // Repository READMEs often consist mainly of lists/code. Unrelated About
  // paragraphs must not outweigh this explicit complete-document boundary.
  if (markdownArticles.length === 1) return markdownArticles[0];
  const documents = scoped.filter(n => {
    const classes = attr(n, 'class').split(/\s+/);
    return attr(n, 'itemprop').split(/\s+/).includes('articleBody')
      || classes.some(c => /^(?:markdown-body|entry-content|post-content|article[-_]body|prose)$/.test(c));
  }).filter(n => useful(n) && (get(n).paragraphs || get(n).code || get(n).headings >= 2))
    .filter(n => !attr(n, 'class').split(/\s+/).includes('prose') || get(n).headings >= 2 || get(n).code > 0);
  // A document class is only a candidate. Embedded instructions/cards must not
  // replace a surrounding product page with its own substantial prose.
  const document = documents.filter(n => get(n).prose >= scopeStats.prose * .8
    && (get(n).chars >= scopeStats.chars * .55 || get(n).prose >= 100)).sort(bySize)[0];
  if (document) {
    // Article headers often hold a real subtitle/summary outside entry-content
    // or prose. Keep that semantic article boundary, not just its inner prose.
    for (let parent: Node | undefined = document; parent && within(parent, scope); parent = 'parentNode' in parent ? parent.parentNode ?? undefined : undefined) {
      if (tag(parent) === 'article') return parent;
    }
    return document;
  }

  const articles = scoped.filter(n => tag(n) === 'article' && useful(n)).sort(bySize);
  if (main) {
    const metadata = nodes.find(n => tag(n) === 'meta' && attr(n, 'property') === 'og:title');
    const titleNode = nodes.find(n => tag(n) === 'title' && 'parentNode' in n && n.parentNode && tag(n.parentNode) === 'head');
    const pageTitle = words(attr(metadata ?? root, 'content') || (titleNode ? articleText(titleNode) : ''));
    // News pages can have more comment/recommendation text than the story.
    // An explicitly expanded article with the page's actual h1 is stronger
    // evidence than a length ratio; a nested skill document/card does not qualify.
    const titledArticles = new Set<Node>();
    for (const heading of scoped) {
      if (tag(heading) !== 'h1') continue;
      const headingText = words(articleText(heading, true));
      if (headingText.length < 10 || !pageTitle.includes(headingText)) continue;
      for (let parent: Node | undefined = heading; parent && parent !== main; parent = 'parentNode' in parent ? parent.parentNode ?? undefined : undefined) {
        if (tag(parent) === 'article') titledArticles.add(parent);
      }
    }
    const expanded = articles.filter(n => titledArticles.has(n) && attr(n, 'aria-expanded') === 'true' && get(n).paragraphs >= 2);
    if (expanded.length === 1) return expanded[0];
    const dominant = articles.find(n => get(n).chars >= scopeStats.chars * .7 && get(n).prose >= scopeStats.prose * .8);
    return dominant ?? main;
  }

  // HN-style discussion introductions are substantive text, while the rest of
  // the page is a comment table. This marker does not authorize the comments.
  const introductions = scoped.filter(n => attr(n, 'class').split(/\s+/).includes('toptext') && useful(n));
  if (introductions.length === 1) return introductions[0];
  const dominant = articles.find(n => get(n).chars >= scopeStats.chars * .65);
  if (dominant) return dominant;
  // With no main/article, require actual document structure, not a login/error
  // string. Keep the smallest ancestor covering the page's substantive prose.
  if (scopeStats.chars >= 160 && (scopeStats.paragraphs >= 2 || scopeStats.headings >= 2 || (scopeStats.headings && scopeStats.code))) {
    // A marketing page can put most text in its final section. Length alone
    // must not discard earlier visible hero/features merely because they are
    // shorter. Count each content heading on its ancestors in O(nodes * depth),
    // rather than rescanning every candidate against every heading.
    const contentHeadings = scoped.filter(n => /^h[12]$/.test(tag(n)) && useful(n));
    const headingCoverage = new Map<Node, number>();
    for (const heading of contentHeadings) {
      for (let parent: Node | undefined = heading; parent; parent = 'parentNode' in parent ? parent.parentNode ?? undefined : undefined) {
        headingCoverage.set(parent, (headingCoverage.get(parent) ?? 0) + 1);
        if (parent === scope) break;
      }
    }
    const candidates = scoped.filter(n => ['div', 'section', 'body'].includes(tag(n))
      && get(n).chars >= scopeStats.chars * .8 && get(n).prose >= scopeStats.prose * .85 && get(n).headings >= Math.min(scopeStats.headings, 1)
      && (headingCoverage.get(n) ?? 0) === contentHeadings.length);
    return candidates.sort((a, b) => get(a).chars - get(b).chars)[0] ?? scope;
  }
  return articles.length === 1 ? articles[0] : undefined;
}

/** Visible text for titles/body evidence. SVG decoration and controls cannot
 * make an otherwise empty login/control shell qualify as an article. */
export function articleText(node: Node, omitControls = false): string {
  if (isArticleExcluded(node) || tag(node) === 'svg' || (omitControls && tag(node) === 'button')) return '';
  if (tag(node) === 'br') return ' ';
  if (node.nodeName === '#text') return (node as DefaultTreeAdapterMap['textNode']).value;
  const value = children(node).map(n => articleText(n, omitControls)).join('');
  return blocks.has(tag(node)) || attr(node, 'class').split(/\s+/).includes('block') || /(?:^|;)\s*display\s*:\s*block\s*(?:;|$)/i.test(attr(node, 'style')) ? value + ' ' : value;
}

export function selectArticleTitle(root: Node, body: Node): { title: string; heading?: Node } {
  const visible: Node[] = [];
  function visit(node: Node) {
    if (isArticleExcluded(node)) return;
    visible.push(node);
    for (const child of children(node)) visit(child);
  }
  visit(root);
  const pageTitle = articleText(visible.find(n => tag(n) === 'title') ?? root).trim().slice(0, 300);
  const metadata = visible.find(n => tag(n) === 'meta' && attr(n, 'property') === 'og:title');
  const reference = attr(metadata ?? root, 'content').trim() || pageTitle;
  const normalized = words(reference);
  const inside = new Set<Node>();
  function collect(node: Node) { if (isArticleExcluded(node)) return; inside.add(node); for (const child of children(node)) collect(child); }
  collect(body);
  const headings = visible.filter(n => /^h[12]$/.test(tag(n)) && articleText(n, true).trim());
  const leading = headings.find(n => {
    if (!inside.has(n)) return false;
    for (let parent: Node | undefined = n; parent; parent = 'parentNode' in parent ? parent.parentNode ?? undefined : undefined) {
      if (['nav','aside','footer','button'].includes(tag(parent))) return false;
    }
    return true;
  });
  let titleScope = body;
  for (let parent: Node | undefined = leading; parent && parent !== body; parent = 'parentNode' in parent ? parent.parentNode ?? undefined : undefined) {
    if (['section','article','main'].includes(tag(parent))) { titleScope = parent; break; }
  }
  const titleScopeStart = visible.indexOf(titleScope);
  let prefixChars = 0;
  for (const node of visible.slice(Math.max(0, titleScopeStart))) {
    if (node === leading) break;
    if (inside.has(node) && node.nodeName === '#text') prefixChars += plain(node).trim().length;
  }
  // Restrict off-body candidates to a matching page title. This recovers titles
  // just above article wrappers without picking an unrelated sidebar heading.
  const scored = headings.map(heading => {
    const title = (attr(heading, 'aria-label') || articleText(heading, true)).replace(/\s+/g, ' ').trim().replace(/^Title:\s*/i, '');
    const key = words(title);
    const match = !!key && (key === normalized || (key.length >= 4 && (` ${normalized} `).includes(` ${key} `)));
    const score = (match ? 100 + Math.min(key.length, 100) / 100 : 0) + (inside.has(heading) ? 10 : 0)
      + (/(?:^|\s)(?:title|[^\s]*[-_]title)(?:\s|$)/.test(attr(heading, 'class')) ? 2 : 0);
    return { heading, title, score, match };
  }).filter(n => (n.match && (tag(n.heading) === 'h1' || n.heading === leading))
    || (tag(n.heading) === 'h1' && n.heading === leading && prefixChars <= 160))
    .sort((a, b) => b.score - a.score);
  if (scored.length) return { title: scored[0].title.slice(0, 300), heading: scored[0].heading };
  return { title: reference || 'Untitled' };
}

export class ArticleParseError extends Error {
  readonly code: 'NO_BODY' | 'TOO_LARGE' | 'TOO_COMPLEX' | 'LONG_SEGMENT';
  constructor(code: ArticleParseError['code'], message: string) { super(message); this.code = code; this.name = 'ArticleParseError'; }
}
export function parseArticle(html: string, sourceUrl: string, images?: ArticleImages, bodyPath?: readonly number[]): ArticleDocument {
  if (Buffer.byteLength(html)>2*1024*1024) throw new ArticleParseError('TOO_LARGE','网页过大，暂不支持');
  const root=parse(html);
  // Bound recursive rendering independently of translation's confirmation threshold.
  const pending: Array<{ node: Node; depth: number }> = [{ node: root, depth: 0 }];
  let nodes = 0;
  while (pending.length) {
    const { node, depth } = pending.pop()!;
    if (++nodes > ARTICLE_MAX_NODES || depth > ARTICLE_MAX_DEPTH) throw new ArticleParseError('TOO_COMPLEX','网页结构过于复杂，暂不支持');
    for (const child of children(node)) pending.push({ node: child, depth: depth + 1 });
  }
  let article: Node | undefined;
  if (bodyPath !== undefined) {
    // Internal prepareSource handoff only. No source HTML attribute can set it.
    if (!Array.isArray(bodyPath) || bodyPath.length > ARTICLE_MAX_DEPTH) throw new ArticleParseError('NO_BODY','未找到可安全读取的文章正文');
    article = root;
    for (const index of bodyPath) {
      if (!Number.isSafeInteger(index) || index < 0 || isArticleExcluded(article)) { article = undefined; break; }
      article = children(article)[index];
      if (!article) break;
    }
    if (article && (!['body','main','article','section','div','td'].includes(tag(article)) || isArticleExcluded(article))) article = undefined;
  } else article=selectArticleBody(root,sourceUrl);
  if (!article) throw new ArticleParseError('NO_BODY','未找到可安全读取的文章正文');
  // A trusted bodyPath was selected and prepared already; do not adopt more
  // notes after media preparation may have changed their node budgets.
  const { title, heading }=selectArticleTitle(root,article);
  // A heading plus control labels is still an empty application/login shell.
  function bodyText(n: Node): string { return n===heading || isArticleExcluded(n) || tag(n)==='button' ? '' : n.nodeName==='#text' ? plain(n) : children(n).map(bodyText).join(''); }
  if (!bodyText(article).trim()) throw new ArticleParseError('NO_BODY','文章结构超出安全支持范围');
  const anchors = new Set<string>();
  function collectAnchors(n: Node) { if(isArticleExcluded(n))return; const id=attr(n,'id');if(/^[A-Za-z][\w:.-]{0,100}$/.test(id))anchors.add(id);for(const c of children(n))collectAnchors(c); }
  collectAnchors(article);
  const segments:ArticleSegment[]=[];
  function outer(n: Node, inner: string): string {
    const originalTag=tag(n); if (!allowed.has(originalTag)) return inner;
    const t=originalTag==='h1'?'h2':originalTag;
    let attrs='';
    const id=attr(n,'id'); if (/^[A-Za-z][\w:.-]{0,100}$/.test(id)) attrs+=` id="article-${escapeHtml(id)}"`;
    if (t==='a') { const h=attr(n,'href').trim(); let href=''; if(h.startsWith('#') && /^#[A-Za-z][\w:.-]{0,100}$/.test(h)){const id=h.slice(1);const target=anchors.has(id)?id:anchors.has('user-content-'+id)?'user-content-'+id:id;href='#article-'+target;}else if(h)href=webUrl(h,sourceUrl); if(href)attrs+=` href="${escapeHtml(href)}"${href.startsWith('#')?'':' target="_blank" rel="noopener noreferrer"'}`; }
    if (['td','th'].includes(t)) for(const k of ['colspan','rowspan']) { const value=attr(n,k);if(/^[1-9]\d?$/.test(value))attrs+=` ${k}="${value}"`; }
    if (t==='ol' && /^\d{1,5}$/.test(attr(n,'start'))) attrs+=` start="${attr(n,'start')}"`;
    if(t==='br'||t==='hr')return `<${t}>`;
    const result=`<${t}${attrs}>${inner}</${t}>`;
    return t==='table'?`<div class="article-table-scroll">${result}</div>`:result;
  }
  function render(n: Node, allowSegments=true): string {
    if(n.nodeName==='#text'){const text=plain(n);if(allowSegments&&text.trim()){const id=`s${segments.length}`;segments.push({id,text:text.replace(/⟦SILK_/g,'⟦SOURCE_SILK_'),tokens:{}});return `<!--SILK_SEGMENT:${id}-->`;}return escapeHtml(text);}
    const t=tag(n);if(!t)return '';if(isArticleExcluded(n))return '';
    if(n===heading){const id=attr(n,'id');return anchors.has(id)?`<span id="article-${escapeHtml(id)}"></span>`:'';}
    if(t==='svg')return svgImage(n);
    if(t==='pre')return `<pre><code>${escapeHtml(codeText(n))}</code></pre>`;
    if(t==='img' && images) {
      const id=attr(n,'data-silk-image');
      if (!/^i\d{1,3}$/.test(id) || !Object.hasOwn(images,id)) return '<span>图片暂不可用，请在原站查看</span>';
      const size=imageSizeAttributes(n);
      return `<img data-article-image-src="/api/articles/__SILK_ARTICLE_ID__/images/${id}" alt="${escapeHtml(attr(n,'alt').slice(0,1000))}"${size} loading="lazy" decoding="async" referrerpolicy="no-referrer">`;
    }
    if(t==='img'){const src=webUrl(attr(n,'src'),sourceUrl,true);return src?`<img src="${escapeHtml(src)}" alt="${escapeHtml(attr(n,'alt'))}"${imageSizeAttributes(n)} loading="lazy" referrerpolicy="no-referrer">`:'';}
    if(t==='video'){const poster=webUrl(attr(n,'poster'),sourceUrl,true);return poster?`<a href="${escapeHtml(sourceUrl)}" target="_blank" rel="noopener noreferrer"><img src="${escapeHtml(poster)}" alt="视频预览，点击在原站播放" loading="lazy" referrerpolicy="no-referrer"></a>`:'';}
    if (allowSegments && segmentTags.has(t) && !hasBlock(n) && plain(n).trim()) {
      const tokens:Record<string,string>={};
      function token(value: string): string { const key=`⟦SILK_${Object.keys(tokens).length}⟧`;tokens[key]=value;return key; }
      function inline(c: Node): string {
        if(c.nodeName==='#text')return plain(c).replace(/⟦SILK_/g,'⟦SOURCE_SILK_');
        const ct=tag(c);if(isArticleExcluded(c))return '';
        if(['code','kbd','samp','svg','img','br'].includes(ct))return token(render(c,false));
        const body=children(c).map(inline).join('');
        if(!allowed.has(ct))return body;
        const full=outer(c,'');const boundary=full.indexOf('>')+1;return token(full.slice(0,boundary))+body+token(full.slice(boundary));
      }
      const text=children(n).map(inline).join('');
      // Controls and hidden inline content can be the only text before sanitization.
      // Do not create an empty translation segment after those nodes are dropped.
      if (!text.trim()) return outer(n, '');
      if(text.length>12000)throw new ArticleParseError('LONG_SEGMENT','单段正文过长，暂不支持');
      const id=`s${segments.length}`;segments.push({id,text,tokens});return outer(n,`<!--SILK_SEGMENT:${id}-->`);
    }
    return outer(n,children(n).map(c=>render(c,allowSegments)).join(''));
  }
  const template=children(article).map(c=>render(c)).join('');
  if(!segments.length)throw new ArticleParseError('NO_BODY','文章结构超出安全支持范围');
  if(segments.length>ARTICLE_MAX_SEGMENTS)throw new ArticleParseError('TOO_COMPLEX','文章结构超出安全支持范围');
  segments.unshift({id:'title',text:title,tokens:{}});
  const document={title,sourceUrl,sourceHash:createHash('sha256').update(html).digest('hex'),template,segments,originalHtml:'',...(images ? {images} : {})};
  document.originalHtml=renderArticle(document,Object.fromEntries(segments.map(s=>[s.id,s.text]))).html;
  return document;
}
export function restoreSegment(segment: ArticleSegment, value: string): string {
  const expected=segment.text.match(/⟦SILK_\d+⟧/g)??[];
  const actual=value.match(/⟦SILK_\d+⟧/g)??[];
  if(JSON.stringify(expected)!==JSON.stringify(actual))throw new Error('译文结构校验失败，请重试');
  return value.split(/(⟦SILK_\d+⟧)/g).map(part=>Object.hasOwn(segment.tokens,part)?segment.tokens[part]:escapeHtml(part)).join('');
}
export function renderArticle(document: ArticleDocument, translations: Record<string,string>): {title:string;html:string} {
  let html=document.template;
  for(const s of document.segments){const text=translations[s.id];if(typeof text!=='string'||!text.trim())throw new Error('译文不完整，请重试');if(s.id!=='title')html=html.replace(`<!--SILK_SEGMENT:${s.id}-->`,()=>restoreSegment(s,text));}
  return {title:translations.title,html};
}

/** Bind only generated image src attributes, never arbitrary text or links. */
export function bindArticleImages(html: string, articleId: number): string {
  if (!Number.isSafeInteger(articleId) || articleId < 1) throw new Error('Invalid article ID');
  return html.replace(/data-article-image-src="\/api\/articles\/__SILK_ARTICLE_ID__\/images\/(i\d{1,3})"/g, `data-article-image-src="/api/articles/${articleId}/images/$1"`);
}
