import {recordApiPostFailure} from './x-api-post-retry.js';
import {blockedAuthorsSql, xAuthorPostsSql, authorDirectory, authorPage, authorFallback, recordPostAuthor, xIdentity, xSubscriptionIdentity, validUserId} from './x-authors.js';
import {machines,instanceRow,enabled as instanceEnabled,ownsLease,coolingReason,mayFetch,restartAuthorSource,onApiMessage,instanceRoutes,chooseInstance,socketIdentity,type Machine} from './collector-instances.js';
import { collectorPolicy } from './collector-lifecycle.js';
import { collectionInterval } from '../shared/collector-setup.js';
import {bindingRoutes,callbackPage} from './x-api-binding.js';
import {applyGate,createApiSchedule,stopApiSource,expireApiRuns} from './x-api-schedule.js';
import { enqueueYouTube,expireReaderJobs,historyStatus } from './youtube-reader.js';
import { type Job as SearchJob, type SearchHit, SearchError, XSearchJobs } from './x-search.js';
import { chatGPTAuthFile, isChatGPTCompaction } from './chatgpt-responses.js';
import { isPublicShortLink, resolvePublicShortLink } from './article-fetch.js';
import { attachQuoteTranslations } from './quote-translations.js';
import { createArticleRefreshJobs, articleRefreshTask, ArticleRefreshError, articleOrigin, isXArticleLink } from './article-refresh-jobs.js';
import { mergeArticleImages, normalizeArticleImages, normalizeCapturedArticle, type CapturedArticleImage } from './x-article-capture.js';
import { createArticleImageService } from './article-images.js';
import { ArticleReaderTranslationService, articleReaderTranslationErrorResponse, readArticleTranslationBody } from './article-reader-translation.js';
import { translateBatch } from './article-translation.js';
import { ArticlePreviewError, articlePreviewErrorResponse, createArticlePreviewService } from './article-preview.js';
import { createXArticlePreviewService, XArticlePreviewError } from './x-article-preview.js';
import { getTranslationLanguage } from './language-settings.js';
import { hasTargetScript, maxTranslationChars, saveTranslation, translationBatchSize, translationView, withoutTranslationNotice } from './post-translation.js';
import { createPostAiModel } from './post-ai-model.js';
import { configuredPostCategories, postFallback, savePostCategories, sourceFallback } from './post-categories.js';
import { createPostAiWorker } from './post-ai-worker.js';
import { createBackgroundModelSlot } from './background-model-slot.js';
import { readerRequestAllowed } from './request-security.js';
import { serve } from '@hono/node-server';
import { serveStatic } from '@hono/node-server/serve-static';
import { upgradeWebSocket } from '@hono/node-server';
import { Hono, type HonoRequest } from 'hono';
import { bodyLimit } from 'hono/body-limit';
import { isXVideoQuality } from '../shared/x-video-quality.js';
import { podcastImageUrl, podcastIdFromKey, podcastIdPattern, podcastMinimumScore, podcastPrefix, type PodcastNote } from '../shared/xiaoyuzhou.js';
import { platforms } from './platform-collectors.js';
import { youtubeAvatarImageUrl, youtubeSourceAvatarPath } from './youtube-sources.js';
import { youtubeAuthorChannel, youtubeAuthorRef, youtubeManualSourceId, isYouTubePost, youtubePostPrefix, youtubeVideoId } from '../shared/youtube.js';
import { streamSSE } from 'hono/streaming';
import { createHash } from 'node:crypto';
import { mkdirSync, readFileSync } from 'node:fs';
import { readReleaseVersion } from './release-version.js';
import { mkdir, readFile, rename, rm, unlink, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { WebSocketServer } from 'ws';
import { recommendationMigrationStatus } from './recommendation-migration.js';
import { db, dbFile, immediate, maintenanceMode, maintenanceActive } from './db.js';
import { canRequestTranslation, isTranslationCandidate, isTranslationLanguage, normalizeLanguage, translationLanguages, translationSkipReasons, xPostLanguage } from '../shared/translation.js';
import { appendAiSearchLinks, buildExplainPrompt, formatAiPostContext, normalizeAiPrompt, runServerModelExplain, type AiCompactionCheckpoint, type AiHistoryMessage } from './llm.js';
import { aggregateMemberFilterPlan, getAggregate, getAggregates, getAggregateSnapshot, aggregateReadScope, aggregateMatchingCounts, aggregateCountsByKey, aggregateGroupQualityScores, isXPostId, matchingMembers, markAggregateRead, quotedXPostIdOf, rememberFollowUp, upgradeAggregateHeader, writeQuotedXPostId, type AggregateMemberFilters } from './aggregate.js';
import { discussionPage } from './discussion-detail.js';
import { refreshReaderTrees } from './reader-tree-index.js';
import { parseContentFilter, contentFlags, contentFilterParams, type PostPlatform } from '../shared/reader-content-filter.js';
import { recordCompletedDialogue, rememberReadableArticle, syncPostContent } from './reader-content-state.js';
import { videoPredicate } from './post-media.js';
import { contentFilter, contentIndex, queryTimeline, TimelineQueryError, encodeMemberCursor, decodeMemberCursor, summaryContext, decodeSummaryContext } from './timeline-query.js';
import { postSelect } from './post-select.js';
import { createRunMetricsService } from './run-metrics.js';
import { createTimelineSummaryService } from './timeline-summary.js';
import { createTimelineRootDiscovery, missingPostReferences } from './timeline-root-discovery.js';
import { resolveBroadcastUrl, shortLinksFromText } from './x-broadcast.js';
import { normalizeTopicFilter, timelineFilterPlan } from './topic-filters.js';
import { searchIndexPending } from './reader-search-index.js';
import { shortKeyword } from '../shared/reader-search.js';
import { createReaderSearch } from './reader-search.js';
import { suggestAuthors } from './search-timeline.js';
import { retireTopicCompactions } from './topic-compaction.js';
import { mediaFileResponse, mediaResponse } from './media-http-cache.js';
import { diagnosticAction, diagnosticCounts, diagnosticPhase, diagnosticRequest, startPerfDiagnostics } from './perf-diagnostics.js';

import { installModelSettings } from './model-settings.js';
import { isService } from '../shared/ai-models.js';
import type { AiCitation } from '../shared/ai-citations.js';
import { installSetup, mayCollect, setupRequired, models } from './onboarding.js';
if (!chatGPTAuthFile()) process.env.SILK_CHATGPT_AUTH_FILE = path.join(path.dirname(dbFile),'chatgpt','session.json');
const postAiModel = createPostAiModel({models});
const backgroundModelSlot = createBackgroundModelSlot();
const runMetrics = createRunMetricsService(dbFile);
const timelineSummaries = createTimelineSummaryService(dbFile);
const readerSearch = createReaderSearch(dbFile,{backfill: !maintenanceMode && searchIndexPending(db)});

type SocketClient=Machine;
type Observation = {
  authorId?:string|null;
  xPostId?: string | null;
  sourceUrl?: string | null;
  authorName?: string | null;
  authorHandle?: string | null;
  authorAvatarUrl?: string | null;
  sourceLanguage?: string | null;
  publishedAt?: string | null;
  bodyText?: string;
  articleText?: string | null;
  articleImages?: unknown;
  articleTruncated?: boolean;
  articleOriginalLength?: number;
  quoteText?: string | null;
  quotePost?: QuotePostInput | null;
  repostPost?: (QuotePostInput & { isReply?: boolean; replyToXPostId?: string | null; replyCount?: number }) | null;
  mediaUrls?: string[];
  mediaItems?: MediaItem[];
  links?: ExternalLink[];
  promoted?: boolean;
  replyCount?: number;
  isReply?: boolean;
  isRepost?: boolean;
  rawText?: string;
  extractionMethod?: string;
  parentXPostId?: string | null;
  replyToXPostId?: string | null;
};

type MediaItem = { type?: string | null; url?: string | null; hlsUrl?: string | null; posterUrl?: string | null; durationMs?: number | null };
type StoredMedia = { type: 'image' | 'video'; url: string; hlsUrl?: string | null; posterUrl?: string | null; durationMs?: number | null };

type QuotePostInput = {
  authorId?:string|null;
  xPostId?: string | null;
  sourceUrl?: string | null;
  authorName?: string | null;
  authorHandle?: string | null;
  authorAvatarUrl?: string | null;
  sourceLanguage?: string | null;
  publishedAt?: string | null;
  text?: string | null;
  articleText?: string | null;
  articleImages?: unknown;
  articleTruncated?: boolean;
  articleOriginalLength?: number;
  mediaItems?: MediaItem[];
  links?: ExternalLink[];
};

type ExternalLink = {
  shortUrl?: string | null;
  url?: string | null;
  displayUrl?: string | null;
  domain?: string | null;
  title?: string | null;
  description?: string | null;
  imageUrl?: string | null;
  cardType?: string | null;
};

type StoredLink = {
  shortUrl?: string | null;
  url: string;
  displayUrl: string | null;
  domain: string;
  title: string | null;
  description: string | null;
  imageUrl: string | null;
  cardType: string | null;
};

type StoredBody = { contextCollectorInstanceId?: number; text?: string; articleText?: string; articleImages?: CapturedArticleImage[]; articleTruncated?: boolean; articleOriginalLength?: number; truncated?: boolean; originalLength?: number; links?: StoredLink[] };
type StoredQuotePost = {
  authorId?:string;
  xPostId: string | null;
  sourceUrl: string | null;
  authorName: string | null;
  authorHandle: string | null;
  authorAvatarUrl: string | null;
  sourceLanguage: string | null;
  publishedAt: string | null;
  text: string;
  articleText?: string;
  articleImages?: CapturedArticleImage[];
  articleTruncated?: boolean;
  articleOriginalLength?: number;
  truncated: boolean;
  originalLength: number;
  mediaItems: StoredMedia[];
  links: StoredLink[];
};

const app = new Hono();
const sourceAvatarPath = /^\/api\/(?:podcast|youtube)-sources\/[1-9]\d*\/avatar$/;
app.use('/api/*',async(c,next)=>{
  const allowed=['/api/health','/api/version','/api/timeline-entries','/api/posts','/api/sources'];
  if(maintenanceActive()&&(!['GET','HEAD'].includes(c.req.method)||!allowed.includes(c.req.path))){c.header('Retry-After','60');return c.json({error:'正在维护，请稍后重试',code:'SILK_MAINTENANCE'},503);}
  await next();
});
app.use('/api/*',async(c,next)=>diagnosticRequest(c.req.path,c.req.method,async(id)=>{if(id)c.header('X-Silk-Diagnostic-Id',id);await next();},()=>c.res.status));
app.use('*',async(c,next)=>{await next();c.header('Referrer-Policy','no-referrer');});
app.use('/api/*', async(c,next)=>{
  const route=c.req.path;
  const mediaRead=['GET','HEAD'].includes(c.req.method)&&(sourceAvatarPath.test(route)||/^\/api\/(?:posts\/\d+|aggregate-posts\/\d+)\/(?:avatar|podcast-image\/\d+|media\/\d+(?:\/poster)?|(?:quote|repost)\/(?:avatar|media\/\d+)|(?:(?:body|quote|repost)\/)?links\/\d+\/image)$/.test(route));
  if(route!=='/api/health'&&route!=='/api/version'&&route!=='/api/v1/collector'&&route!=='/api/v1/collector/control'&&!readerRequestAllowed(c.req.raw,!mediaRead))
    return c.json({error:'请求来源无效，请刷新页面后重试',code:'READER_REQUEST_REJECTED'},403);
  await next();
});
installSetup(app,()=>{bumpSettingsRevision();broadcastSettings()});
installModelSettings(app,models,()=>postAiWorker.wake());

let activeAiExplain:{postId:number;requestId:string;abort:AbortController;assistantMessageId:number;answer:string}|null=null;
const serverInstanceId = crypto.randomUUID();
const clients = machines;
const collectorToken = ''
const platform = platforms(app,collectorToken,()=>postAiModel.status().configured)
function expireYouTubeCache() {
  if(!maintenanceActive())try{platform.expire();}catch(error){console.error('YouTube cache expiration failed',error);}
}
expireYouTubeCache();
const youtubeExpiryTimer=setInterval(expireYouTubeCache,30*60_000);
youtubeExpiryTimer.unref();
const youtubeBodyLimit=bodyLimit({maxSize:4*1024*1024});

const host = process.env.SERVER_HOST || '127.0.0.1';
const port = Number(process.env.SERVER_PORT || 3000);
const leaseTtlMs = 30_000;
const allowedMediaCacheLimitsMb = new Set([256, 512, 1024, 2048, 4096, 8192]);
const lunaSpamTypes = new Set(['emotion', 'gossip', 'conflict', 'low_value', 'adult', 'promotion', 'spam', 'other']);
const listPattern = /^https:\/\/(?:www\.)?x\.com\/i\/lists\/(\d+)(?:[/?#].*)?$/;
const mediaCacheDir = path.resolve(process.env.SILK_READER_MEDIA_CACHE_PATH || path.join(path.dirname(dbFile), 'media-cache'));
const mediaHosts = new Set(['pbs.twimg.com', 'video.twimg.com']);
const mediaPathPattern = /^\/(?:media|profile_images|card_img|ext_tw_video|ext_tw_video_thumb|tweet_video|tweet_video_thumb|amplify_video|amplify_video_thumb)\//;
const maxMediaBytes = 15 * 1024 * 1024;
const automaticOriginalRetryMs = 10 * 60_000;
const maxPostTextChars = 16_384;
const maxUrlChars = 2_048;
const maxAuthorNameChars = 200;
const maxHandleChars = 100;
const maxLinks = 4;
const maxLinksJsonChars = 12_000;
const maxAiStoredMessages = 100;
const maxAiStoredAnswerChars = 50_000;
const broadcastCache = new Map<number, { url: string | null; expiresAt: number }>();
mkdirSync(mediaCacheDir, { recursive: true });

const nowIso = () => new Date().toISOString();
const asInt = (value: unknown) => typeof value === 'number' && Number.isInteger(value) ? value : null;
const json = <T>(value: string | null | undefined, fallback: T): T => {
  try { return JSON.parse(value ?? '') as T; } catch { return fallback; }
};
const unicodeLength = (value: string) => [...value].length;
const decodeHtmlEntities = (value: unknown) => {
  const text=String(value??'');if(!text.includes('&'))return text;const named:Record<string,string>={amp:'&',lt:'<',gt:'>',quot:'"',apos:"'"};
  return text.replace(/&(?:#(\d+)|#x([\da-f]+)|(amp|lt|gt|quot|apos));/gi,(match,decimal,hex,name)=>{const code=decimal?Number(decimal):hex?Number.parseInt(hex,16):null;if(code!==null)return Number.isInteger(code)&&code>0&&code<=0x10ffff&&!(code>=0xd800&&code<=0xdfff)?String.fromCodePoint(code):match;return named[String(name).toLowerCase()]||match;});
};
const truncateUnicode = (value: unknown, maximum: number) => {
  if (typeof value !== 'string') return { value: '', originalLength: 0, truncated: false };
  const characters = [...value];
  return { value: characters.length > maximum ? characters.slice(0, maximum).join('') : value, originalLength: characters.length, truncated: characters.length > maximum };
};
const optionalText = (value: unknown, maximum: number) => {
  if (typeof value !== 'string' || !value.trim()) return null;
  return truncateUnicode(value, maximum).value;
};

function safeWebUrl(value: unknown) {
  const raw = optionalText(value, maxUrlChars);
  if (!raw) return null;
  try {
    const url = new URL(raw);
    if (!['http:', 'https:'].includes(url.protocol) || url.username || url.password) return null;
    return url.toString();
  } catch {
    return null;
  }
}

function normalizeLinks(value: unknown) {
  const links: StoredLink[] = [];
  let truncated = false;
  const input = Array.isArray(value) ? value : [];
  for (const raw of input) {
    if (links.length >= maxLinks) { truncated = true; break; }
    if (!raw || typeof raw !== 'object') continue;
    const item = raw as ExternalLink;
    const url = safeWebUrl(item.url);
    if (!url || links.some((link) => link.url === url)) continue;
    const parsed = new URL(url);
    const link: StoredLink = {
      url,
      ...(typeof item.shortUrl === 'string' && isPublicShortLink(item.shortUrl) ? {shortUrl:item.shortUrl} : {}),
      displayUrl: optionalText(item.displayUrl, 256),
      domain: parsed.hostname.toLowerCase().replace(/^www\./, ''),
      title: optionalText(item.title, 300),
      description: optionalText(item.description, 1_000),
      imageUrl: safeWebUrl(item.imageUrl),
      cardType: optionalText(item.cardType, 64),
    };
    const candidate = [...links, link];
    if (unicodeLength(JSON.stringify(candidate)) > maxLinksJsonChars) { truncated = true; break; }
    links.push(link);
    const fields = [item.url, item.displayUrl, item.title, item.description, item.imageUrl, item.cardType];
    const limits = [maxUrlChars, 256, 300, 1_000, maxUrlChars, 64];
    if (fields.some((field, index) => typeof field === 'string' && unicodeLength(field) > limits[index])) truncated = true;
  }
  return { links, truncated };
}

function normalizeMediaItems(value: unknown, legacyUrls: unknown) {
  const result: StoredMedia[] = [];
  const input = Array.isArray(value) && value.length ? value : (Array.isArray(legacyUrls) ? legacyUrls.map((url) => ({ type: 'image', url })) : []);
  for (const raw of input) {
    if (result.length >= 8) break;
    const item = raw && typeof raw === 'object' ? raw as MediaItem : { type: 'image', url: raw as string };
    const type = item.type === 'video' ? 'video' : 'image';
    const url = safeWebUrl(item.url);
    if (!url || result.some((existing) => existing.url === url)) continue;
    if (type === 'video') {
      const posterUrl = safeWebUrl(item.posterUrl);
      const hlsUrl = safeWebUrl(item.hlsUrl);
      const durationMs = typeof item.durationMs === 'number' && Number.isFinite(item.durationMs) ? Math.max(0, Math.min(86_400_000, Math.round(item.durationMs))) : null;
      result.push({ type, url, hlsUrl, posterUrl, durationMs });
    } else result.push({ type, url });
  }
  return result;
}

function mergeLinks(existing: StoredLink[], incoming: StoredLink[]) {
  const merged = existing.map((link) => ({ ...link }));
  for (const link of incoming) {
    const index = merged.findIndex((item) => item.url === link.url);
    if (index < 0) { if (merged.length < maxLinks) merged.push(link); continue; }
    const useful = Object.fromEntries(Object.entries(link).filter(([, value]) => value !== null && value !== ''));
    merged[index] = { ...merged[index], ...useful } as StoredLink;
  }
  return merged.slice(0, maxLinks);
}

function normalizeQuotePost(value: unknown, fallbackText: unknown) {
  const input = value && typeof value === 'object' ? value as QuotePostInput : {};
  const text = truncateUnicode(decodeHtmlEntities(input.text ?? fallbackText), maxPostTextChars);
  const article = normalizeCapturedArticle(decodeHtmlEntities(input.articleText), input);
  const mediaItems = normalizeMediaItems(input.mediaItems, []);
  const normalizedLinks = normalizeLinks(input.links);
  if (!text.value && mediaItems.length === 0 && !optionalText(input.xPostId, 32)) return null;
  return {
    xPostId: optionalText(input.xPostId, 32),
    sourceUrl: safeWebUrl(input.sourceUrl),
    ...(typeof input.authorId==='string'&&/^\d{1,25}$/.test(input.authorId)?{authorId:input.authorId}:{}),
    authorName: optionalText(input.authorName, maxAuthorNameChars),
    authorHandle: optionalText(input.authorHandle, maxHandleChars),
    authorAvatarUrl: safeWebUrl(input.authorAvatarUrl),
    sourceLanguage: optionalText(input.sourceLanguage, 16),
    publishedAt: optionalText(input.publishedAt, 64),
    text: text.value,
    articleText: article.value,
    articleTruncated: article.truncated,
    articleOriginalLength: article.originalLength,
    articleImages: article.truncated ? undefined : normalizeArticleImages(input.articleImages, input.articleText ?? '', decodeHtmlEntities),
    truncated: text.truncated,
    originalLength: text.originalLength,
    mediaItems,
    links: normalizedLinks.links,
    linksTruncated: normalizedLinks.truncated,
  };
}

function normalizeRepostPost(value: unknown) {
  const original=normalizeQuotePost(value,null);
  if(!original)return null;
  const input=value as NonNullable<Observation['repostPost']>;
  return {...original,
    isReply:typeof input.isReply==='boolean'?input.isReply:undefined,
    replyToXPostId:typeof input.replyToXPostId==='string'&&/^\d{1,30}$/.test(input.replyToXPostId)&&input.replyToXPostId!==original.xPostId?input.replyToXPostId:null,
    replyCount:typeof input.replyCount==='number'&&Number.isFinite(input.replyCount)?Math.max(0,Math.min(1_000_000,Math.trunc(input.replyCount))):undefined,
  };
}

function mergeQuotePost(existing: StoredQuotePost | null, incoming: ReturnType<typeof normalizeQuotePost>) {
  if (!incoming) return existing;
  if (!existing) return incoming;
  const replaceArticle = unicodeLength(incoming.articleText) > unicodeLength(existing.articleText || '');
  const useIncomingText = unicodeLength(incoming.text) > unicodeLength(existing.text || '');
  return {
    ...existing,
    ...Object.fromEntries(Object.entries(incoming).filter(([, value]) => value !== null && value !== '')),
    text: useIncomingText ? incoming.text : existing.text || '',
    articleImages: mergeArticleImages(existing, incoming, replaceArticle),
    articleText: replaceArticle ? incoming.articleText : existing.articleText || '',
    articleTruncated: replaceArticle ? incoming.articleTruncated : existing.articleTruncated,
    articleOriginalLength: replaceArticle ? incoming.articleOriginalLength : existing.articleOriginalLength,
    truncated: useIncomingText ? incoming.truncated : existing.truncated === true,
    originalLength: useIncomingText ? incoming.originalLength : existing.originalLength ?? unicodeLength(existing.text || ''),
    mediaItems: incoming.mediaItems.length > 0 ? incoming.mediaItems : (Array.isArray(existing.mediaItems) ? existing.mediaItems : []),
    links: mergeLinks(Array.isArray(existing.links) ? existing.links : [], incoming.links),
  } as StoredQuotePost;
}

function normalizeObservation(item: Observation) {
  const mediaItems = normalizeMediaItems(item.mediaItems, item.mediaUrls);
  const mediaUrls = mediaItems.map((item) => item.type === 'video' ? item.posterUrl : item.url).filter((url): url is string => typeof url === 'string');
  const rawBodyText = decodeHtmlEntities(item.bodyText);
  const mediaPlaceholder = /\s*(?:https:\/\/t\.co\/[A-Za-z0-9]+|https:\/\/(?:www\.)?x\.com\/[^/\s]+\/status\/\d+\/(?:photo|video)\/\d+)\s*$/u;
  const bodyText = mediaUrls.length > 0 && mediaPlaceholder.test(rawBodyText)
    ? rawBodyText.replace(mediaPlaceholder, '').trimEnd()
    : rawBodyText;
  const body = truncateUnicode(bodyText, maxPostTextChars);
  const article = normalizeCapturedArticle(decodeHtmlEntities(item.articleText), item);
  const quotePost = normalizeQuotePost(item.quotePost, item.quoteText);
  const repostPost = normalizeRepostPost(item.repostPost);
  const normalizedLinks = normalizeLinks(item.links);
  const replyTarget = item.replyToXPostId === undefined ? item.parentXPostId : item.replyToXPostId;
  return {
    authorId:typeof item.authorId==='string'&&/^\d{1,25}$/.test(item.authorId)?item.authorId:null,
    xPostId: optionalText(item.xPostId, 32),
    sourceUrl: optionalText(item.sourceUrl, maxUrlChars),
    authorName: optionalText(item.authorName, maxAuthorNameChars),
    authorHandle: optionalText(item.authorHandle, maxHandleChars),
    authorAvatarUrl: optionalText(item.authorAvatarUrl, maxUrlChars),
    sourceLanguage: optionalText(item.sourceLanguage, 16),
    publishedAt: optionalText(item.publishedAt, 64),
    bodyText: body.value,
    articleText: article.value,
    articleTruncated: article.truncated,
    articleOriginalLength: article.originalLength,
    articleImages: article.truncated ? undefined : normalizeArticleImages(item.articleImages, item.articleText ?? '', decodeHtmlEntities),
    quoteText: quotePost?.text || null,
    quotePost,
    repostPost,
    mediaItems,
    mediaUrls,
    links: normalizedLinks.links,
    linksTruncated: normalizedLinks.truncated,
    promoted: item.promoted === true,
    replyCount: typeof item.replyCount === 'number' && Number.isFinite(item.replyCount) ? Math.max(0, Math.min(1_000_000, Math.trunc(item.replyCount))) : 0,
    isReply: item.isReply === true,
    isRepost: item.isRepost === true,
    rawText: truncateUnicode(item.rawText, 500).value,
    extractionMethod: optionalText(item.extractionMethod, 64) || 'unknown',
    parentXPostId: typeof item.parentXPostId==='string'&&/^\d{1,30}$/.test(item.parentXPostId)?item.parentXPostId:null,
    replyToXPostId: typeof replyTarget==='string'&&/^\d{1,30}$/.test(replyTarget)&&replyTarget!==item.xPostId?replyTarget:null,
    bodyOriginalLength: body.originalLength,
    bodyTruncated: body.truncated,
    quoteOriginalLength: quotePost?.originalLength ?? 0,
    quoteTruncated: quotePost?.truncated === true,
    quoteLinksTruncated: quotePost?.linksTruncated === true,
  };
}

type NormalizedObservation = ReturnType<typeof normalizeObservation> & { xPostId: string };

function storedRepostObservation(observed: NormalizedObservation): { item: NormalizedObservation; pure: boolean; commented: boolean } {
  const original=observed.repostPost;
  if(!observed.isRepost||!isXPostId(original?.xPostId)||original.xPostId===observed.xPostId)return{item:observed,pure:false,commented:false};
  const wrapper=/^RT\s+@([A-Za-z0-9_]{1,32}):(?:\s|$)/iu.exec(observed.bodyText.trimStart());
  const originalHandle=original.authorHandle?.replace(/^@/,'').toLowerCase();
  const pure=observed.extractionMethod==='x-api-v2'||Boolean(wrapper&&(!originalHandle||wrapper[1].toLowerCase()===originalHandle));
  if(!pure)return{item:{...observed,replyToXPostId:original.xPostId},pure:false,commented:true};
  const body=truncateUnicode(original.text,maxPostTextChars);
  const mediaItems=original.mediaItems;
  return{item:{...observed,
    xPostId:original.xPostId,sourceUrl:original.sourceUrl||`https://x.com/i/web/status/${original.xPostId}`,
    authorId:original.authorId||null,authorName:original.authorName,authorHandle:original.authorHandle,authorAvatarUrl:original.authorAvatarUrl,
    sourceLanguage:original.sourceLanguage,publishedAt:original.publishedAt,bodyText:body.value,
    articleText:original.articleText, articleImages:original.articleImages,articleTruncated:original.articleTruncated,articleOriginalLength:original.articleOriginalLength,
    quoteText:null,quotePost:null,repostPost:null,mediaItems,
    mediaUrls:mediaItems.map((media)=>media.type==='video'?media.posterUrl:media.url).filter((url):url is string=>Boolean(url)),
    links:original.links,linksTruncated:original.linksTruncated,
    replyToXPostId:original.replyToXPostId,isReply:original.isReply===true||Boolean(original.replyToXPostId),isRepost:false,replyCount:original.replyCount??0,
    bodyOriginalLength:original.originalLength,bodyTruncated:original.truncated||body.truncated,
    rawText:truncateUnicode(body.value,500).value,extractionMethod:'repost_original',
  },pure:true,commented:false};
}

function syncFollowUpAggregate(item: ReturnType<typeof normalizeObservation>, extra: { category?: string | null; firstSourceId?: number | null; collectedAt?: string | null; contextOnly?: boolean; quotePost?: QuotePostInput | StoredQuotePost | null }) {
  if (!item.xPostId) return;
  const quote = extra.quotePost === undefined ? item.quotePost : extra.quotePost;
  const quotedId = quotedXPostIdOf(quote, item.xPostId);
  writeQuotedXPostId(item.xPostId, quotedId);
  rememberFollowUp({
    xPostId: item.xPostId,
    quotedXPostId: quotedId,
    replyToXPostId: item.replyToXPostId,
    quotePost: quote,
    category: extra.category,
    firstSourceId: extra.firstSourceId,
    publishedAt: item.publishedAt,
    collectedAt: extra.collectedAt,
    contextOnly: extra.contextOnly === true,
  });
}

function storedBody(item: ReturnType<typeof normalizeObservation>, contextCollectorInstanceId?:number) {
  return JSON.stringify({ contextCollectorInstanceId, text: item.bodyText, articleText:item.articleText, articleImages:item.articleImages, articleTruncated:item.articleTruncated,articleOriginalLength:item.articleOriginalLength, truncated: item.bodyTruncated, originalLength: item.bodyOriginalLength, links: item.links });
}

function quoteAsObservation(quote:StoredQuotePost) {
  const item=normalizeObservation({
    xPostId:quote.xPostId,sourceUrl:quote.sourceUrl,authorName:quote.authorName,authorHandle:quote.authorHandle,
    authorAvatarUrl:quote.authorAvatarUrl,sourceLanguage:quote.sourceLanguage,publishedAt:quote.publishedAt,
    bodyText:quote.text,articleText:quote.articleText, articleImages:quote.articleImages,articleTruncated:quote.articleTruncated,articleOriginalLength:quote.articleOriginalLength,mediaItems:quote.mediaItems,links:quote.links,
    extractionMethod:'quoted-snapshot',
  });
  return {...item,bodyTruncated:quote.truncated,bodyOriginalLength:quote.originalLength};
}

function promoteQuotedOriginal(quote:StoredQuotePost|null,wrapperXPostId:string,sourceId:number,runId:number,stamp:string) {
  if(!isXPostId(quote?.xPostId)||quote.xPostId===wrapperXPostId||isBlockedAuthor(quote.authorHandle,quote.authorId))return;
  let row=db.prepare('SELECT id,context_only,source_ids_json,extractor_version FROM posts WHERE x_post_id=?').get(quote.xPostId) as {id:number;context_only:number;source_ids_json:string;extractor_version:string}|undefined;
  if(!row){
    const inserted=upsertContextObservation(quoteAsObservation(quote),sourceId,runId,stamp);
    db.prepare("UPDATE posts SET extractor_version='quoted-snapshot' WHERE id=?").run(inserted.id);
    row={id:inserted.id,context_only:1,source_ids_json:JSON.stringify([sourceId]),extractor_version:'quoted-snapshot'};
  }else if(row.extractor_version==='quoted-snapshot'){
    upsertContextObservation(quoteAsObservation(quote),sourceId,runId,stamp);
    db.prepare("UPDATE posts SET extractor_version='quoted-snapshot' WHERE id=?").run(row.id);
  }
  // Keep the aggregate readable. The internal context source is never a
  // winning subscription, even if a later detail fetch enriches this snapshot.
  if(row.context_only)db.prepare(`UPDATE posts SET context_only=0,source_ids_json=?,
    first_source_id=(SELECT id FROM crawl_sources WHERE source_key='system-context-posts') WHERE id=?`).run(JSON.stringify([sourceId]),row.id)
}

function storedRawCapture(item: ReturnType<typeof normalizeObservation>) {
  return JSON.stringify({
    xPostId: item.xPostId, sourceUrl: item.sourceUrl, authorName: item.authorName, authorHandle: item.authorHandle,
    authorAvatarUrl: item.authorAvatarUrl, sourceLanguage: item.sourceLanguage, publishedAt: item.publishedAt,
    bodyText: item.bodyText, articleText:item.articleText, articleImages:item.articleImages, articleTruncated:item.articleTruncated, articleOriginalLength:item.articleOriginalLength, quoteText: item.quoteText, quotePost: item.quotePost, repostPost: item.repostPost, mediaItems: item.mediaItems, mediaUrls: item.mediaUrls, links: item.links, promoted: item.promoted === true, replyCount:item.replyCount,
    isReply: item.isReply === true, isRepost: item.isRepost === true, extractionMethod: item.extractionMethod, parentXPostId:item.parentXPostId, replyToXPostId:item.replyToXPostId,
    truncation: { article:item.articleTruncated, articleOriginalLength:item.articleOriginalLength, body: item.bodyTruncated, bodyOriginalLength: item.bodyOriginalLength, quote: item.quoteTruncated, quoteOriginalLength: item.quoteOriginalLength, links: item.linksTruncated, quoteLinks: item.quoteLinksTruncated },
  });
}

function upsertRepostSnapshot(postId:number,incoming:ReturnType<typeof normalizeQuotePost>,stamp:string) {
  if(!incoming)return false;
  const row=db.prepare('SELECT repost_post_json AS repostPostJson,raw_capture_json AS rawCaptureJson,context_only AS contextOnly,reply_to_x_post_id AS replyToXPostId FROM posts WHERE id=?').get(postId) as {repostPostJson:string|null;rawCaptureJson:string;contextOnly:number;replyToXPostId:string|null}|undefined;
  if(!row)return false;
  const old=json<StoredQuotePost|null>(row.repostPostJson,null);
  const merged=mergeQuotePost(old,incoming);
  if(!merged||JSON.stringify(old)===JSON.stringify(merged))return false;
  const capture=json<Record<string,unknown>>(row.rawCaptureJson,{});
  const improved=row.replyToXPostId!==merged.xPostId&&unicodeLength(merged.text)>unicodeLength(old?.text||'');
  db.prepare(`UPDATE posts SET repost_post_json=?,raw_capture_json=?,score_pending=CASE WHEN ? AND context_only=0 THEN 1 ELSE score_pending END,score_error=CASE WHEN ? THEN NULL ELSE score_error END,post_translation=CASE WHEN ? THEN NULL ELSE post_translation END,translation_status=CASE WHEN ? THEN CASE WHEN translation_manual=1 THEN 'queued' ELSE NULL END ELSE translation_status END,updated_at=? WHERE id=?`).run(JSON.stringify(merged),JSON.stringify({...capture,isRepost:true,repostPost:merged}),improved?1:0,improved?1:0,improved?1:0,improved?1:0,stamp,postId);
  return true;
}

function allowedMediaUrl(value: string) {
  try {
    const url = new URL(value);
    return url.protocol === 'https:' && !url.username && !url.password && (!url.port || url.port === '443') && mediaHosts.has(url.hostname.toLowerCase()) && mediaPathPattern.test(url.pathname);
  } catch {
    return false;
  }
}

function mediaCachePolicy() {
  const row=db.prepare(`SELECT value_json FROM app_settings WHERE key='media_cache_policy'`).get() as {value_json:string}|undefined;
  const value=json<{max_mb?:number}>(row?.value_json,{});const requested=Number(value.max_mb);
  return{maxMb:allowedMediaCacheLimitsMb.has(requested)?requested:2048};
}

const allowedPostDensities = new Set(['small', 'medium', 'large']);
const legacyPostDensities: Record<string, string> = { default: 'medium', compact1: 'medium', compact2: 'medium', compact3: 'small' };
const allowedReaderSides = new Set(['left', 'right']);

function normalizePostDensity(value?: string) {
  if (value && allowedPostDensities.has(value)) return value;
  if (value && legacyPostDensities[value]) return legacyPostDensities[value];
  return 'medium';
}

function readerPreferences() {
  const row=db.prepare(`SELECT value_json FROM app_settings WHERE key='reader_preferences'`).get() as {value_json:string}|undefined;
  const value=json<{post_density?:string;auto_read_enabled?:boolean;timeline_video_autoplay_enabled?:boolean;x_video_quality?:string;translation_replaces_original?:boolean;mobile_category_filter_side?:string;mini_player_side?:string;fixed_toolbar?:boolean;action_retry_count?:number}>(row?.value_json,{});
  return {
    postDensity: normalizePostDensity(value.post_density),
    autoReadEnabled: value.auto_read_enabled === true,
    timelineVideoAutoplayEnabled: value.timeline_video_autoplay_enabled !== false,
    xVideoQuality: isXVideoQuality(value.x_video_quality) ? value.x_video_quality : 'default',
    translationReplacesOriginal: value.translation_replaces_original === true,
    fixedToolbar: value.fixed_toolbar === true,
    autoReadThresholdPercent: 70,
    actionRetryCount: Number.isInteger(value.action_retry_count) && value.action_retry_count! >= 0 && value.action_retry_count! <= 10 ? value.action_retry_count! : 3,
    mobileCategoryFilterSide: value.mobile_category_filter_side === 'right' ? 'right' : 'left',
    miniPlayerSide: value.mini_player_side === 'left' ? 'left' : 'right',
  };
}

function articleTranslationSettings() {
  const {model}=models.selection('article');
  return {model,effectiveModel:model};
}

function aiContextFromRow(row: Record<string, unknown>) {
  const body=json<StoredBody>(typeof row.bodyRichJson==='string'?row.bodyRichJson:'{}',{});
  const quote=json<StoredQuotePost|null>(typeof row.quotePostJson==='string'?row.quotePostJson:'null',null);
  const repost=json<StoredQuotePost|null>(typeof row.repostPostJson==='string'?row.repostPostJson:'null',null);
  const commentedRepost=repost&&row.replyToXPostId===repost.xPostId;
  return formatAiPostContext({
    author: !commentedRepost&&repost?.authorName||typeof row.authorName==='string'&&row.authorName||'',
    handle: !commentedRepost&&repost?.authorHandle||typeof row.authorHandle==='string'&&row.authorHandle||'',
    text: !commentedRepost&&repost?.text||typeof body.text==='string'&&body.text||'',
    contentTruncated: !commentedRepost&&repost?repost.truncated===true:body.truncated===true,
    quote: (quote||commentedRepost&&repost) && ((quote||repost)?.text || (quote||repost)?.authorName || (quote||repost)?.authorHandle) ? {
      author: (quote||repost)?.authorName || '',
      handle: (quote||repost)?.authorHandle || '',
      text: (quote||repost)?.text || '',
      contentTruncated:(quote||repost)?.truncated===true,
    } : null,
  });
}

type AiMessageStatus = 'streaming' | 'completed' | 'interrupted' | 'failed';
type AiConversationRow = {id:number;postId:number;model:string;contextSnapshotJson:string;contextHash:string;createdAt:string;updatedAt:string};

function aiSnapshotText(raw: string) {
  const snapshot=json<{version?:number;text?:string}>(raw,{});
  return typeof snapshot.text==='string'?snapshot.text:'';
}

function aiConversationForPost(postId:number) {
  const conversation=db.prepare(`SELECT id,post_id AS postId,model,context_snapshot_json AS contextSnapshotJson,context_hash AS contextHash,created_at AS createdAt,updated_at AS updatedAt FROM ai_conversations WHERE post_id=?`).get(postId) as AiConversationRow|undefined;
  if(!conversation)return{conversation:null,messages:[]};
  const messages=db.prepare(`SELECT id,sequence,role,content,status,error_message AS errorMessage,created_at AS createdAt,
      citations_json FROM ai_messages WHERE conversation_id=? ORDER BY sequence`).all(conversation.id)
    .map(({citations_json, ...message}) => typeof citations_json === 'string'
      ? {...message, citations:json<AiCitation[]>(citations_json,[])} : message);
  return{conversation:{id:conversation.id,postId:conversation.postId,model:conversation.model,contextSnapshot:aiSnapshotText(conversation.contextSnapshotJson),contextHash:conversation.contextHash,createdAt:conversation.createdAt,updatedAt:conversation.updatedAt},messages};
}

function beginAiTurn(row:Record<string,unknown>,prompt:string,model:string) {
  const postId=Number(row.id);const currentContext=aiContextFromRow(row);
  return immediate(()=>{
    const stamp=nowIso();
    let conversation=db.prepare(`SELECT id,post_id AS postId,model,context_snapshot_json AS contextSnapshotJson,context_hash AS contextHash,created_at AS createdAt,updated_at AS updatedAt FROM ai_conversations WHERE post_id=?`).get(postId) as AiConversationRow|undefined;
    if(!conversation){
      const contextSnapshotJson=JSON.stringify({version:1,text:currentContext});const contextHash=createHash('sha256').update(currentContext).digest('hex');
      const inserted=db.prepare(`INSERT INTO ai_conversations(post_id,model,context_snapshot_json,context_hash,created_at,updated_at) VALUES(?,?,?,?,?,?)`).run(postId,model,contextSnapshotJson,contextHash,stamp,stamp);
      conversation={id:Number(inserted.lastInsertRowid),postId,model,contextSnapshotJson,contextHash,createdAt:stamp,updatedAt:stamp};
    }
    const previous=db.prepare(`SELECT COALESCE(MAX(sequence),0) AS sequence FROM ai_messages WHERE conversation_id=?`).get(conversation.id) as {sequence:number};
    const userSequence=Number(previous.sequence)+1;
    db.prepare(`INSERT INTO ai_messages(conversation_id,sequence,role,content,status,error_message,created_at,updated_at) VALUES(?,?,'user',?,'completed',NULL,?,?)`).run(conversation.id,userSequence,prompt,stamp,stamp);
    const assistant=db.prepare(`INSERT INTO ai_messages(conversation_id,sequence,role,content,status,error_message,created_at,updated_at) VALUES(?,?,'assistant','','streaming',NULL,?,?)`).run(conversation.id,userSequence+1,stamp,stamp);
    db.prepare(`UPDATE ai_conversations SET model=?,updated_at=? WHERE id=?`).run(model,stamp,conversation.id);
    db.prepare(`DELETE FROM ai_messages WHERE conversation_id=? AND id NOT IN (SELECT id FROM ai_messages WHERE conversation_id=? ORDER BY sequence DESC LIMIT ?)`).run(conversation.id,conversation.id,maxAiStoredMessages);
    const turns=db.prepare(`SELECT u.content AS userContent,a.content AS assistantContent,u.sequence FROM ai_messages u JOIN ai_messages a ON a.conversation_id=u.conversation_id AND a.sequence=u.sequence+1 AND a.role='assistant' AND a.status='completed' WHERE u.conversation_id=? AND u.role='user' AND u.status='completed' AND u.sequence<? ORDER BY u.sequence DESC LIMIT 10`).all(conversation.id,userSequence) as Array<{userContent:string;assistantContent:string;sequence:number}>;
    const history:AiHistoryMessage[]=turns.reverse().flatMap((turn)=>[{role:'user' as const,content:turn.userContent},{role:'assistant' as const,content:turn.assistantContent}]);
    let checkpoint:AiCompactionCheckpoint|undefined;
    let resumedHistory:AiHistoryMessage[]|undefined;
    let nativeHistory=history;
    if(chatGPTAuthFile()){
      const allTurns=db.prepare(`SELECT u.content AS userContent,a.content AS assistantContent,u.sequence FROM ai_messages u JOIN ai_messages a ON a.conversation_id=u.conversation_id AND a.sequence=u.sequence+1 AND a.role='assistant' AND a.status='completed' WHERE u.conversation_id=? AND u.role='user' AND u.status='completed' AND u.sequence<? ORDER BY u.sequence`).all(conversation.id,userSequence) as typeof turns;
      nativeHistory=allTurns.flatMap(turn=>[{role:'user' as const,content:turn.userContent},{role:'assistant' as const,content:turn.assistantContent}]);
      const stored=db.prepare('SELECT chatgpt_compaction_json AS checkpoint FROM ai_conversations WHERE id=?').get(conversation.id) as {checkpoint:string|null};
      const saved=json<AiCompactionCheckpoint|null>(stored.checkpoint??'',null);
      if(saved&&typeof saved.key==='string'&&Number.isSafeInteger(saved.through)&&saved.through>0&&saved.through<userSequence&&(isChatGPTCompaction(saved.item)||(typeof saved.summary==='string'&&saved.summary.length>0&&saved.summary.length<=8_000))){
        checkpoint=saved;
        resumedHistory=allTurns.filter(turn=>turn.sequence+1>saved.through).flatMap(turn=>[
          ...(turn.sequence>saved.through?[{role:'user' as const,content:turn.userContent}]:[]),
          {role:'assistant' as const,content:turn.assistantContent},
        ]);
      }
    }
    return{conversationId:conversation.id,assistantMessageId:Number(assistant.lastInsertRowid),context:aiSnapshotText(conversation.contextSnapshotJson)||currentContext,history,userSequence,checkpoint,nativeHistory,resumedHistory};
  });
}

function finishAiTurn(messageId:number,status:Exclude<AiMessageStatus,'streaming'>,answer:string,error:string|null,checkpoint?:AiCompactionCheckpoint|null,citations?:AiCitation[]) {
  immediate(()=>{
    const stamp=nowIso();const content=truncateUnicode(answer,maxAiStoredAnswerChars).value;const errorMessage=error?truncateUnicode(error,1_000).value:null;
    const row=db.prepare(`SELECT conversation_id AS conversationId FROM ai_messages WHERE id=? AND role='assistant'`).get(messageId) as {conversationId:number}|undefined;
    if(!row)return;
    const sources = citations?.filter(source => source.end === undefined || source.end <= content.length);
    const result=db.prepare(`UPDATE ai_messages SET content=?,status=?,error_message=?,citations_json=?,updated_at=? WHERE id=? AND status='streaming'`)
      .run(content,status,errorMessage,sources?.length ? JSON.stringify(sources) : null,stamp,messageId);
    if(result.changes && status==='completed' && content.trim())
      recordCompletedDialogue(db,row.conversationId);
    if(result.changes&&status==='completed'&&checkpoint!==undefined){
      db.prepare('UPDATE ai_conversations SET updated_at=?,chatgpt_compaction_json=? WHERE id=?').run(stamp,checkpoint?JSON.stringify(checkpoint):null,row.conversationId);
    }else db.prepare(`UPDATE ai_conversations SET updated_at=? WHERE id=?`).run(stamp,row.conversationId);
  });
}

type MediaCacheItem = {day:string;contentType:string};
const cacheDayPattern = /^\d{4}-\d{2}-\d{2}$/;

function mediaCachePath(day:string,key:string) {
  if(!cacheDayPattern.test(day)||!/^\w{64}$/.test(key))throw new Error('Invalid cache path');
  return path.join(mediaCacheDir,day,`${key}.bin`);
}

function mediaCacheItem(key:string) {
  return db.prepare(`SELECT day,content_type AS contentType FROM media_cache_items WHERE hash=?`).get(key) as MediaCacheItem|undefined;
}

type HistoryCache = {asOf:string;days:Record<string,{bytes:number;items:number}>};
const historyCachePath=path.join(mediaCacheDir,'.history-sizes.json');
let historyCache:HistoryCache|null=null;

async function saveHistoryCache(cache:HistoryCache) {
  const temporary=`${historyCachePath}.${process.pid}.${crypto.randomUUID()}.tmp`;
  try {
    await writeFile(temporary,JSON.stringify(cache),{mode:0o600});
    await rename(temporary,historyCachePath);
  } finally {
    await rm(temporary,{force:true}).catch(()=>{});
  }
}

async function loadHistoryCache() {
  const today=new Date().toISOString().slice(0,10);
  if(historyCache?.asOf===today)return historyCache;
  try {
    const saved=JSON.parse(await readFile(historyCachePath,'utf8')) as HistoryCache;
    if(saved.asOf===today&&saved.days&&typeof saved.days==='object'&&!Array.isArray(saved.days)&&
      Object.entries(saved.days).every(([day,size])=>cacheDayPattern.test(day)&&day<today&&Number.isSafeInteger(size.bytes)&&size.bytes>=0&&Number.isSafeInteger(size.items)&&size.items>=0)){
      const indexed=db.prepare(`SELECT COALESCE(SUM(bytes),0) AS bytes,COUNT(*) AS items FROM media_cache_items WHERE day<?`).get(today) as {bytes:number;items:number};
      const cached=Object.values(saved.days).reduce((total,size)=>({bytes:total.bytes+size.bytes,items:total.items+size.items}),{bytes:0,items:0});
      if(indexed.bytes===cached.bytes&&indexed.items===cached.items){historyCache=saved;return saved;}
    }
  }catch{}
  const days:HistoryCache['days']={};
  const rows=db.prepare(`SELECT day,SUM(bytes) AS bytes,COUNT(*) AS items FROM media_cache_items WHERE day<? GROUP BY day`).all(today) as Array<{day:string;bytes:number;items:number}>;
  for(const row of rows)if(cacheDayPattern.test(row.day))days[row.day]={bytes:row.bytes,items:row.items};
  historyCache={asOf:today,days};
  await saveHistoryCache(historyCache).catch((error)=>console.error('Media cache history write failed',error));
  return historyCache;
}

function mediaCacheStats() {
  const today=new Date().toISOString().slice(0,10);
  if(historyCache?.asOf===today){
    const current=db.prepare(`SELECT COALESCE(SUM(bytes),0) AS usedBytes,COUNT(*) AS itemCount FROM media_cache_items WHERE day>=?`).get(today) as {usedBytes:number;itemCount:number};
    for(const size of Object.values(historyCache.days)){current.usedBytes+=size.bytes;current.itemCount+=size.items;}
    return current;
  }
  return db.prepare(`SELECT COALESCE(SUM(bytes),0) AS usedBytes,COUNT(*) AS itemCount FROM media_cache_items`).get() as {usedBytes:number;itemCount:number};
}

let cachePrune:Promise<void>|null=null;
function pruneMediaCache(maxMb=mediaCachePolicy().maxMb) {
  if(maintenanceActive())return Promise.resolve();
  if(cachePrune)return cachePrune;
  cachePrune=(async()=>{
    const limit=maxMb*1024*1024;
    if(mediaCacheStats().usedBytes<=limit)return;
    const target=Math.floor(limit*0.8);
    const history=await loadHistoryCache();
    for(const day of Object.keys(history.days).sort()){
      if(mediaCacheStats().usedBytes<=target)break;
      await rm(path.join(mediaCacheDir,day),{recursive:true,force:true});
      db.prepare(`DELETE FROM media_cache_items WHERE day=?`).run(day);
      delete history.days[day];
      await saveHistoryCache(history).catch((error)=>console.error('Media cache history write failed',error));
    }
    while(mediaCacheStats().usedBytes>target){
      const item=db.prepare(`SELECT hash,day,bytes FROM media_cache_items ORDER BY day,created_at LIMIT 1`).get() as {hash:string;day:string;bytes:number}|undefined;
      if(!item)break;
      if(!cacheDayPattern.test(item.day)||!/^\w{64}$/.test(item.hash))break;
      await rm(mediaCachePath(item.day,item.hash),{force:true});
      db.prepare(`DELETE FROM media_cache_items WHERE hash=? AND day=?`).run(item.hash,item.day);
      if(item.day<history.asOf&&history.days[item.day]){
        history.days[item.day].bytes-=item.bytes;
        history.days[item.day].items-=1;
        if(history.days[item.day].items===0)delete history.days[item.day];
        await saveHistoryCache(history).catch((error)=>console.error('Media cache history write failed',error));
      }
    }
  })().finally(()=>{cachePrune=null;});
  return cachePrune;
}

void pruneMediaCache().catch((error)=>console.error('Media cache prune failed',error));

async function cachedMedia(rawUrl: string | null | undefined, request?: Request, allowed: (url: string) => boolean | string | null = allowedMediaUrl) {
  if (!rawUrl || !allowed(rawUrl)) return new Response('图片不存在', { status: 404 });
  const key = createHash('sha256').update(rawUrl).digest('hex');
  const item=mediaCacheItem(key);
  if(item){
    try{return await mediaFileResponse(mediaCachePath(item.day,key),item.contentType,request);}
    catch{
      db.prepare(`DELETE FROM media_cache_items WHERE hash=? AND day=?`).run(key,item.day);
      if(historyCache&&item.day<historyCache.asOf){
        historyCache=null;
        await rm(historyCachePath,{force:true}).catch(()=>{});
      }
    }
  }

  try {
    const upstream = await fetch(rawUrl, { redirect: allowed === allowedMediaUrl ? 'follow' : 'error', signal: AbortSignal.timeout(15_000), headers: { accept: 'image/avif,image/webp,image/*,*/*;q=0.8', 'user-agent': 'Silk Reader/1.0' } });
    if (!upstream.ok || !allowed(upstream.url)) return new Response('上游图片不可用', { status: 502 });
    const contentType = (upstream.headers.get('content-type') || '').split(';')[0].trim().toLowerCase();
    const declaredSize = Number(upstream.headers.get('content-length') || 0);
    if (!contentType.startsWith('image/') || contentType === 'image/svg+xml' || declaredSize > maxMediaBytes) return new Response('不支持的图片格式', { status: 415 });
    const body = new Uint8Array(await upstream.arrayBuffer());
    if (body.byteLength > maxMediaBytes) return new Response('图片过大', { status: 413 });
    const day=new Date().toISOString().slice(0,10);
    const dataPath=mediaCachePath(day,key);
    const temporary=`${dataPath}.${process.pid}.${crypto.randomUUID()}.tmp`;
    try {
      await mkdir(path.dirname(dataPath),{recursive:true});
      await writeFile(temporary,body,{mode:0o600});
      await rename(temporary,dataPath);
      db.prepare(`INSERT INTO media_cache_items(hash,day,bytes,content_type,created_at) VALUES(?,?,?,?,?) ON CONFLICT(hash) DO UPDATE SET day=excluded.day,bytes=excluded.bytes,content_type=excluded.content_type,created_at=excluded.created_at`).run(key,day,body.byteLength,contentType,nowIso());
      void pruneMediaCache().catch((error)=>console.error('Media cache prune failed',error));
    } catch(error) {
      console.error('Media cache write failed',error);
    } finally {
      await rm(temporary,{force:true}).catch(()=>{});
    }
    return mediaResponse(body,contentType,request);
  } catch {
    return new Response('图片代理失败', { status: 502 });
  }
}

// Prefer a retina-sized X profile photo only when the saved URL is a thumbnail.
async function cachedTimelineAvatar(url: string | null | undefined, request: Request, retina: boolean) {
  if (retina && url && allowedMediaUrl(url)) {
    const larger = new URL(url);
    if (larger.hostname === 'pbs.twimg.com' && /^\/profile_images\/[^/]+\/[^/]+_normal\.(?:jpe?g|png|webp)$/i.test(larger.pathname)) {
      larger.pathname = larger.pathname.replace(/_normal\.(?=[^.]+$)/i, '_200x200.');
      const response = await cachedMedia(larger.href, request);
      if (response.ok || response.status === 304) return response;
    }
  }
  return cachedMedia(url, request);
}

function storedMediaItems(raw: string | null | undefined) {
  const input=json<unknown[]>(raw,[]);
  return input.slice(0,8).flatMap((item):StoredMedia[]=>{
    if(typeof item==='string')return[{type:'image',url:item}];
    if(!item||typeof item!=='object')return[];
    const value=item as MediaItem;const url=typeof value.url==='string'?value.url:'';
    if(!url)return[];
    return[{type:value.type==='video'?'video':'image',url,hlsUrl:typeof value.hlsUrl==='string'?value.hlsUrl:null,posterUrl:typeof value.posterUrl==='string'?value.posterUrl:null,durationMs:typeof value.durationMs==='number'?value.durationMs:null}];
  });
}

function publicPostBase(row:Record<string,unknown>) {
  const media=storedMediaItems(typeof row.mediaJson==='string'?row.mediaJson:null);
  const {mediaJson:_mediaJson,youtubeAvatarUrl,youtubeAvatarCheckedAt,translationOffset,...post}=row;
  const translated=row.bodyRichJson ? translationView({xPostId:row.xPostId,bodyRichJson:row.bodyRichJson,postTranslation:row.postTranslation,translationOffset,translationTarget:row.translationTarget}) : {};
  const sourceAvatarUrl = youtubeAvatarUrl && typeof row.firstSourceId === 'number'
    ? youtubeSourceAvatarPath(row.firstSourceId, youtubeAvatarUrl, youtubeAvatarCheckedAt, Date.now())
    : null;
  return{...post,...translated,...(sourceAvatarUrl ? { sourceAvatarUrl } : {}),translationManual:row.translationManual===1||row.translationManual===true,isRecommended:row.isRecommended===1||row.isRecommended===true?true:row.isRecommended===0||row.isRecommended===false?false:null,recommendationJobId:typeof row.recommendationJobId==='string'?row.recommendationJobId:null,mediaCount:media.length,mediaTypes:media.map((item)=>item.type),mediaVideoUrls:media.map((item)=>item.type==='video'&&allowedMediaUrl(item.url)?item.url:null),mediaVideoHlsUrls:media.map((item)=>item.type==='video'&&item.hlsUrl&&allowedMediaUrl(item.hlsUrl)?item.hlsUrl:null)};
}



function publicPost(row:Record<string,unknown>) {
  return publicPosts([row])[0];
}

function publicPosts(rows:Array<Record<string,unknown>>) {
  const parentIds=[...new Set(rows.flatMap((row)=>typeof row.replyToXPostId==='string'?[row.replyToXPostId]:[]))];
  const parents=new Map<string,Record<string,unknown>>();
  if(parentIds.length>0){
    const placeholders=parentIds.map(()=>'?').join(',');
    const parentRows=db.prepare(`${postSelect} WHERE p.x_post_id IN (${placeholders})`).all(...parentIds) as Array<Record<string,unknown>>;
    for(const parent of parentRows)if(typeof parent.xPostId==='string')parents.set(parent.xPostId,parent);
  }
  const enriched=attachQuoteTranslations(db,[...rows,...parents.values()]);
  for(const parent of enriched.slice(rows.length))if(typeof parent.xPostId==='string')parents.set(parent.xPostId,parent);
  return enriched.slice(0,rows.length).map((row)=>{const post=publicPostBase(row);const parentId=typeof row.replyToXPostId==='string'?row.replyToXPostId:null;return parentId?{...post,replyParent:parents.has(parentId)?publicPostBase(parents.get(parentId)!):null}:post;});
}

// Page matching posts in branch order. Include their in-card ancestors as
// context. Scroll reads apply to displayed members, but explicit actions still
// use the filtered scope. Only self-eligible rows count towards group progress.
type MemberRow={card:string;id:number;parent:string;depth:number;path:string;readable:number;contextReadable:number;countsAsMember:number;sortTime:string};

function treeMemberPage(key:string, filters:AggregateMemberFilters, limit:number, revision:number, rawCursor?:string){
  const cursor=decodeMemberCursor(rawCursor,key,filters,revision);
  if(cursor?.treePath==='@'){
    const anchor=db.prepare('SELECT tree_path FROM reader_entries WHERE parent_x_post_id=? AND root_post_id=?').get(key,cursor.id);
    if(!anchor)throw new TimelineQueryError('TIMELINE_REFRESH_REQUIRED','跟帖位置已变化，请刷新列表',409);
    cursor.treePath=String(anchor.tree_path);
  }
  return treeMemberPages([{key,revision}],filters,limit,cursor).get(key)!;
}

// Keep the card key through the recursive walk. At a four-level boundary
// the same post can be a member here and a root on a different card.
function treeMemberPages(groups:{key:string;revision:number}[],filters:AggregateMemberFilters,limit:number,
  cursor?:ReturnType<typeof decodeMemberCursor>){
  const plan=matchingMembers(groups.map(g=>g.key),filters);
  const after=cursor?.treePath?' AND t.tree_path>?':cursor?' AND (COALESCE(p.published_at,p.collected_at),p.id)<(?,?)':'';
  const rows=db.prepare(`WITH RECURSIVE matched AS MATERIALIZED (${plan.sql}),
    visible(card,key) AS (
      SELECT card,key FROM matched
      UNION SELECT v.card,e.direct_parent FROM visible v JOIN reader_entries e ON e.x_post_id=v.key
        WHERE e.direct_parent IS NOT NULL AND e.direct_parent<>v.card
    ), ranked AS (
      SELECT v.card,t.root_post_id id,t.direct_parent parent,t.tree_depth depth,t.tree_path path,
        m.id IS NOT NULL readable,m.id IS NULL AND p.context_only=0 contextReadable,
        t.self_eligible countsAsMember,COALESCE(p.published_at,p.collected_at) sortTime,
        row_number() OVER (PARTITION BY v.card ORDER BY t.tree_path) AS position
      FROM visible v CROSS JOIN reader_entries t ON t.x_post_id=v.key AND t.parent_x_post_id=v.card
      CROSS JOIN posts p NOT INDEXED ON p.id=t.root_post_id
      LEFT JOIN matched m ON m.card=v.card AND m.key=v.key WHERE 1${after}
    ) SELECT * FROM ranked WHERE position<=? ORDER BY card,position`).all(
      ...plan.values,...(cursor?.treePath?[cursor.treePath]:cursor?[cursor.sortTime,cursor.id]:[]),limit+1) as MemberRow[];
  const pages=new Map(groups.map(({key})=>[key,[] as MemberRow[]]));
  for(const row of rows)pages.get(row.card)!.push(row);
  const ids=[...new Set([...pages.values()].flatMap(page=>page.slice(0,limit).map(row=>row.id)))];
  const hydrated=new Map<number,ReturnType<typeof publicPost>>();
  for(let i=0;i<ids.length;i+=500){
    const chunk=ids.slice(i,i+500);
    const data=db.prepare(`${postSelect} WHERE p.id IN (${chunk.map(()=>'?').join(',')})`).all(...chunk) as Record<string,unknown>[];
    publicPosts(data).forEach((post,index)=>hydrated.set(Number(data[index].id),post));
  }
  return new Map(groups.map(({key,revision})=>{
    const page=pages.get(key)!,items=page.slice(0,limit);
    const posts=items.map(p=>({
      ...hydrated.get(p.id)!, treeParentKey:p.parent, treeDepth:p.depth,
      treeReadable:Boolean(p.readable), treeCountsAsMember:Boolean(p.countsAsMember),
      treeContextReadable:Boolean(p.contextReadable)&&!filters.channel&&!contentFlags.some(flag=>filters[flag]),
    }));
    const last=items.at(-1);
    const nextCursor=page.length>limit&&last?encodeMemberCursor(key,filters,revision,{sortTime:last.sortTime,id:last.id,treePath:last.path}):null;
    return [key,{posts,nextCursor,updatesAvailable:cursor?.updatesAvailable??false}];
  }));
}

function attachAggregateMembers(keys:string[],filters:AggregateMemberFilters,limit=50):Array<Record<string,unknown>> {
  if(!keys.length)return [];
  const groups=getAggregates(keys);
  const scores=aggregateGroupQualityScores(keys);
  const counts=aggregateCountsByKey(keys,filters);
  const pages=treeMemberPages(groups.map(g=>({key:g.xPostId,revision:g.memberRevision})),filters,limit);
  return groups.map(aggregate=>{
    const key=aggregate.xPostId,part=pages.get(key)!;
    return {...aggregate,...counts.get(key),groupQualityScore:scores.get(key)??null,members:part.posts,membersNextCursor:part.nextCursor};
  });
}

function storedPostByXId(xPostId:string) {
  return db.prepare(`${postSelect} WHERE p.x_post_id=?`).get(xPostId) as Record<string,unknown>|undefined;
}

function threadPostsForRoot(rootPostId:number) {
  const rows=db.prepare(`${postSelect} JOIN post_thread_items ti ON ti.post_id=p.id WHERE ti.root_post_id=? ORDER BY ti.position`).all(rootPostId) as Array<Record<string,unknown>>;
  return publicPosts(rows);
}

function readyPostPayload(post:Record<string,unknown>) {
  return{status:'ready',post:publicPost(post),threadPosts:threadPostsForRoot(Number(post.id))};
}

function resolvedPostForFetch(xPostId:string) {
  const stored=storedPostByXId(xPostId);
  if(!stored)return stored;
  const visibility=db.prepare('SELECT context_only AS contextOnly FROM posts WHERE x_post_id=?').get(xPostId) as {contextOnly:number};
  if(visibility.contextOnly!==1)return stored;
  const sighting=db.prepare('SELECT original_x_post_id AS originalId FROM repost_sightings WHERE x_post_id=?').get(xPostId) as {originalId:string}|undefined;
  return sighting?storedPostByXId(sighting.originalId)||stored:stored;
}

function sendPostFetch(client:SocketClient,xPostId:string,priority:'interactive'|'background'='interactive',forceOverwrite=false) {
  if(!mayFetch(client.instanceId)){if(client.kind==='x-api')waitingForApi.add(client);return false}
  if(client.kind==='x-api'&&!client.ready)return
  const job=db.prepare('SELECT run_id,requested_at FROM post_fetch_jobs WHERE x_post_id=?').get(xPostId)
  const runId=job?.run_id
  client.ws.send(JSON.stringify({type:'post.fetch.request',xPostId,priority,forceOverwrite,...client.kind==='x-api'?{runId,requestedAt:job?.requested_at}:{}}));
}

function sendArticleRefresh(client:SocketClient,task:NonNullable<ReturnType<typeof articleRefreshTask>>) {
  if(!mayFetch(client.instanceId))return false;
  if(!client.articleRefreshV1 || (client.kind==='x-api' && !client.ready) || !ownsLease(client) ||
      !instanceEnabled(client.instanceId) || !articleRefreshJobs.canDispatch(task,client.instanceId))return;
  const updated=db.prepare("UPDATE crawl_runs SET collector_owner_id=?,collector_instance=? WHERE run_key=? AND collector_instance_id=? AND trigger_type='on_demand_article' AND status='running'").run(client.ownerId,client.instance??null,task.taskId,client.instanceId);
  if(!updated.changes)return;
  client.ws.send(JSON.stringify({type:'article.fetch',...task}));
}

function pushPendingPostFetches(client:SocketClient,queuedOnly=false) {
  if(!mayFetch(client.instanceId)){if(client.kind==='x-api')waitingForApi.add(client);return false}
  const staleBefore=new Date(Date.now()-120_000).toISOString();
  db.prepare(`UPDATE post_fetch_jobs SET status='queued',updated_at=? WHERE status='fetching' AND updated_at<? AND collector_instance_id=?`).run(nowIso(),staleBefore,client.instanceId);
  const jobs=db.prepare(`SELECT r.run_key AS runKey,r.trigger_type AS triggerType,j.x_post_id AS xPostId,j.force_overwrite AS forceOverwrite,
      CASE WHEN j.manual_requested_at IS NOT NULL OR r.trigger_type='on_demand_article' THEN 'interactive' ELSE 'background' END AS priority
    FROM post_fetch_jobs j LEFT JOIN crawl_runs r ON r.id=j.run_id WHERE j.status IN ('queued','fetching') AND coalesce(j.collector_instance_id,1)=?
      AND (?=0 OR j.status='queued') ORDER BY priority DESC,COALESCE(j.manual_requested_at,j.requested_at),j.x_post_id LIMIT 100`).all(client.instanceId,+queuedOnly) as Array<{runKey:string;triggerType:string;xPostId:string;forceOverwrite:number;priority:'interactive'|'background'}>;
  for(const job of jobs){if(job.triggerType==='on_demand_article'){const task=articleRefreshTask(job.runKey);if(task)sendArticleRefresh(client,task);}else sendPostFetch(client,job.xPostId,job.priority,job.forceOverwrite===1);}
}

function normalizeAuthorHandle(value:string) {
  const handle=value.trim().replace(/^@/,'');
  return /^[A-Za-z0-9_]{1,32}$/.test(handle)?`@${handle}`:null;
}

function sendAuthorFetch(client:SocketClient,authorHandle:string,runId:number) {
  if(!mayFetch(client.instanceId))return false;
  const job=db.prepare('SELECT run_id,before_id,x_user_id FROM author_fetch_jobs WHERE run_id=? AND collector_instance_id=?').get(runId,client.instanceId)
  if(!job)return
  if(job.before_id&&!client.authorHistoryV1){
    if(client.ackedRevision!==undefined||client.ready)failAuthorFetch(authorHandle,'请升级采集器后再补抓历史',runId)
    return
  }
  client.ws.send(JSON.stringify({type:'author.fetch.request',authorHandle,screenLimit:job.before_id?1:2,
    ...(job.x_user_id?{userId:job.x_user_id}:{}),...(client.kind==='x-api'||job.before_id?{runId:job.run_id}:{}),...(job.before_id?{beforeId:job.before_id}:{})}));
}

function pushPendingAuthorFetches(client:SocketClient,historyOnly=false) {
  const stamp=nowIso();
  const staleBefore=new Date(Date.now()-120_000).toISOString();
  db.prepare(`UPDATE author_fetch_jobs SET status='queued',updated_at=? WHERE status='fetching' AND updated_at<? AND collector_instance_id=?`).run(stamp,staleBefore,client.instanceId);
  const jobs=db.prepare(`SELECT run_id runId,author_handle AS authorHandle FROM author_fetch_jobs WHERE status IN ('queued','fetching') AND coalesce(collector_instance_id,1)=? AND (?=0 OR before_id IS NOT NULL) ORDER BY requested_at LIMIT 20`).all(client.instanceId,Number(historyOnly)) as Array<{authorHandle:string;runId:number}>;
  for(const job of jobs)sendAuthorFetch(client,job.authorHandle,job.runId);
}

function authorFetchStatus(authorHandle:string,userId:string|null=null) {
  const job=db.prepare(`SELECT run_id AS runId,before_id AS beforeId,collector_instance_id AS collectorInstanceId,author_handle AS authorHandle,status,requested_at AS requestedAt,updated_at AS updatedAt,last_error AS error,observed_count AS observedCount FROM author_fetch_jobs
    WHERE x_user_id=? OR (x_user_id IS NULL AND author_handle=? COLLATE NOCASE AND (? IS NULL OR status IN ('queued','fetching')))
    ORDER BY status IN ('queued','fetching') DESC, updated_at DESC LIMIT 1`).get(userId,authorHandle,userId) as Record<string,unknown>|undefined;
  if(!job)return{status:'idle',authorHandle,observedCount:0,collectorInstanceId:undefined};
  return{...job,collectorInstanceId:job.collectorInstanceId,status:['queued','fetching'].includes(String(job.status))&&!clients.has(Number(job.collectorInstanceId||1))?'waiting_collector':job.status};
}

function requestAuthorFetch(authorHandle:string,instanceId:number,beforeId:string|null=null,userId:string|null=null) {
  const current=authorFetchStatus(authorHandle,userId);
  if(db.prepare("SELECT 1 FROM author_fetch_jobs WHERE status IN ('queued','fetching') AND author_handle=? AND x_user_id IS NOT ?").get(authorHandle,userId))
    return {status:'busy',error:'同账号已有任务，请完成后重试'}
  // Classification is tracked per run. A captured page need not block the
  // next older cursor while its posts wait for the model.
  const capturedPage=beforeId!==null&&current.status==='classifying'&&'beforeId' in current&&current.beforeId!==beforeId
  if(!capturedPage&&['queued','fetching','classifying','waiting_collector'].includes(String(current.status))){
    if(('beforeId' in current&&current.beforeId!==beforeId)||Number(current.collectorInstanceId||1)!==instanceId)return {status:'busy',error:'此作者正在补抓，请完成后重试'}
    return current
  }
  if(Number((db.prepare("SELECT count(*) AS count FROM author_fetch_jobs WHERE status IN ('queued','fetching') AND collector_instance_id=?").get(instanceId) as {count:number}).count)>=20)return{status:'queue_full',error:'作者抓取队列已满，请稍后重试'};
  const stamp=nowIso();
  const runId=createAuthorRun(authorHandle,stamp,instanceId,beforeId?1:2);
  const key=userId?'(x_user_id) WHERE x_user_id IS NOT NULL':'(author_handle) WHERE x_user_id IS NULL'
  db.prepare(`INSERT INTO author_fetch_jobs(author_handle,status,requested_at,updated_at,last_error,observed_count,run_id,collector_instance_id,before_id,x_user_id) VALUES(?,'queued',?,?,NULL,0,?,?,?,?) ON CONFLICT `+key+` DO UPDATE SET author_handle=excluded.author_handle,before_id=excluded.before_id,collector_instance_id=excluded.collector_instance_id,status='queued',requested_at=excluded.requested_at,updated_at=excluded.updated_at,last_error=NULL,observed_count=0,run_id=excluded.run_id`).run(authorHandle,stamp,stamp,runId,instanceId,beforeId,userId);
  const client=clients.get(instanceId);
  if(client)sendAuthorFetch(client,authorHandle,runId);
  return authorFetchStatus(authorHandle,userId);
}

function translationCandidateSql(alias='posts') {
  const language=`lower(replace(COALESCE(NULLIF(trim(${alias}.source_language),''),'und'),'_','-'))`;
  const target=getTranslationLanguage();
  const sources = [...translationLanguages, 'zh', 'und', 'mul', 'in'];
  return '('+sources.filter(code=>normalizeLanguage(code)!==target).map(code=>`(${language}='${code}' OR ${language} LIKE '${code}-%')`).join(' OR ')+')';
}

function queuePostTranslation(postId:number,parentRunId:number|null,stamp:string) {
  const post=db.prepare(`SELECT x_post_id AS xPostId,source_language AS sourceLanguage,post_translation AS postTranslation,translation_status AS translationStatus FROM posts WHERE id=?`).get(postId) as {xPostId:string;sourceLanguage:string|null;postTranslation:string|null;translationStatus:string|null}|undefined;
  if(!post||!isTranslationCandidate(post.sourceLanguage,post.xPostId,getTranslationLanguage())||post.postTranslation||post.translationStatus==='skipped')return null;
  if(post.translationStatus==='translating')return null;
  if(post.translationStatus!=='queued')db.prepare(`UPDATE posts SET translation_status='queued',translation_error=NULL,translation_requested_at=?,translation_run_id=NULL,translation_operation_id=NULL,translation_parent_run_id=?,updated_at=? WHERE id=?`).run(stamp,parentRunId,stamp,postId);
  return post.xPostId;
}

function requestPostTranslation(id:number,retranslate:boolean) {
  const post=db.prepare(`SELECT x_post_id AS xPostId,source_language AS sourceLanguage,translation_status AS translationStatus,
    translation_skip_reason AS translationSkipReason FROM posts WHERE id=?`).get(id) as
    {xPostId:string;sourceLanguage:string|null;translationStatus:string|null;translationSkipReason:string|null}|undefined;
  const current=readPostTranslation(id);
  if(!post||!current)throw new Error('帖子不存在');
  const target=getTranslationLanguage();
  if(current.translation && (!retranslate || current.translationTarget===target))return {
    xPostId:post.xPostId,status:'ready',translation:current.translation,
    translationTarget:current.translationTarget,translationCursor:current.translationCursor,
  };
  if(!canRequestTranslation(post,target)) {
    const reason=normalizeLanguage(post.sourceLanguage)===target?(target==='zh'?'chinese':'same_language'):post.translationSkipReason||'unsupported';
    return {xPostId:post.xPostId,status:'skipped',reason};
  }
  if (!models.status('translation').configured) return {status:'failed',error:'Server 的帖子翻译模型尚未配置'};
  const unavailable=postAiWorker.manualError();
  if(unavailable)return {status:'failed',error:unavailable};
  const stamp=nowIso();
  if (!['queued','translating'].includes(post.translationStatus||'')) {
    // Persist replacement intent across restarts without touching the old translation or offset.
    db.prepare(`UPDATE posts SET translation_status='queued',translation_error=NULL,translation_requested_at=?,
      feature=CASE WHEN post_translation IS NOT NULL THEN json_set(CASE WHEN json_valid(feature) THEN feature ELSE '{}' END,
        '$.translationRequestedTarget',?) ELSE feature END,
      translation_run_id=NULL,translation_operation_id=NULL,translation_parent_run_id=NULL,translation_manual=1,updated_at=? WHERE id=?`).run(stamp,target,stamp,id);
  } else {
    db.prepare('UPDATE posts SET translation_manual=1 WHERE id=?').run(id);
  }
  postAiWorker.wake();
  return {...current,error:null,status:post.translationStatus==='translating'?'translating':'queued'};
}

function createContextRun(stamp:string,instanceId:number) {
  const source=db.prepare(`SELECT id FROM crawl_sources WHERE source_key='system-context-posts'`).get() as {id:number}|undefined;
  if(!source)throw new Error('按需抓取系统来源不存在');
  const client=clients.get(instanceId);
  const run=db.prepare(`INSERT INTO crawl_runs(run_key,collector_owner_id,collector_instance,settings_revision,trigger_type,scheduled_at,started_at,status,extractor_version,filter_version,created_at) VALUES(?,?,?,?, 'on_demand_context',?,?,'running','collector-v3-json','context-direct',?)`).run(`context-${crypto.randomUUID()}`,client?.ownerId||'waiting-collector',client?.instance??null,settingsRevision(),stamp,stamp,stamp);
  const runId=Number(run.lastInsertRowid);db.prepare('UPDATE crawl_runs SET collector_instance_id=? WHERE id=?').run(instanceId,runId);
  db.prepare(`INSERT INTO crawl_run_sources(run_id,source_id,status,screen_limit,reached_committed_watermark,created_at) VALUES(?,?,'queued',7,NULL,?)`).run(runId,source.id,stamp);
  return runId;
}

function createAuthorRun(authorHandle:string,stamp:string,instanceId:number,screenLimit:number) {
  const source=db.prepare(`SELECT id FROM crawl_sources WHERE source_key='system-context-posts'`).get() as {id:number}|undefined;
  if(!source)throw new Error('按需抓取系统来源不存在');
  const client=clients.get(instanceId);
  const run=db.prepare(`INSERT INTO crawl_runs(run_key,collector_owner_id,collector_instance,settings_revision,trigger_type,scheduled_at,started_at,status,extractor_version,filter_version,created_at) VALUES(?,?,?,?, 'on_demand_author',?,?,'running','collector-v3-json','rules-v2+luna-v2',?)`).run(`author-${authorHandle.slice(1).toLowerCase()}-${crypto.randomUUID()}`,client?.ownerId||'waiting-collector',client?.instance??null,settingsRevision(),stamp,stamp,stamp);
  const runId=Number(run.lastInsertRowid);db.prepare('UPDATE crawl_runs SET collector_instance_id=? WHERE id=?').run(instanceId,runId);
  db.prepare(`INSERT INTO crawl_run_sources(run_id,source_id,status,screen_limit,reached_committed_watermark,created_at) VALUES(?,?,'queued',?,NULL,?)`).run(runId,source.id,screenLimit,stamp);
  return runId;
}

function failContextRun(runId:number|undefined,error:string,errorCode='CONTEXT_FETCH_FAILED',detail:string|null=null,retryable=1,stage='browser',attempt=0) {
  if(!runId)return;
  const stamp=nowIso();
  const source=db.prepare(`SELECT id FROM crawl_run_sources WHERE run_id=? LIMIT 1`).get(runId) as {id:number}|undefined;
  if(source)db.prepare(`UPDATE crawl_run_sources SET status='failed',finished_at=? WHERE id=? AND status IN ('queued','running')`).run(stamp,source.id);
  db.prepare(`UPDATE crawl_runs SET status='failed',finished_at=? WHERE id=? AND status='running'`).run(stamp,runId);
  db.prepare(`INSERT INTO crawl_events(run_id,run_source_id,occurred_at,severity,stage,error_code,message,technical_detail,retryable,retry_attempt) VALUES(?,?,?,'error',?,?,?,?,?,?)`).run(runId,source?.id??null,stamp,stage,errorCode,error,detail,retryable,attempt);
}

function postFetchStatus(xPostId:string) {
  const job=db.prepare(`SELECT collector_instance_id AS collectorInstanceId,status,last_error AS lastError,force_overwrite AS forceOverwrite FROM post_fetch_jobs WHERE x_post_id=?`).get(xPostId) as {collectorInstanceId:number;status:string;lastError:string|null;forceOverwrite:number}|undefined;
  if(job&&['queued','fetching'].includes(job.status))return{collectorInstanceId:job.collectorInstanceId,status:clients.has(Number(job.collectorInstanceId||1))?job.status:'waiting_collector',error:job.lastError,forceOverwrite:job.forceOverwrite===1};
  if(job?.status==='failed'||job?.status==='deleted'||job?.status==='exhausted')return{status:'failed',error:job.lastError,forceOverwrite:job.forceOverwrite===1};
  const existing=resolvedPostForFetch(xPostId);
  if(existing)return readyPostPayload(existing);
  return{status:'idle',error:null,forceOverwrite:false};
}

function manualPostFetchQueueFull(instanceId:number) {
  return Number((db.prepare(`SELECT count(*) AS count FROM post_fetch_jobs
    WHERE status IN ('queued','fetching') AND manual_requested_at IS NOT NULL AND COALESCE(collector_instance_id,1)=?`).get(instanceId) as {count:number}).count)>=10;
}

function requestPostFetch(xPostId:string,forceOverwrite=false,instanceId=1,resolveRepost=false) {
  const stamp=nowIso();
  const client=clients.get(instanceId);
  const queueFull={status:'queue_full',error:'手动补抓队列已满，请稍后重试'};
  const result=immediate(()=>{
    const job=db.prepare(`SELECT j.status,j.last_error AS lastError,j.force_overwrite AS forceOverwrite,
        j.manual_requested_at AS manualRequestedAt,r.trigger_type AS triggerType
      FROM post_fetch_jobs j LEFT JOIN crawl_runs r ON r.id=j.run_id WHERE j.x_post_id=?`).get(xPostId) as
        {status:string;lastError:string|null;forceOverwrite:number;manualRequestedAt:string|null;triggerType:string|null}|undefined;
    if(job?.status==='deleted'&&!forceOverwrite)return{response:{status:'failed',error:job.lastError,forceOverwrite:false}};
    if(job&&['queued','fetching'].includes(job.status)){
      if(Number(db.prepare('SELECT collector_instance_id FROM post_fetch_jobs WHERE x_post_id=?').get(xPostId)?.collector_instance_id||1)!==instanceId)return{response:{status:'busy',error:'其他实例正在补抓该帖，请等待完成'}}
      if(job.triggerType==='on_demand_article')return{response:{status:'busy',error:'该原帖正在刷新文章，请完成后再试'}};
      const promote=job.status==='queued'&&!job.manualRequestedAt;
      if(promote&&manualPostFetchQueueFull(instanceId))return{response:queueFull};
      const overwrite=forceOverwrite||job.forceOverwrite===1;
      const dispatch=promote||(forceOverwrite&&job.forceOverwrite!==1);
      if(dispatch)db.prepare(`UPDATE post_fetch_jobs SET manual_requested_at=?,force_overwrite=?,updated_at=? WHERE x_post_id=?`)
        .run(promote?stamp:job.manualRequestedAt,overwrite?1:0,stamp,xPostId);
      return{response:{status:client?job.status:'waiting_collector',error:job.lastError,forceOverwrite:overwrite},dispatch,overwrite};
    }
    if(job?.status==='success'&&!forceOverwrite){
      const existing=resolvedPostForFetch(xPostId);
      // A successful capture of the wrapper alone did not resolve its original.
      // Reuse redirects and complete snapshots, and never force an overwrite.
      if(existing){
        if(!resolveRepost||existing.xPostId!==xPostId||existing.isRepost!==1)return{response:readyPostPayload(existing)};
        const original=json<StoredQuotePost|null>(existing.repostPostJson as string|null,null);
        if(original&&isXPostId(original.xPostId)&&original.xPostId!==xPostId
          &&(typeof original.text==='string'||original.mediaItems?.length))return{response:readyPostPayload(existing)};
      }
    }
    if(manualPostFetchQueueFull(instanceId))return{response:queueFull};
    const runId=createContextRun(stamp,instanceId);
    db.prepare(`INSERT INTO post_fetch_jobs(x_post_id,status,requested_at,updated_at,last_error,run_id,force_overwrite,manual_requested_at,collector_instance_id)
      VALUES(?,'queued',?,?,NULL,?,?,?,?) ON CONFLICT(x_post_id) DO UPDATE SET collector_instance_id=excluded.collector_instance_id,status='queued',requested_at=excluded.requested_at,
      updated_at=excluded.updated_at,last_error=NULL,run_id=excluded.run_id,force_overwrite=excluded.force_overwrite,manual_requested_at=excluded.manual_requested_at`)
      .run(xPostId,stamp,stamp,runId,forceOverwrite?1:0,stamp,instanceId);
    return{response:{status:client?'queued':'waiting_collector',error:null,forceOverwrite},dispatch:true,overwrite:forceOverwrite};
  });
  if(client&&result.dispatch)sendPostFetch(client,xPostId,'interactive',result.overwrite);
  return result.response;
}

function queueScheduledThreadFetches(runId:number,xPostIds:string[],instanceId=Number(db.prepare("SELECT collector_instance_id FROM crawl_runs WHERE id=?").get(runId)?.collector_instance_id||1)) {
  if(xPostIds.length===0||!instanceEnabled(instanceId))return;
  const stamp=nowIso();
  const insert=db.prepare(`INSERT OR IGNORE INTO post_fetch_jobs(x_post_id,status,requested_at,updated_at,last_error,run_id,collector_instance_id) VALUES(?,'queued',?,?,NULL,?,?)`);
  const client=clients.get(instanceId);
  for(const xPostId of xPostIds){
    if(!apiPostDue(instanceId,xPostId,stamp))continue;
    const result=insert.run(xPostId,stamp,stamp,runId,instanceId);
    if(result.changes&&client)sendPostFetch(client,xPostId,'background');
  }
}

// Keep unresolved references on the capturing instance through capacity
// limits, collector disconnects and the normal failure cooldown.
function rememberReferenceTargets(ids:string[],instanceId:number,runId:number){
  if(ids.length)db.prepare(`INSERT OR IGNORE INTO x_instance_backfill(x_post_id,own_capture,collector_instance_id,run_id)
    SELECT k.value,0,?,? FROM json_each(?) k WHERE NOT EXISTS
      (SELECT 1 FROM x_instance_backfill b WHERE b.collector_instance_id=? AND b.x_post_id=k.value AND b.own_capture=0)`)
    .run(instanceId,runId,JSON.stringify(ids),instanceId);
}

// Only remove reference intents. A queued post_fetch_job may already be in
// the Collector's local queue, and own_capture also covers thread fetches.
function clearResolvedReferences(keys:string[],instanceId:number){
  if(!keys.length)return;
  // Probe the pending targets first. Only read the capture JSON for an actual match.
  db.prepare(`DELETE FROM x_instance_backfill WHERE rowid IN (
    SELECT b.rowid FROM json_each(?) k
    CROSS JOIN x_instance_backfill b ON b.collector_instance_id=? AND b.x_post_id=k.value AND b.own_capture=0
    CROSS JOIN posts p ON p.x_post_id=b.x_post_id
    WHERE p.extractor_version<>'quoted-snapshot' AND
      CASE WHEN json_valid(p.raw_capture_json) THEN json_extract(p.raw_capture_json,'$.extractionMethod') END IS NOT 'repost_original')`)
    .run(JSON.stringify(keys),instanceId);
}

function rememberReferences(keys:string[],instanceId:number,runId:number){
  clearResolvedReferences(keys,instanceId);
  const refs=missingPostReferences(db,keys);
  rememberReferenceTargets(refs.ids,instanceId,runId);
  return refs;
}

function apiPostDue(iid:number,id:string,stamp:string) {
  return !db.prepare(`SELECT 1 FROM x_api_post_retry WHERE collector_instance_id=? AND x_post_id=?
    AND (stopped IS NOT NULL OR retry_at>?)`).get(iid,id,stamp)
}

function queueAutomaticOriginalFetches(xPostIds:string[],maximumPending=20,instanceId=1) {
  if(!xPostIds.length||!instanceEnabled(instanceId))return [];
  const systemRun=db.prepare(`SELECT id FROM crawl_runs WHERE run_key='system-context-posts'`).get() as {id:number}|undefined;
  if(!systemRun)return [];
  const pending=Number((db.prepare(`SELECT count(*) AS count FROM post_fetch_jobs WHERE run_id=? AND status IN ('queued','fetching') AND COALESCE(collector_instance_id,1)=?`).get(systemRun.id,instanceId) as {count:number}).count);
  const capacity=Math.max(0,maximumPending-pending);
  if(capacity===0)return [];
  const stamp=nowIso();const seen=new Set<string>();const candidates:string[]=[];const retryBefore=Date.now()-automaticOriginalRetryMs;
  for(const xPostId of xPostIds){
    if(candidates.length>=capacity)break;
    if(!isXPostId(xPostId)||seen.has(xPostId))continue;
    seen.add(xPostId);
    const existing=db.prepare("SELECT extractor_version AS extractorVersion,CASE WHEN json_valid(raw_capture_json) THEN json_extract(raw_capture_json,'$.extractionMethod') END AS extractionMethod FROM posts WHERE x_post_id=?").get(xPostId) as {extractorVersion:string;extractionMethod:string|null}|undefined;
    if(existing&&existing.extractorVersion!=='quoted-snapshot'&&existing.extractionMethod!=='repost_original')continue;
    if(!apiPostDue(instanceId,xPostId,stamp))continue;
    const job=db.prepare(`SELECT status,updated_at AS updatedAt FROM post_fetch_jobs WHERE x_post_id=?`).get(xPostId) as {status:string;updatedAt:string}|undefined;
    if(job){
      if(job.status!=='failed'||!Number.isFinite(Date.parse(job.updatedAt))||Date.parse(job.updatedAt)>retryBefore)continue;
      const reset=db.prepare(`UPDATE post_fetch_jobs SET status='queued',requested_at=?,updated_at=?,last_error=NULL,run_id=?,force_overwrite=0,collector_instance_id=? WHERE x_post_id=? AND status='failed' AND coalesce(collector_instance_id,1)=?`).run(stamp,stamp,systemRun.id,instanceId,xPostId,instanceId);
      if(reset.changes){candidates.push(xPostId);const client=clients.get(instanceId);if(client)sendPostFetch(client,xPostId,'background');}
      continue;
    }
    candidates.push(xPostId);
  }
  queueScheduledThreadFetches(systemRun.id,candidates.filter((xPostId)=>!db.prepare(`SELECT 1 FROM post_fetch_jobs WHERE x_post_id=?`).get(xPostId)),instanceId);
  return candidates;
}

// Discovery is independent of reader filters; bounded scans do not block HTTP.
const discoverTimelineRoots=createTimelineRootDiscovery(db);
async function queueMissingTimelineRoots() {
  const retryBefore=new Date(Date.now()-automaticOriginalRetryMs).toISOString();
  const ids=await discoverTimelineRoots(retryBefore,()=>!maintenanceActive());
  if(!maintenanceActive())for(const id of ids){
    const ref=db.prepare(`SELECT x_post_id FROM timeline_entries WHERE parent_x_post_id=?
      ORDER BY self_eligible DESC,own_at DESC,x_post_id DESC LIMIT 1`).get(id)
      ??db.prepare('SELECT x_post_id FROM posts WHERE quoted_x_post_id=? ORDER BY id LIMIT 1').get(id);
    const iid=ref&&articleOrigin(db,String(ref.x_post_id));
    if(iid)queueAutomaticOriginalFetches([id],20,iid);
  }
}

function replacesFlattenedXArticle(text:string,links:StoredLink[]) {
  const article=links.find((link)=>link.cardType==='x_article');
  if(!article)return false;
  const flattened=[article.title,article.description].filter((value):value is string=>Boolean(value?.trim())).join('\n\n');
  const normalized=(value:string)=>value.replace(/\s+/g,' ').trim();
  return Boolean(flattened&&normalized(text)===normalized(flattened));
}

function applyVideoScoreFloor(xPostId: string) {
  // Only opt-in posts belong to the new policy; legacy scores must remain untouched.
  db.prepare(`UPDATE posts SET quality_score=6,updated_at=? WHERE x_post_id=? AND score_policy_version=1
    AND (quality_score IS NULL OR quality_score<6) AND ${videoPredicate('media_type')}`).run(nowIso(),xPostId);
}

function initializePostScore(postId: number) {
  db.prepare(`UPDATE posts SET score_policy_version=1,score_pending=1,
    quality_score=CASE WHEN ${videoPredicate('media_type')} THEN 6 END WHERE id=?`).run(postId);
}

function upsertContextObservation(item:ReturnType<typeof normalizeObservation>,sourceId:number,runId:number,stamp:string,forceOverwrite=false,contextCollectorInstanceId?:number) {
  const existing=db.prepare(`SELECT id,x_author_id,body_rich_json,quote_post_json,extractor_version FROM posts WHERE x_post_id=?`).get(item.xPostId) as {id:number;x_author_id:string|null;body_rich_json:string;quote_post_json:string|null;extractor_version:string}|undefined;
  if(existing){
    if(existing.x_author_id && item.authorId && existing.x_author_id!==item.authorId)
      return {id:existing.id,inserted:false}
    recordPostAuthor(existing.id,item,stamp)
    // Force means fetch again. Keep richer data when an upstream is incomplete.
    const oldBody=json<StoredBody>(existing.body_rich_json,{});const oldLinks=Array.isArray(oldBody.links)?oldBody.links:[];
    const staleArticlePayload=oldLinks.some((link)=>link.cardType==='x_article')&&!item.links.some((link)=>link.cardType==='x_article');
    const replaceBody=!staleArticlePayload&&((forceOverwrite&&!item.bodyTruncated&&!!item.bodyText&&item.bodyText!==oldBody.text&&item.extractionMethod!=='x-api-v2')||(existing.extractor_version==='quoted-snapshot'&&item.extractionMethod!=='quoted-snapshot'&&Boolean(item.bodyText))||unicodeLength(item.bodyText)>unicodeLength(oldBody.text||'')||replacesFlattenedXArticle(oldBody.text||'',item.links));
    const mergedLinks=mergeLinks(oldLinks,item.links);
    // A manual post fetch can enrich the post, but cannot supply a different
    // instance's article body or replace its figures.
    const incomingInstance = item.articleText && (contextCollectorInstanceId ??
      db.prepare('SELECT collector_instance_id AS iid FROM crawl_runs WHERE id=?').get(runId)?.iid);
    const ownArticle = !!incomingInstance && incomingInstance===articleOrigin(db,String(item.xPostId));
    const replaceArticle=ownArticle && unicodeLength(item.articleText)>unicodeLength(oldBody.articleText||'');
    const nextBody=JSON.stringify({contextCollectorInstanceId:oldBody.contextCollectorInstanceId,text:replaceBody?item.bodyText:oldBody.text||'',articleImages:ownArticle?mergeArticleImages(oldBody,item,replaceArticle):oldBody.articleImages,articleText:replaceArticle?item.articleText:oldBody.articleText||'',articleTruncated:replaceArticle?item.articleTruncated:oldBody.articleTruncated,articleOriginalLength:replaceArticle?item.articleOriginalLength:oldBody.articleOriginalLength,truncated:replaceBody?item.bodyTruncated:oldBody.truncated===true,originalLength:replaceBody?item.bodyOriginalLength:oldBody.originalLength??unicodeLength(oldBody.text||''),links:mergedLinks});
    const previousQuote=json<StoredQuotePost|null>(existing.quote_post_json,null)
    // An authoritative direct capture can remove an unlinked legacy text preview.
    const mergedQuote=forceOverwrite&&item.extractionMethod==='x_post_json'&&!previousQuote?.xPostId&&!item.quotePost?null:mergeQuotePost(previousQuote,item.quotePost);
    if(replaceBody)db.prepare("UPDATE posts SET post_translation=NULL,translation_status=CASE WHEN translation_manual=1 THEN 'queued' ELSE NULL END,translation_language=NULL,translation_skip_reason=NULL,translation_error=NULL WHERE id=?").run(existing.id);
    db.prepare(`UPDATE posts SET author_name=COALESCE(?,author_name),author_handle=COALESCE(?,author_handle),author_avatar_url=COALESCE(?,author_avatar_url),source_language=COALESCE(?,source_language),body_rich_json=?,raw_capture_json=?,extractor_version='collector-v3-json',media_json=CASE WHEN ? THEN ? ELSE media_json END,quote_post_json=?,reply_to_x_post_id=COALESCE(?,reply_to_x_post_id),source_url=COALESCE(?,source_url),published_at=COALESCE(?,published_at),updated_at=? WHERE id=?`).run(item.authorName,item.authorHandle,item.authorAvatarUrl,item.sourceLanguage,nextBody,storedRawCapture(item),item.mediaItems.length?1:0,JSON.stringify(item.mediaItems),mergedQuote?JSON.stringify(mergedQuote):null,item.replyToXPostId,item.sourceUrl,item.publishedAt,stamp,existing.id);
    syncPostContent(db,existing.id);
    upsertRepostSnapshot(existing.id,item.repostPost,stamp);
    writeQuotedXPostId(String(item.xPostId),quotedXPostIdOf(mergedQuote??item.quotePost,item.xPostId));
    applyVideoScoreFloor(String(item.xPostId));
    return{id:existing.id,inserted:false};
  }
  const result=db.prepare(`INSERT INTO posts(x_post_id,reply_to_x_post_id,first_seen_run_id,first_source_id,source_ids_json,author_name,author_handle,author_avatar_url,source_language,body_rich_json,raw_capture_json,media_json,quote_post_json,source_url,published_at,collected_at,category,status,extractor_version,filter_version,media_download_status,context_only,created_at,updated_at) VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,'collector-v3-json','context-direct','pending',1,?,?)`).run(item.xPostId,item.replyToXPostId,runId,sourceId,JSON.stringify([sourceId]),item.authorName,item.authorHandle,item.authorAvatarUrl,item.sourceLanguage,storedBody(item,contextCollectorInstanceId),storedRawCapture(item),JSON.stringify(item.mediaItems),item.quotePost?JSON.stringify(item.quotePost):null,item.sourceUrl,item.publishedAt,stamp,authorFallback(item.authorId,null),'unclassified',stamp,stamp);
  recordPostAuthor(Number(result.lastInsertRowid),item,stamp)
  syncPostContent(db,Number(result.lastInsertRowid));
  upsertRepostSnapshot(Number(result.lastInsertRowid),item.repostPost,stamp);
  writeQuotedXPostId(String(item.xPostId),quotedXPostIdOf(item.quotePost,item.xPostId));
  initializePostScore(Number(result.lastInsertRowid));
  return{id:Number(result.lastInsertRowid),inserted:true};
}

// The author list owns the wrapper. Store the nested original separately
// for /posts/x/:id, without promoting it or hiding the wrapper via a sighting.
function storeAuthorRepost(observed:NormalizedObservation,sourceId:number,runId:number,stamp:string,instanceId:number,targets:Set<string>){
  const nested=observed.repostPost;
  if(!isXPostId(nested?.xPostId)||nested.xPostId===observed.xPostId||isBlockedAuthor(nested.authorHandle,nested.authorId))return;
  const {item,pure}=storedRepostObservation(observed);
  if(!pure||!(item.bodyText.trim()||item.articleText.trim()||item.mediaItems.length||item.links.length)){
    targets.add(nested.xPostId);
    return;
  }
  const current=db.prepare(`SELECT extractor_version,
    CASE WHEN json_valid(raw_capture_json) THEN json_extract(raw_capture_json,'$.extractionMethod') END AS method
    FROM posts WHERE x_post_id=?`).get(item.xPostId);
  if(!current)upsertContextObservation(item,sourceId,runId,stamp,false,instanceId);
  else if(current.method!=='repost_original'){
    if(current.extractor_version==='quoted-snapshot')targets.add(item.xPostId);
    return;
  }
  if(item.replyToXPostId&&item.replyToXPostId!==observed.xPostId)targets.add(item.replyToXPostId);
  if(nested.isReply===undefined||(item.isReply&&!item.replyToXPostId)||
      item.bodyTruncated||item.articleTruncated||item.linksTruncated)targets.add(item.xPostId);
}

function ingestAuthorPosts(input:Record<string,unknown>,instanceId:number) {
  const authorHandle=typeof input.authorHandle==='string'?normalizeAuthorHandle(input.authorHandle):null;
  if(!authorHandle)throw new Error('作者标识无效');
  const observations=(Array.isArray(input.observations)?input.observations.slice(0,100):[]).map((item)=>normalizeObservation(item as Observation));


  return immediate(()=>{
    const job=db.prepare(`SELECT status,run_id AS runId,before_id AS beforeId,x_user_id userId FROM author_fetch_jobs WHERE author_handle=? COLLATE NOCASE AND status IN ('queued','fetching') AND collector_instance_id=?`).get(authorHandle,instanceId) as {userId:string|null;status:string;runId:number|null;beforeId:string|null}|undefined;
    if(!job||!['queued','fetching'].includes(job.status))throw new Error('作者抓取任务不存在或已经结束');
    const matching=observations.filter(item=>item.xPostId && (job.userId
      ? item.authorId===job.userId : item.authorHandle?.toLowerCase()===authorHandle.toLowerCase()))
    if(job.beforeId){
      if(input.runId!==job.runId||!Array.isArray(input.observations)||matching.length!==input.observations.length||
         matching.some(row=>!isXPostId(row.xPostId)||BigInt(row.xPostId!)>=BigInt(job.beforeId!)))throw Error('历史抓取结果不符合当前作者或时间范围')
    }else if(!matching.length&&!input.apiEmpty)throw new Error('作者时间线响应中没有该作者的帖子');
    const source=db.prepare(`SELECT id FROM crawl_sources WHERE source_key='system-context-posts'`).get() as {id:number}|undefined;
    const run=job.runId?db.prepare(`SELECT id FROM crawl_runs WHERE id=? AND trigger_type='on_demand_author' AND status='running'`).get(job.runId) as {id:number}|undefined:undefined;
    if(!source||!run)throw new Error('按需抓取系统记录不存在');
    const stamp=nowIso();let insertedCount=0;const candidateIds:number[]=[];
    const targets=new Set<string>();
    for(const item of matching){
      const stored=upsertContextObservation(item,source.id,run.id,stamp)
      if(stored.inserted)insertedCount++
      candidateIds.push(stored.id)
      for(const target of [item.replyToXPostId,item.quotePost?.xPostId]){
        if(isXPostId(target)&&target!==item.xPostId)targets.add(target);
      }
      if(item.repostPost)storeAuthorRepost({...item,xPostId:item.xPostId!},source.id,run.id,stamp,instanceId,targets);
    }
    rememberReferenceTargets([...targets],instanceId,run.id);
    const captured=matching.flatMap(item=>item.repostPost?.xPostId?[item.xPostId!,item.repostPost.xPostId]:[item.xPostId!]);
    clearResolvedReferences([...captured,...targets],instanceId);
    const addMember=db.prepare('INSERT OR IGNORE INTO author_fetch_members(run_id,post_id) VALUES(?,?)');
    for(const id of candidateIds)addMember.run(run.id,id);
    db.prepare(`UPDATE author_fetch_jobs SET status='classifying',updated_at=?,last_error=NULL,observed_count=? WHERE run_id=?`).run(stamp,matching.length,run.id);
    db.prepare(`UPDATE crawl_run_sources SET status='success',started_at=COALESCE(started_at,?),finished_at=?,
      screens_processed=?,observed_count=?,unique_new_count=?,duplicate_count=? WHERE run_id=?`).run(stamp,stamp,job.beforeId?1:2,matching.length,insertedCount,matching.length-insertedCount,run.id);
    db.prepare(`UPDATE crawl_runs SET status='success',finished_at=?,post_ai_status='queued' WHERE id=?`).run(stamp,run.id);
    refreshRunPostAi(run.id);
    postAiWorker.wake();
    return {stored:true,authorHandle,runId:run.id,observedCount:matching.length,insertedCount};
  });
}

function failAuthorFetch(authorHandle:string,error:string,runId?:number|null) {
  const stamp=nowIso();const job=db.prepare(`SELECT run_id AS runId FROM author_fetch_jobs WHERE author_handle=? COLLATE NOCASE AND status IN ('queued','fetching')`).get(authorHandle) as {runId:number|null}|undefined;
  const changed=db.prepare(`UPDATE author_fetch_jobs SET status='failed',updated_at=?,last_error=? WHERE run_id=? AND status IN ('queued','fetching')`).run(stamp,error,runId??job?.runId??null);
  if(changed.changes&&job?.runId)failContextRun(job.runId,error,'AUTHOR_FETCH_FAILED');
  return{failed:true};
}

function ingestContextPost(input:Record<string,unknown>,instanceId=1) {
  const requestedId=typeof input.xPostId==='string'&&/^\d{1,30}$/.test(input.xPostId)?input.xPostId:null;
  const observed=normalizeObservation(input.observation as Observation||{});
  const replyParent=input.replyParent&&typeof input.replyParent==='object'?normalizeObservation(input.replyParent as Observation):null;
  if(!requestedId||observed.xPostId!==requestedId)throw new Error('按需抓取结果与目标帖子不一致');
  const {item,pure}=storedRepostObservation({...observed,xPostId:requestedId});
  const result=immediate(()=>{
    const source=db.prepare(`SELECT id FROM crawl_sources WHERE source_key='system-context-posts'`).get() as {id:number}|undefined;
    const job=db.prepare(`SELECT run_id AS runId,force_overwrite AS forceOverwrite FROM post_fetch_jobs WHERE x_post_id=?`).get(requestedId) as {runId:number|null;forceOverwrite:number}|undefined;
    const run=job?.runId?db.prepare(`SELECT id,trigger_type AS triggerType FROM crawl_runs WHERE id=?`).get(job.runId) as {id:number;triggerType:string}|undefined:db.prepare(`SELECT id,trigger_type AS triggerType FROM crawl_runs WHERE run_key='system-context-posts'`).get() as {id:number;triggerType:string}|undefined;
    if(!source||!run)throw new Error('按需抓取系统记录不存在');
    const stamp=nowIso();const forceOverwrite=job?.forceOverwrite===1;const rootPost=upsertContextObservation(item,source.id,run.id,stamp,forceOverwrite,instanceId);
    if(pure){
      db.prepare(`INSERT INTO repost_sightings(x_post_id,original_x_post_id,published_at,first_seen_at)
        VALUES(?,?,?,?) ON CONFLICT(x_post_id) DO UPDATE SET original_x_post_id=excluded.original_x_post_id`).run(requestedId,item.xPostId,observed.publishedAt,stamp);
      const wrapper=db.prepare(`SELECT id,context_only,source_ids_json,first_source_id,category,is_read,read_at,is_favorite,favorited_at,favorite_kind FROM posts WHERE x_post_id=?`).get(requestedId) as {id:number;context_only:number;source_ids_json:string;first_source_id:number;category:string;is_read:number;read_at:string|null;is_favorite:number;favorited_at:string|null;favorite_kind:string}|undefined;
      if(wrapper){
        const original=db.prepare('SELECT context_only,source_ids_json,is_read,is_favorite FROM posts WHERE id=?').get(rootPost.id) as {context_only:number;source_ids_json:string;is_read:number;is_favorite:number};
        const sourceIds=[...new Set([...json<number[]>(original.source_ids_json,[]),...json<number[]>(wrapper.source_ids_json,[])])];
        db.prepare(`UPDATE posts SET context_only=0,source_ids_json=?,
          first_source_id=CASE WHEN context_only=1 THEN ? ELSE first_source_id END,
          category=CASE WHEN context_only=1 THEN ? ELSE category END,
          is_read=CASE WHEN is_read=1 OR ?=1 THEN 1 ELSE 0 END,
          read_at=CASE WHEN is_read=1 THEN read_at WHEN ?=1 THEN ? ELSE read_at END,
          is_favorite=CASE WHEN is_favorite=1 OR ?=1 THEN 1 ELSE 0 END,
          favorite_kind=CASE WHEN is_favorite=0 AND ?=1 THEN ? ELSE favorite_kind END,
          favorited_at=CASE WHEN is_favorite=1 THEN favorited_at WHEN ?=1 THEN ? ELSE favorited_at END,
          updated_at=? WHERE id=?`).run(JSON.stringify(sourceIds),wrapper.first_source_id,wrapper.category,
          wrapper.is_read,wrapper.is_read,wrapper.read_at||stamp,wrapper.is_favorite,wrapper.is_favorite,wrapper.favorite_kind,wrapper.is_favorite,wrapper.favorited_at||stamp,stamp,rootPost.id);
        db.prepare(`UPDATE posts SET context_only=1,is_favorite=0,favorite_kind='regular',favorited_at=NULL,updated_at=? WHERE id=?`).run(stamp,wrapper.id);
      }
    }
    let replyParentStored=false;
    if(!pure&&replyParent?.xPostId&&item.replyToXPostId===replyParent.xPostId){upsertContextObservation(replyParent,source.id,run.id,stamp,false,instanceId);replyParentStored=true;}
    const rootHandle=(item.authorHandle||'').toLowerCase();const acceptedIds=new Set([requestedId]);const accepted:Array<ReturnType<typeof normalizeObservation>>=[];
    const candidates=(pure?[]:Array.isArray(input.threadReplies)?input.threadReplies.slice(0,20):[]).map((reply)=>normalizeObservation(reply as Observation)).filter((reply)=>reply.xPostId&&reply.xPostId!==requestedId&&reply.parentXPostId&&reply.isReply&&rootHandle&&reply.authorHandle?.toLowerCase()===rootHandle);
    while(accepted.length<20){const next=candidates.filter((reply)=>!acceptedIds.has(String(reply.xPostId))&&acceptedIds.has(String(reply.parentXPostId))).sort((left,right)=>String(left.publishedAt||'').localeCompare(String(right.publishedAt||''))||String(left.xPostId).localeCompare(String(right.xPostId)));if(next.length===0)break;for(const reply of next){if(accepted.length>=20)break;acceptedIds.add(String(reply.xPostId));accepted.push(reply);}}
    // A partial response cannot prove that an existing continuation was removed.
    const insertRelation=db.prepare(`INSERT OR IGNORE INTO post_thread_items(root_post_id,post_id,parent_x_post_id,position,created_at) VALUES(?,?,?,?,?)`);
    let insertedCount=rootPost.inserted?1:0;const acceptedPosts:Array<{id:number;xPostId:string}>=[];
    accepted.forEach((reply,index)=>{const post=upsertContextObservation(reply,source.id,run.id,stamp,false,instanceId);if(post.inserted)insertedCount+=1;insertRelation.run(rootPost.id,post.id,reply.parentXPostId,index+1,stamp);acceptedPosts.push({id:post.id,xPostId:String(reply.xPostId)});});
    const translationQueuedIds:string[]=[];
    if(collectorPolicy().translationEnabled){
      if(run.triggerType==='on_demand_context'){const queued=queuePostTranslation(rootPost.id,run.id,stamp);if(queued)translationQueuedIds.push(queued);}
      for(const stored of acceptedPosts){const queued=queuePostTranslation(stored.id,run.id,stamp);if(queued)translationQueuedIds.push(queued);}
    }
    if(job?.runId&&run.triggerType==='on_demand_context'){
      const observedCount=accepted.length+1+(replyParentStored?1:0);const screensProcessed=Math.min(Math.max(asInt(input.screensProcessed)??1,1),7);
      db.prepare(`UPDATE crawl_run_sources SET status='success',started_at=COALESCE(started_at,?),finished_at=?,screens_processed=?,observed_count=?,unique_new_count=?,duplicate_count=?,visible_count=? WHERE run_id=?`).run(stamp,stamp,screensProcessed,observedCount,insertedCount,observedCount-insertedCount,observedCount,run.id);
      db.prepare(`UPDATE crawl_runs SET status='success',finished_at=? WHERE id=?`).run(stamp,run.id);
    }
    db.prepare('DELETE FROM x_api_post_retry WHERE collector_instance_id=? AND x_post_id=?').run(instanceId,requestedId);
    db.prepare(`UPDATE post_fetch_jobs SET status='success',updated_at=?,last_error=NULL,manual_requested_at=NULL WHERE x_post_id=?`).run(stamp,requestedId);
    const keys=[item.xPostId!,...acceptedPosts.map(p=>p.xPostId)];
    if(replyParentStored)keys.push(replyParent!.xPostId!);
    const refs=rememberReferences(keys,instanceId,run.id);
    return{stored:true,replyParentStored,refs,threadReplyCount:accepted.length,translationQueued:translationQueuedIds.length>0,translationQueuedIds};
  });
  if(result.translationQueuedIds.length)postAiWorker.wake();
  const {refs,...stored}=result;
  const queued=queueAutomaticOriginalFetches(refs.ids,20,instanceId);
  upgradeAggregateHeader(requestedId);
  if(pure)upgradeAggregateHeader(item.xPostId);
  return {...stored,parentFetchPostId:refs.parent,dispatchParent:!!refs.parent&&queued.includes(refs.parent)};
}



function aiConversationSettings() {
  const row = db.prepare(`SELECT value_json FROM app_settings WHERE key='ai_conversation_settings'`).get() as { value_json: string } | undefined;
  const value = json<{ web_search_enabled?: unknown }>(row?.value_json, {});
  return { webSearchEnabled: value?.web_search_enabled === true };
}

function settingsRevision() {
  const row = db.prepare(`SELECT value_json FROM app_settings WHERE key='settings_revision'`).get() as { value_json: string } | undefined;
  return Number(row?.value_json || 1);
}

function blockedAuthors(withAvatars = false) {
  return db.prepare(blockedAuthorsSql(withAvatars)).all() as
    Array<{authorHandle:string;authorName:string|null;createdAt:string;avatarUrl?:string|null}>;
}

function authorNameForHandle(authorHandle:string) {
  const row=db.prepare(`SELECT author_name AS authorName FROM posts WHERE author_handle=? COLLATE NOCASE AND author_name IS NOT NULL AND author_name<>'' ORDER BY updated_at DESC LIMIT 1`).get(authorHandle) as {authorName:string}|undefined;
  return row?.authorName??null;
}

function isBlockedAuthor(authorHandle:string|null|undefined,userId?:string|null) {
  const handle=typeof authorHandle==='string'?normalizeAuthorHandle(authorHandle):null
  return !!db.prepare(`SELECT 1 FROM blocked_authors WHERE x_user_id=? OR
    (x_user_id IS NULL AND author_handle=? COLLATE NOCASE)`).get(userId??null,handle)
}

function blockedSources(handle:string,userId:string|null) {
  return db.prepare(`SELECT s.id,s.start_on_resume FROM crawl_sources s JOIN subscriptions u ON u.id=s.subscription_id
    WHERE u.platform='x' AND s.kind='author' AND s.manual=1 AND s.enabled=1 AND s.deleted_at IS NULL
      AND (u.external_id=? OR (? IS NULL AND u.identifier=? COLLATE NOCASE))`).all(userId,userId,handle)
}

function blockAuthor(authorHandle:string,authorName?:string|null,userId?:unknown) {
  const requested=normalizeAuthorHandle(authorHandle)
  const identity=xIdentity(userId,requested)
  const handle=identity?.handle||requested
  if(!handle||userId&&!identity)throw Error('作者标识无效')
  const id=identity?.userId??null
  const name=identity?.name||optionalText(authorName,maxAuthorNameChars)||(id?null:authorNameForHandle(handle))
  const stamp=nowIso()
  const key=id?'(x_user_id) WHERE x_user_id IS NOT NULL':'(author_handle) WHERE x_user_id IS NULL'
  db.prepare(`INSERT INTO blocked_authors(author_handle,author_name,x_user_id,created_at)
    VALUES(?,?,?,?) ON CONFLICT `+key+` DO UPDATE SET author_handle=excluded.author_handle,
    author_name=COALESCE(excluded.author_name,blocked_authors.author_name)`).run(handle,name,id,stamp)
  for(const row of blockedSources(handle,id))stopApiSource(Number(row.id))
  return db.prepare(`SELECT author_handle AS authorHandle,author_name AS authorName,created_at AS createdAt,x_user_id AS userId
    FROM blocked_authors WHERE x_user_id IS ? AND author_handle=? COLLATE NOCASE`).get(id,handle)
}

function unblockAuthor(authorHandle:string,userId?:string) {
  const handle=normalizeAuthorHandle(authorHandle)
  if(!handle||userId&&!validUserId(userId))throw Error('作者标识无效')
  const id=userId??null
  const result=db.prepare(`DELETE FROM blocked_authors WHERE x_user_id IS ? AND author_handle=? COLLATE NOCASE`).run(id,handle)
  if(result.changes){
    const stamp=nowIso()
    for(const row of blockedSources(handle,id)){
      stopApiSource(Number(row.id))
      if(!row.start_on_resume) restartAuthorSource(Number(row.id),stamp)
    }
  }
  return{authorHandle:handle,deleted:result.changes>0}
}

function bumpSettingsRevision() {
  const revision = settingsRevision() + 1;
  db.prepare(`INSERT INTO app_settings(key,value_json,updated_at) VALUES('settings_revision',?,?) ON CONFLICT(key) DO UPDATE SET value_json=excluded.value_json,updated_at=excluded.updated_at`).run(String(revision), nowIso());
  return revision;
}

function broadcastSettings() {
  for(const client of clients.values())client.ws.send(JSON.stringify({type:'api.wake'}));
}

function acquireLease(instanceId:number,ownerId:string,ip:string) {
  return immediate(()=>{
    const time=Date.now();
    const lock=db.prepare('SELECT * FROM collector_instance_leases WHERE collector_instance_id=?').get(instanceId);
    if(lock&&Number(lock.expires_at)>time&&lock.owner_process_id!==ownerId)return null;
    const token=crypto.randomUUID();
    db.prepare('INSERT OR REPLACE INTO collector_instance_leases(collector_instance_id,owner_process_id,lease_token,acquired_at,last_heartbeat_at,expires_at,collector_ip) VALUES(?,?,?,?,?,?,?)')
      .run(instanceId,ownerId,token,time,time,time+leaseTtlMs,ip);
    db.prepare('UPDATE collector_instances SET last_seen=? WHERE id=?').run(time,instanceId);
    return token;
  });
}
function heartbeat(instanceId:number,ownerId:string,leaseToken:string) {
  const t=Date.now();
  const updated=db.prepare('UPDATE collector_instance_leases SET last_heartbeat_at=?,expires_at=? WHERE collector_instance_id=? AND owner_process_id=? AND lease_token=? AND expires_at>?').run(t,t+leaseTtlMs,instanceId,ownerId,leaseToken,t);
  if(updated.changes)db.prepare('UPDATE collector_instances SET last_seen=? WHERE id=?').run(t,instanceId);
  return !!updated.changes;
}
function releaseLease(ownerId:string,leaseToken:string) {
  db.prepare('DELETE FROM collector_instance_leases WHERE owner_process_id=? AND lease_token=?').run(ownerId,leaseToken);
}
function collectorAuth(headers:Headers) {
  const row=socketIdentity(headers.get('authorization')||'')
  const client=row&&clients.get(row.id)
  return client&&client.ownerId===headers.get('x-collector-owner')&&client.leaseToken===headers.get('x-collector-lease')&&ownsLease(client)?client:null
}

function ingestSource(input: Record<string, unknown>, auth: { ip: string },transaction=immediate, recovered: Observation[] = []) {
  const runId = asInt(input.runId); const sourceId = asInt(input.sourceId); const screenIndex = asInt(input.screenIndex);
  if (!runId || !sourceId || !screenIndex || screenIndex < 1) throw new Error('runId/sourceId/screenIndex 无效');
  return transaction(() => {
    const runSource = db.prepare(`SELECT rs.*,s.collector_instance_id,s.kind,s.priority,s.category AS source_category,p.committed_post_id,p.committed_published_at FROM crawl_run_sources rs JOIN crawl_sources s ON s.id=rs.source_id JOIN crawl_progress p ON p.source_id=s.id WHERE rs.run_id=? AND rs.source_id=?`).get(runId, sourceId) as Record<string, unknown> | undefined;
    if (!runSource || runSource.status !== 'running') throw new Error('来源运行不存在或已结束');
    const labels = configuredPostCategories();
    const lastScreen = Number(runSource.last_accepted_screen || 0);
    if (screenIndex === lastScreen) return json<Record<string, unknown>>(runSource.last_screen_result_json as string, { accepted: true, duplicateRequest: true });
    if (screenIndex !== lastScreen + 1) throw new Error(`屏次不连续：期望 ${lastScreen + 1}`);

    const observations = (Array.isArray(input.observations) ? input.observations.slice(0, 100) as Observation[] : []).concat(recovered).map(normalizeObservation);
    const valid = observations.filter((item) => typeof item.xPostId === 'string' && /^\d+$/.test(item.xPostId)) as Array<ReturnType<typeof normalizeObservation> & { xPostId: string }>;
    const missing = observations.filter((item) => !item.xPostId);
    const localDuplicateCount = Math.max(0, asInt(input.localDuplicateCount) ?? 0);
    const stamp = nowIso();
    let newCount = 0; let serverDuplicateCount = 0; let ruleFilteredCount = 0;
    const threadFetchPostIds=new Set<string>();
    const originalFetchPostIds=new Set<string>();
    let newest: Observation | undefined; let oldest: Observation | undefined;
    const runSourceId = Number(runSource.id);

    const capturedIds:string[]=[];
    const insertPost = db.prepare(`INSERT OR IGNORE INTO posts(x_post_id,reply_to_x_post_id,first_seen_run_id,first_source_id,source_ids_json,author_name,author_handle,author_avatar_url,source_language,body_rich_json,raw_capture_json,media_json,quote_post_json,source_url,published_at,collected_at,category,status,filter_stage,filter_type,filter_reason,matched_rules_json,extractor_version,filter_version,media_download_status,created_at,updated_at) VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`);
    const page=valid.map(observed=>({observed,...storedRepostObservation(observed)}))
    const authors=authorPage(page.map(row=>row.item),runSource.source_category,labels,stamp)
    for (const {observed,item,pure,commented} of page) {
      const sourceLanguage = typeof item.sourceLanguage === 'string' && item.sourceLanguage ? item.sourceLanguage.slice(0, 16) : null;
      if (!newest || (observed.publishedAt ?? '') > (newest.publishedAt ?? '')) newest = observed;
      if (!oldest || (observed.publishedAt ?? '9999') < (oldest.publishedAt ?? '9999')) oldest = observed;
      if (isBlockedAuthor(observed.authorHandle,observed.authorId)||isBlockedAuthor(item.authorHandle,item.authorId)) continue;
      const defaultCategory = authors.fallback(item.authorId);
      capturedIds.push(item.xPostId);
      // Older Collectors do not include reply metadata on the nested original.
      // Confirm it through the bounded automatic-original queue. A direct fetch
      // replaces the repost-only capture, so later duplicates do not fetch again.
      if(pure&&(observed.repostPost?.isReply===undefined||(item.isReply&&!item.replyToXPostId)))originalFetchPostIds.add(item.xPostId);
      const wrapperKnown=pure?Boolean(db.prepare(`SELECT 1 FROM repost_sightings WHERE x_post_id=?`).get(observed.xPostId)||db.prepare(`SELECT 1 FROM posts WHERE x_post_id=?`).get(observed.xPostId)):false;
      if(pure)db.prepare(`INSERT OR IGNORE INTO repost_sightings(x_post_id,original_x_post_id,published_at,first_seen_at) VALUES(?,?,?,?)`).run(observed.xPostId,item.xPostId,observed.publishedAt,stamp);
      const existing = db.prepare(`SELECT p.id,p.category,p.x_author_id,p.source_ids_json,p.first_source_id,p.body_rich_json,p.quote_post_json,p.context_only,p.quality_score,p.filter_stage,s.collector_instance_id AS first_instance,s.priority AS first_priority FROM posts p JOIN crawl_sources s ON s.id=p.first_source_id WHERE p.x_post_id=?`).get(item.xPostId) as { id: number; category:string; x_author_id:string|null; source_ids_json: string; first_source_id: number; body_rich_json: string; quote_post_json: string | null; context_only: number; quality_score: number | null; filter_stage: string | null; first_instance:number; first_priority: number } | undefined;
      if (existing) {
        if(!pure||wrapperKnown)serverDuplicateCount += 1;
        if(existing.x_author_id && item.authorId && existing.x_author_id!==item.authorId)continue;
        const ids = json<number[]>(existing.source_ids_json, []);
        const unassigned=!!existing.context_only||!existing.first_instance;
        const sourceIds=unassigned?[sourceId]:ids;
        const promote=unassigned;
        authors.record(existing.id,item,existing.x_author_id);
        const avatarUrl = typeof item.authorAvatarUrl === 'string' && item.authorAvatarUrl ? item.authorAvatarUrl : null;
        const mediaItems = Array.isArray(item.mediaItems) ? item.mediaItems.slice(0, 8) : [];
        const oldStoredBody = json<StoredBody>(existing.body_rich_json, {});
        const oldBody = oldStoredBody.text || '';
        const oldLinks = Array.isArray(oldStoredBody.links) ? oldStoredBody.links : [];
        const staleArticlePayload = oldLinks.some((link) => link.cardType === 'x_article') && !item.links.some((link) => link.cardType === 'x_article');
        const replaceBody = !staleArticlePayload && (unicodeLength(item.bodyText) > unicodeLength(oldBody) || replacesFlattenedXArticle(oldBody, item.links));
        const mergedLinks = mergeLinks(oldLinks, item.links);
        const linksChanged = JSON.stringify(oldStoredBody.links || []) !== JSON.stringify(mergedLinks);
        const ownArticle = unassigned || existing.first_instance===runSource.collector_instance_id;
        const replaceArticle = ownArticle && unicodeLength(item.articleText) > unicodeLength(oldStoredBody.articleText || '');
        const articleImages = ownArticle ? mergeArticleImages(oldStoredBody, item, replaceArticle) : oldStoredBody.articleImages;
        const nextStoredBody = JSON.stringify({
          articleImages,
          text: replaceBody ? item.bodyText : oldBody,
          articleText: replaceArticle ? item.articleText : oldStoredBody.articleText || '',
          articleTruncated: replaceArticle ? item.articleTruncated : oldStoredBody.articleTruncated,
          articleOriginalLength: replaceArticle ? item.articleOriginalLength : oldStoredBody.articleOriginalLength,
          truncated: replaceBody ? item.bodyTruncated : oldStoredBody.truncated === true,
          originalLength: replaceBody ? item.bodyOriginalLength : oldStoredBody.originalLength ?? unicodeLength(oldBody),
          links: mergedLinks,
        });
        const replaceStoredBody = replaceBody || replaceArticle || linksChanged || articleImages !== oldStoredBody.articleImages;
        const oldQuote = json<StoredQuotePost | null>(existing.quote_post_json, null);
        const mergedQuote = mergeQuotePost(oldQuote, item.quotePost);
        const quoteChanged = JSON.stringify(oldQuote) !== JSON.stringify(mergedQuote);
        // A direct observation upgrades even an identical repost snapshot.
        const directOriginal = !pure && existing.context_only && db.prepare(`SELECT 1 FROM posts WHERE id=?
          AND CASE WHEN json_valid(raw_capture_json) THEN json_extract(raw_capture_json,'$.extractionMethod') END='repost_original'`).get(existing.id);
        const replaceCapture = replaceStoredBody || quoteChanged || directOriginal;
        db.prepare(`UPDATE posts SET context_only=0,source_ids_json=?,first_source_id=CASE WHEN ? THEN ? ELSE first_source_id END,category=CASE WHEN ? AND score_pending=1 THEN ? ELSE category END,author_name=COALESCE(?,author_name),author_handle=COALESCE(?,author_handle),author_avatar_url=COALESCE(?,author_avatar_url),source_language=COALESCE(?,source_language),media_json=CASE WHEN ? THEN ? ELSE media_json END,body_rich_json=CASE WHEN ? THEN ? ELSE body_rich_json END,raw_capture_json=CASE WHEN ? THEN ? ELSE raw_capture_json END,quote_post_json=CASE WHEN ? THEN ? ELSE quote_post_json END,reply_to_x_post_id=COALESCE(?,reply_to_x_post_id),source_url=COALESCE(?,source_url),published_at=COALESCE(?,published_at),post_translation=CASE WHEN ? THEN NULL ELSE post_translation END,translation_status=CASE WHEN ? THEN CASE WHEN translation_manual=1 THEN 'queued' ELSE NULL END ELSE translation_status END,translation_language=CASE WHEN ? THEN NULL ELSE translation_language END,translation_skip_reason=CASE WHEN ? THEN NULL ELSE translation_skip_reason END,extractor_version=CASE WHEN ? THEN 'collector-v3-json' ELSE extractor_version END,updated_at=? WHERE id=?`).run(
          JSON.stringify(sourceIds), promote ? 1 : 0, sourceId, promote ? 1 : 0, defaultCategory,
          item.authorName, item.authorHandle, avatarUrl, sourceLanguage, mediaItems.length > 0 ? 1 : 0, JSON.stringify(mediaItems),
          replaceStoredBody ? 1 : 0, nextStoredBody, replaceCapture ? 1 : 0, storedRawCapture(item), quoteChanged ? 1 : 0, mergedQuote ? JSON.stringify(mergedQuote) : null, item.replyToXPostId,
          item.sourceUrl, item.publishedAt, replaceBody ? 1 : 0, replaceBody ? 1 : 0, replaceBody ? 1 : 0, replaceBody ? 1 : 0, replaceCapture ? 1 : 0, stamp, existing.id,
        );
        syncPostContent(db,existing.id);
        upsertRepostSnapshot(existing.id,item.repostPost,stamp);
        applyVideoScoreFloor(item.xPostId);
        const aggregateReference=mergedQuote||(commented?item.repostPost:null);
        syncFollowUpAggregate(item,{category:promote?defaultCategory:existing.category,firstSourceId:promote?sourceId:existing.first_source_id,collectedAt:stamp,quotePost:aggregateReference});
        continue;
      }
      const status = 'unclassified';
      const filterType = null;
      const filterReason = null;
      const result = insertPost.run(item.xPostId,item.replyToXPostId,runId,sourceId,JSON.stringify([sourceId]),item.authorName ?? null,item.authorHandle ?? null,item.authorAvatarUrl ?? null,sourceLanguage,storedBody(item),storedRawCapture(item),JSON.stringify(item.mediaItems ?? []),item.quotePost ? JSON.stringify(item.quotePost) : null,item.sourceUrl ?? null,item.publishedAt ?? null,stamp,defaultCategory,status,null,filterType,filterReason,filterType ? JSON.stringify([filterType]) : null,'collector-v3-json','rules-v2+luna-v2','pending',stamp,stamp);
      if (result.changes) {
        authors.record(Number(result.lastInsertRowid),item);
        syncPostContent(db,Number(result.lastInsertRowid));
        upsertRepostSnapshot(Number(result.lastInsertRowid),item.repostPost,stamp);
        initializePostScore(Number(result.lastInsertRowid));
        newCount += 1;
        if ( !item.isReply && !item.isRepost && item.replyCount > 0) threadFetchPostIds.add(item.xPostId);
      }
      if (result.changes) {
        syncFollowUpAggregate(item,{category:defaultCategory,firstSourceId:sourceId,collectedAt:stamp,quotePost:item.quotePost||(commented?item.repostPost:null)});
        promoteQuotedOriginal(item.quotePost||(commented?item.repostPost:null),item.xPostId,sourceId,runId,stamp);
      }
      if (result.changes && (item.bodyTruncated || item.quoteTruncated || item.linksTruncated || item.quoteLinksTruncated)) {
        const detail = JSON.stringify({ bodyOriginalLength: item.bodyOriginalLength, quoteOriginalLength: item.quoteOriginalLength, linksTruncated: item.linksTruncated, quoteLinksTruncated: item.quoteLinksTruncated, maximumCharacters: maxPostTextChars });
        db.prepare(`INSERT INTO crawl_events(run_id,run_source_id,post_id,occurred_at,severity,stage,error_code,message,technical_detail,retryable,retry_attempt) VALUES(?,?,?,?, 'warning','extract','CONTENT_TRUNCATED','帖子正文超过本地保存上限，已安全截断',?,0,0)`).run(runId,runSourceId,Number(result.lastInsertRowid),stamp,detail);
      }
    }

    authors.flush()
    if(capturedIds.length){
      const refs=rememberReferences(capturedIds,Number(runSource.collector_instance_id??1),runId);
      for(const id of refs.ids)originalFetchPostIds.add(id);
    }
    const committed = runSource.committed_post_id as string | null;
    const committedAt = runSource.committed_published_at as string | null;
    const reached = runSource.kind === 'list' && Boolean(committed && valid.some((item) => item.xPostId === committed));
    const passedCommittedTime = runSource.kind === 'list' && Boolean(committedAt && valid.some((item) => item.publishedAt && item.publishedAt <= committedAt));
    const allKnown = valid.length > 0 && serverDuplicateCount === valid.length;
    const result = {
      accepted: true, sourceId, screenIndex,
      observedCount: observations.length + localDuplicateCount,
      newCount, duplicateCount: serverDuplicateCount + localDuplicateCount, ruleFilteredCount,
      reachedCommittedWatermark: reached, passedCommittedTime, allKnown,
      threadFetchPostIds:[...threadFetchPostIds],originalFetchPostIds:[...originalFetchPostIds],
    };
    db.prepare(`UPDATE crawl_run_sources SET started_at=COALESCE(started_at,?),screens_processed=?,observed_count=observed_count+?,unique_new_count=unique_new_count+?,duplicate_count=duplicate_count+?,rule_filtered_count=rule_filtered_count+?,reached_committed_watermark=CASE WHEN reached_committed_watermark IS NULL THEN NULL ELSE MAX(reached_committed_watermark,?) END,newest_post_id=COALESCE(newest_post_id,?),oldest_post_id_seen=COALESCE(?,oldest_post_id_seen),last_accepted_screen=?,last_screen_result_json=? WHERE run_id=? AND source_id=?`).run(typeof input.startedAt === 'string' ? input.startedAt : stamp,screenIndex,result.observedCount,newCount,result.duplicateCount,ruleFilteredCount,reached ? 1 : 0,newest?.xPostId ?? null,oldest?.xPostId ?? null,screenIndex,JSON.stringify(result),runId,sourceId);
    db.prepare(`UPDATE crawl_progress SET collector_ip=?,updated_at=? WHERE source_id=?`).run(auth.ip,stamp,sourceId);
    for (const item of missing) db.prepare(`INSERT INTO crawl_events(run_id,run_source_id,occurred_at,severity,stage,error_code,message,technical_detail,retryable,retry_attempt) VALUES(?,?,?,'warning','extract','MISSING_STATUS_ID','帖子缺少 canonical status URL',?,0,0)`).run(runId,runSourceId,stamp,(item.rawText ?? '').slice(0,500));
    return result;
  });
}

function recordCall(input: Record<string, unknown>) {
  const runId=asInt(input.runId);const postId=asInt(input.postId); const call=input.call as Record<string,unknown>|undefined;
  if((!runId&&!postId)||!call) throw new Error('调用记录无效');
  const stamp=nowIso();
  const model=typeof call.model==='string'&&/^[A-Za-z0-9][A-Za-z0-9_.-]{0,99}$/u.test(call.model)?call.model:'gpt-5.6-luna';
  db.prepare(`INSERT INTO codex_cli_calls(run_id,post_id,batch_number,attempt_number,batch_hash,model,post_count,input_character_count,started_at,finished_at,duration_ms,status,output_valid,error_message,created_at) VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`).run(runId,postId,asInt(call.batchNumber)??1,asInt(call.attemptNumber)??1,typeof call.batchHash==='string'?call.batchHash:'',model,asInt(call.postCount)??0,asInt(call.inputCharacterCount)??0,typeof call.startedAt==='string'?call.startedAt:stamp,stamp,asInt(call.durationMs),typeof call.status==='string'?call.status:'failed',call.outputValid===true?1:0,typeof call.errorMessage==='string'?call.errorMessage.slice(0,4000):null,stamp);
  if(call.status!=='success'&&runId) {
    const willRetry=call.willRetry===true;
    const code=willRetry ? (call.recovered===true ? 'LUNA_CALL_RECOVERED' : 'LUNA_CALL_RETRY') : 'LUNA_CALL_FAILED';
    db.prepare(`INSERT INTO crawl_events(run_id,post_id,occurred_at,severity,stage,error_code,message,retryable,retry_attempt) VALUES(?,?,?,?,?,?,?,1,?)`).run(runId,postId,stamp,willRetry?'warning':'error','luna',code,typeof call.errorMessage==='string'?call.errorMessage.slice(0,1000):'模型调用失败',asInt(call.attemptNumber)??1);
  }
  const invalidTranslationCount=asInt(call.invalidTranslationCount)??0;
  if(runId&&invalidTranslationCount>0) db.prepare(`INSERT INTO crawl_events(run_id,post_id,occurred_at,severity,stage,error_code,message,technical_detail,retryable,retry_attempt) VALUES(?,?,?,'warning','luna','LUNA_TRANSLATION_INVALID','模型返回的部分译文无效，分类结果已保留，译文已丢弃',?,1,?)`).run(runId,postId,stamp,JSON.stringify({count:invalidTranslationCount}),asInt(call.attemptNumber)??1);
  return { recorded:true };
}

function classify(input: Record<string, unknown>) {
  const target=getTranslationLanguage();
  // A settings change during a model call must not relabel old output.
  const translationEnabled=input.translationEnabled!==false && (input.translationTarget??target)===target;
  const runId=asInt(input.runId);const auditPostId=asInt(input.postId); if((!runId&&!auditPostId)||!Array.isArray(input.results)) throw new Error('分类结果无效');
  if(!runId&&auditPostId){const target=db.prepare(`SELECT x_post_id AS xPostId FROM posts WHERE id=?`).get(auditPostId) as {xPostId:string}|undefined;if(!target||input.results.length!==1||(input.results[0] as Record<string,unknown>)?.post_id!==target.xPostId)throw new Error('单帖翻译结果与目标帖子不匹配');}
  const results=input.results.slice(0,100) as Array<Record<string,unknown>>;
  if(Array.isArray(input.expectedPostIds)){
    const expected=input.expectedPostIds.map(String);const returned=results.map((raw)=>String(raw.post_id??''));
    if(expected.length!==results.length||expected.some((id,index)=>id!==returned[index]))throw new Error('分类结果顺序与输入帖子不匹配');
  }
  for(const raw of results){
    if(typeof raw.post_id!=='string')continue;
    const source=db.prepare('SELECT source_language AS language FROM posts WHERE x_post_id=?').get(raw.post_id) as {language:string|null}|undefined;
    if(translationEnabled&&normalizeLanguage(source?.language)===target&&raw.translation_state==='translated')throw new Error('原文与翻译语言相同');
  }
  const validCategories=input.translationOnly===true?[]:configuredPostCategories();
  let updated=0; const stamp=nowIso();
  for(const raw of results) {
    if(typeof raw.post_id!=='string')continue;
    const current=db.prepare('SELECT category,quality_score AS score,score_pending AS pending,media_json AS mediaJson,quote_post_json AS quoteJson,repost_post_json AS repostJson,source_language AS language,body_rich_json AS bodyJson,post_translation AS translation FROM posts WHERE x_post_id=?').get(raw.post_id) as {category:string;score:number|null;pending:number;mediaJson:string;quoteJson:string|null;repostJson:string|null;language:string;bodyJson:string;translation:string|null}|undefined;
    if(!current)continue;
    const score=asInt(raw.quality_score);
    if(input.translationOnly!==true&&current.pending===1&&(score===null||score<0||score>10))throw new Error('评分必须是 0 到 10 的整数');
    if(input.translationOnly!==true&&current.pending===1){
      const media=json<Array<{type?:string}>>(current.mediaJson,[]);
      const video=media.some(item=>item.type==='video');
      const category = typeof raw.category === 'string' && validCategories.includes(raw.category)
        ? raw.category
        : postFallback(raw.post_id,validCategories) ?? sourceFallback(current.category,validCategories);
      const minimum=podcastIdFromKey(raw.post_id)?podcastMinimumScore:video?6:0;
      const finalScore=Math.max(minimum,score!);
      const scoring=JSON.stringify(!input.scoringProvider || input.scoringProvider==='chatgpt' && input.scoringModel==='gpt-6-luna'
        ? {mode:'xcode-luna',luna_score:finalScore,source:'xcode-luna'}
        : {mode:'model',source:input.scoringProvider,model:input.scoringModel,score:finalScore});
      db.prepare(`UPDATE posts SET quality_score=?,category=?,score_pending=0,score_error=NULL,score_reason=?,feature=json_set(CASE WHEN json_valid(feature) THEN feature ELSE '{}' END,'$.scoring',json(?)),processed_at=?,updated_at=? WHERE x_post_id=? AND score_pending=1`).run(finalScore,category,optionalText(raw.reason,1000),scoring,stamp,stamp,raw.post_id);
      updated++;
    }
    const translation=typeof raw.post_translation==='string'?raw.post_translation.trim():'';
    if(translationEnabled&&!current.translation){
      const language=normalizeLanguage(raw.detected_language??current.language);
      const state=typeof raw.translation_state==='string'?raw.translation_state:(translation?'translated':'');
      if((translationSkipReasons as readonly string[]).includes(state)){
        db.prepare("UPDATE posts SET translation_status='skipped',translation_language=?,translation_skip_reason=?,translation_error=NULL,updated_at=? WHERE x_post_id=?").run(language,state,stamp,raw.post_id);
      }else if(state==='translated'){
        const body=json<StoredBody>(current.bodyJson,{}).text||'';
        const sent=asInt(input.translatedCharacters);
        const offset=sent && sent>0 && [...body].slice(sent).join('').trim()?sent:null;
        const original=truncateUnicode(body,sent||translationBatchSize).value.trim();
        const prefix=withoutTranslationNotice(translation);
        const source = xPostLanguage(raw.post_id,current.language);
        const supported = source ? source !== target && language === source : isTranslationLanguage(language,target);
        if(supported&&prefix&&prefix!==original&&unicodeLength(prefix)<=maxTranslationChars&&hasTargetScript(prefix,target)){
          saveTranslation(db,raw.post_id,prefix,language,offset,stamp,target);
        }else{
          db.prepare("UPDATE posts SET translation_status='failed',translation_skip_reason=NULL,translation_error='模型未返回有效译文',updated_at=? WHERE x_post_id=?").run(stamp,raw.post_id);
        }
      }else if(state==='failed'){
        db.prepare("UPDATE posts SET translation_status='failed',translation_skip_reason=NULL,translation_error='模型翻译结果或语言状态无效',updated_at=? WHERE x_post_id=?").run(stamp,raw.post_id);
      }
    }
  }
  return { updated };
}

function refreshRunPostAi(runId:number) {
  const run=db.prepare('SELECT trigger_type,post_ai_status FROM crawl_runs WHERE id=?').get(runId);
  if (!run?.post_ai_status) return;
  const type=String(run.trigger_type);
  const membership=type==='on_demand_search'?'x_search_members':type==='on_demand_author'?'author_fetch_members':null;
  const members=membership
    ? `posts p JOIN ${membership} m ON m.post_id=p.id WHERE m.run_id=?`
    : 'posts p WHERE p.first_seen_run_id=?';
  const canAutoTranslate=collectorPolicy().translationEnabled;
  const allowedTranslation=canAutoTranslate ? `OR (p.post_translation IS NULL AND
    (p.translation_status='queued' OR (p.context_only=0 AND p.translation_status IS NULL AND ${translationCandidateSql('p')})))` : '';
  const errors=`(p.score_pending=1 AND p.score_error IS NOT NULL)
    ${canAutoTranslate ? "OR (p.post_translation IS NULL AND p.translation_status='failed')" : ''}`;
  const rows=db.prepare(`SELECT COALESCE(SUM(p.quality_score>=6),0) AS visible,
    COALESCE(SUM(p.quality_score<6),0) AS filtered,
    COUNT(*) FILTER(WHERE p.score_pending=1 OR p.translation_status='translating'
      OR (p.translation_status='queued' AND p.translation_manual=1) ${allowedTranslation}) AS pending,
    COUNT(*) FILTER(WHERE (p.score_pending=1 AND p.score_error IS NULL) OR p.translation_status='translating'
      OR (p.translation_status='queued' AND p.translation_manual=1) ${allowedTranslation}) AS outstanding,
    COUNT(*) FILTER(WHERE ${errors}) AS failures,COUNT(*) AS posts
    FROM ${members}`).get(runId)!;
  const {pending,outstanding,failures,posts}=rows as unknown as {pending:number;outstanding:number;failures:number;posts:number};
  const state=outstanding>0?'queued':failures>0?(posts>failures?'partial':'failed'):'success';
  db.prepare('UPDATE crawl_runs SET post_ai_status=?,post_ai_pending_count=? WHERE id=?').run(state,pending,runId);
  if (membership) {
    db.prepare(`UPDATE crawl_run_sources SET visible_count=?,luna_filtered_count=?,review_count=?,ai_pending_count=?
      WHERE run_id=?`).run(rows.visible,rows.filtered,failures,pending,runId);
    if (state!=='queued') {
      if(type==='on_demand_search') db.prepare(`UPDATE x_search_runs SET phase='done' WHERE run_id=? AND phase='processing'`).run(runId);
      else db.prepare(`UPDATE author_fetch_jobs SET status='success',updated_at=? WHERE run_id=? AND status='classifying'`).run(nowIso(),runId);
    }
    return;
  }
  // Scheduled source counters track completed scoring while capture status stays final.
  db.prepare(`UPDATE crawl_run_sources AS s SET (visible_count,luna_filtered_count,review_count,ai_pending_count)=(
    SELECT COUNT(*) FILTER(WHERE p.quality_score>=6),COUNT(*) FILTER(WHERE p.quality_score<6),
      COUNT(*) FILTER(WHERE p.score_error IS NOT NULL),COUNT(*) FILTER(WHERE p.score_pending=1)
    FROM posts p WHERE p.first_seen_run_id=s.run_id AND p.first_source_id=s.source_id)
    WHERE s.run_id=?`).run(runId);
}

function refreshPostAiRuns(ids:number[], firstRunIds:number[]) {
  const placeholders=ids.map(()=>'?').join(',');
  const related=db.prepare(`SELECT run_id AS id FROM x_search_members WHERE post_id IN (${placeholders})
    UNION SELECT run_id AS id FROM author_fetch_members WHERE post_id IN (${placeholders})`).all(...ids,...ids);
  for (const id of new Set([...firstRunIds,...related.map(row=>Number(row.id))])) refreshRunPostAi(id);
}

function refreshActivePostAiRuns() {
  for(const row of db.prepare(`SELECT run_id AS id FROM x_search_runs WHERE phase='processing'
    UNION SELECT run_id AS id FROM author_fetch_jobs WHERE status='classifying' AND run_id IS NOT NULL`).all()) refreshRunPostAi(Number(row.id));
}

const postAiWorker=createPostAiWorker({
  model:postAiModel,backgroundSlot:backgroundModelSlot,allowed:()=>!maintenanceActive(),
  translationEnabled:()=>collectorPolicy().translationEnabled,translationTarget:getTranslationLanguage,translationCandidateSql,applyResult:classify,
  recordCall:(runId,postId,attempt)=>recordCall({runId,postId,call:attempt}),
  changed:refreshPostAiRuns,
});

/** Once all source results are durable, a lost final ACK cannot fail the capture. */
function commitCapturedRun(runId:number,stamp:string) {
  const sources=db.prepare('SELECT status FROM crawl_run_sources WHERE run_id=?').all(runId);
  if(sources.some(source=>source.status!=='success'&&source.status!=='failed'))return false;
  const failed=sources.filter(source=>source.status==='failed').length;
  const status=!failed?'success':sources.length>failed?'partial':'failed';
  const updated=db.prepare(`UPDATE crawl_runs SET status=?,finished_at=?,post_ai_status='queued'
    WHERE id=? AND status='running'`).run(status,stamp,runId);
  if(updated.changes){refreshRunPostAi(runId);postAiWorker.wake(true);}
  return Boolean(updated.changes);
}

function startupRecovery() {
  immediate(()=>{
    const stamp=nowIso();
    expireReaderJobs(db,Number.MAX_SAFE_INTEGER);
    for(const row of db.prepare("SELECT run_id FROM x_search_runs WHERE phase='capturing'").all())closeKeywordRun(Number(row.run_id),'Server 重启中断搜索，请重新搜索');
    const contextRuns=db.prepare(`SELECT DISTINCT r.id FROM crawl_runs r JOIN post_fetch_jobs j ON j.run_id=r.id WHERE r.trigger_type IN ('on_demand_context','on_demand_article') AND r.status='running' AND j.status='fetching'`).all() as Array<{id:number}>;
    for(const run of contextRuns){db.prepare(`UPDATE crawl_run_sources SET status='queued',started_at=NULL WHERE run_id=? AND status='running'`).run(run.id);db.prepare(`INSERT INTO crawl_events(run_id,occurred_at,severity,stage,error_code,message,retryable,retry_attempt) VALUES(?,?,'warning','server','CONTEXT_FETCH_RESUMED','Server 重启，主动抓取已重新排队',1,0)`).run(run.id,stamp);}
    const translationRuns=db.prepare(`SELECT DISTINCT translation_run_id AS id FROM posts WHERE translation_status='translating' AND translation_run_id IS NOT NULL`).all() as Array<{id:number}>;
    for(const run of translationRuns){db.prepare(`UPDATE crawl_run_sources SET status='failed',finished_at=? WHERE run_id=? AND status='running'`).run(stamp,run.id);db.prepare(`UPDATE crawl_runs SET status='failed',finished_at=? WHERE id=? AND status='running'`).run(stamp,run.id);db.prepare(`INSERT INTO crawl_events(run_id,occurred_at,severity,stage,error_code,message,retryable,retry_attempt) VALUES(?,?,'warning','server','TRANSLATION_RESUMED','Server 重启，主动翻译已重新排队',1,0)`).run(run.id,stamp);}
    db.prepare(`DELETE FROM collector_instance_leases`).run();
    db.prepare(`UPDATE post_fetch_jobs SET status='queued',updated_at=? WHERE status='fetching'`).run(stamp);
    db.prepare(`UPDATE author_fetch_jobs SET status='queued',updated_at=? WHERE status='fetching'`).run(stamp);
    for (const row of db.prepare(`SELECT a.run_id AS id FROM author_fetch_jobs a JOIN crawl_runs r ON r.id=a.run_id
      WHERE a.status='classifying' AND r.post_ai_status IS NULL`).all()) {
      db.prepare(`INSERT OR IGNORE INTO author_fetch_members(run_id,post_id) SELECT ?,id FROM posts WHERE first_seen_run_id=?`).run(row.id,row.id);
      db.prepare(`UPDATE crawl_runs SET status='success',finished_at=COALESCE(finished_at,?),post_ai_status='queued' WHERE id=?`).run(stamp,row.id);
      db.prepare(`UPDATE crawl_run_sources SET status='success',finished_at=COALESCE(finished_at,?) WHERE run_id=?`).run(stamp,row.id);
    }
    for (const row of db.prepare(`SELECT s.run_id AS id FROM x_search_runs s JOIN crawl_runs r ON r.id=s.run_id
      WHERE s.phase='processing' AND r.post_ai_status IS NULL`).all()) {
      db.prepare(`UPDATE crawl_runs SET status='success',finished_at=COALESCE(finished_at,?),post_ai_status='queued' WHERE id=?`).run(stamp,row.id);
      db.prepare(`UPDATE crawl_run_sources SET status='success',finished_at=COALESCE(finished_at,?) WHERE run_id=?`).run(stamp,row.id);
    }
    db.prepare(`UPDATE posts SET translation_status='queued',translation_run_id=NULL,translation_operation_id=NULL,updated_at=? WHERE translation_status='translating'`).run(stamp);
    refreshActivePostAiRuns();
    db.prepare(`UPDATE ai_messages SET status='interrupted',error_message='Server 重启，回答已中断',updated_at=? WHERE status='streaming'`).run(stamp);
    db.prepare(`UPDATE ai_conversations SET updated_at=? WHERE id IN (SELECT conversation_id FROM ai_messages WHERE status='interrupted' AND updated_at=?)`).run(stamp,stamp);
  });
}

if(!maintenanceMode){startupRecovery();expireApiRuns();}
setInterval(()=>{
  if(!maintenanceActive())try{expireApiRuns();}catch(error){console.error('X API round expiry failed',error);}
},30_000).unref();
const missingRootsTimer=setInterval(()=>{if(!maintenanceActive())void queueMissingTimelineRoots().catch(error=>console.error('Missing timeline root queue failed',error));},60_000);
missingRootsTimer.unref();

const deployedVersion = readReleaseVersion();

// Original-text previews share reader-request protection; persistence is an internal source cache.
const articlePreview = createArticlePreviewService({ dbFile, onReadableSource: rememberReadableArticle });
const articleImages = createArticleImageService({ dbFile });
function trackedArticle<T extends {articleId?:number;url:string;sourcePostXId?:string}>(url:unknown, preview:T):T {
  immediate(()=>rememberReadableArticle(db,url,preview));
  return preview;
}
app.get('/api/articles/:id/images/:imageId', c => articleImages.image(c.req.param('id'), c.req.param('imageId')));
app.get('/api/articles/preview', async c => {
  c.header('Cache-Control', 'no-store');
  try {
    const url=c.req.query('url');
    if (isXArticleLink(url)) return c.json({error:'X 文章需要原帖标识'},400);
    const saved=url && c.req.query('saved')==='1' ? db.prepare("SELECT article_id FROM reader_saved_urls WHERE owner='' AND url=?").get(url) : undefined;
    const stored=saved ? articlePreview.stored(Number(saved.article_id)) : undefined;
    return c.json(stored ?? trackedArticle(url,await articlePreview.preview(url)));
  }
  catch (error) {
    const response = articlePreviewErrorResponse(error);
    if (response.status === 429) c.header('Retry-After', '2');
    return c.json(response.body, response.status);
  }
});

// Click-only, bounded public short-link resolution; never translate or ingest.
const shortLinkRequests=new Map<string,Promise<string>>();
app.get('/api/links/resolve',async c=>{
  c.header('Cache-Control','no-store');
  const input=c.req.query('url')??'';
  if(!isPublicShortLink(input))return c.json({error:'短链接无效'},400);
  let request=shortLinkRequests.get(input);
  if(!request){
    if(shortLinkRequests.size>=4)return c.json({error:'正在解析其他链接，请稍后重试'},429);
    request=resolvePublicShortLink(input);shortLinkRequests.set(input,request);
    void request.finally(()=>{if(shortLinkRequests.get(input)===request)shortLinkRequests.delete(input);}).catch(()=>{});
  }
  try {return c.json({url:await request});}
  catch {return c.json({error:'无法安全解析此短链接，请打开原链接查看'},422);}
});

// Status reads never start translation; only an explicit version-bound POST may do so.
const xArticlePreview = createXArticlePreviewService({ dbFile, onReadableSource: rememberReadableArticle, hasRefreshedSource:(postId,url)=>Boolean(db.prepare("SELECT 1 FROM crawl_runs WHERE trigger_type='on_demand_article' AND status='success' AND run_key LIKE ? LIMIT 1").get(`article-${postId}-${url.split('/').at(-1)}-%`)), loadPost: xPostId =>
  db.prepare('SELECT x_post_id AS xPostId,source_url AS sourceUrl,body_rich_json AS bodyRichJson,updated_at AS updatedAt FROM posts WHERE x_post_id=?')
    .get(xPostId) as { xPostId: string; sourceUrl: string | null; bodyRichJson: string; updatedAt:string } | undefined });
app.get('/api/articles/x-preview', c => {
  c.header('Cache-Control', 'no-store');
  try {
    const url=c.req.query('url'),owner=c.req.query('post');
    const saved=url&&owner&&c.req.query('saved')==='1' ? db.prepare(`SELECT s.article_id FROM reader_saved_urls s
      JOIN reader_post_links l ON l.url=s.url JOIN posts p ON p.id=l.post_id
      WHERE s.url=? AND s.owner=? AND p.x_post_id=s.owner`).get(url,owner) : undefined;
    const stored=saved&&owner ? xArticlePreview.stored(Number(saved.article_id),url,owner) : undefined;
    return c.json(stored ?? trackedArticle(url,xArticlePreview.preview(url,owner)));
  }
  catch (error) {
    const safe = error instanceof XArticlePreviewError ? error : new XArticlePreviewError();
    return c.json({ error: safe.message, code: safe.code }, safe.status);
  }
});
const articleRefreshJobs = createArticleRefreshJobs({ db,
  capability: id => {
    if (!instanceEnabled(id)) return 'disabled';
    const reason=coolingReason(instanceRow(id)!)
    if(reason) throw new ArticleRefreshError(reason,409)
    const client=clients.get(id);
    if (!client || !ownsLease(client)) return 'offline';
    if (client.kind==='x-api' && !client.ready) return 'unauthorized';
    return client.articleRefreshV1 ? 'ready' : 'unsupported';
  },
  dispatch: (task,id) => {
    const client=clients.get(id)
    if(client?.articleRefreshV1)sendArticleRefresh(client,task)
  },
  capture: (task, observation) => { const item=normalizeObservation(observation as Observation);if(item.xPostId!==task.postXId)throw new XArticlePreviewError(true);return trackedArticle(task.url,xArticlePreview.capture(task.url,task.postXId,{xPostId:task.postXId,sourceUrl:item.sourceUrl,bodyRichJson:storedBody(item)})); },
  preview: task => xArticlePreview.preview(task.url,task.postXId),
});
function articleRefreshError(error:unknown){if(error instanceof ArticlePreviewError){const result=articlePreviewErrorResponse(error);return {status:result.status,body:{status:'failed',...result.body}};}const known=error instanceof ArticleRefreshError;return {status:known?error.status:422 as const,body:{status:'failed',error:known?error.message:'未能刷新文章原文，现有内容已保留'}};}
app.post('/api/articles/refresh', async c => {
  c.header('Cache-Control','no-store');
  try { const input=await c.req.json();if(!input||typeof input!=='object')throw new ArticleRefreshError('请求无效');
    if(input.postXId!==undefined){
      const result=articleRefreshJobs.request(input.url,input.postXId,input.collectorInstanceId);return c.json(result,202)
    }
    if (isXArticleLink(input.url))
      throw new ArticleRefreshError('X 文章需要原帖标识');
    return c.json({status:'ready',preview:trackedArticle(input.url,await articlePreview.preview(input.url,true))});
  }catch(error){const result=articleRefreshError(error);return c.json(result.body,result.status);}
});
app.get('/api/articles/refresh/:taskId', c => {
  c.header('Cache-Control','no-store');try{return c.json(articleRefreshJobs.status(c.req.param('taskId')));}catch(error){const result=articleRefreshError(error);return c.json(result.body,result.status);}
});
const articleReaderTranslation = new ArticleReaderTranslationService({
  translationTarget:getTranslationLanguage,
  dbFile,model:()=>models.selection('article').model,target:()=>models.target('article'),batchConcurrency:1,
  translator:(...args)=>backgroundModelSlot(()=>translateBatch(...args)),
});
app.get('/api/articles/:id/translation', c => {
  c.header('Cache-Control', 'no-store');
  try { const model = c.req.query('model'); if (model !== undefined && !/^[A-Za-z0-9][A-Za-z0-9_.-]{0,99}$/.test(model)) return c.json({error:'网页翻译模型无效'},400); const service=c.req.query('service');
    if(service!==undefined && !isService(service))return c.json({error:'网页翻译服务无效'},400);
    return c.json(articleReaderTranslation.snapshot(c.req.param('id'), model, service)); }
  catch (error) { const response = articleReaderTranslationErrorResponse(error); return c.json(response.body, response.status); }
});
app.post('/api/articles/:id/translate', async c => {
  c.header('Cache-Control', 'no-store');
  try {
    const body = await readArticleTranslationBody(c.req.raw);
    if (body && typeof body === 'object' && 'model' in body && (typeof body.model!=='string'||!/^[A-Za-z0-9][A-Za-z0-9_.-]{0,99}$/.test(body.model))) return c.json({error:'网页翻译模型无效'},400);
    return c.json(articleReaderTranslation.start(c.req.param('id'), body), 202);
  } catch (error) {
    const response = articleReaderTranslationErrorResponse(error);
    if (response.status === 429) c.header('Retry-After', '2');
    return c.json(response.body, response.status);
  }
});

app.get('/api/health', (c) => c.json({ ok:true, maintenance:maintenanceActive(),timelineSchemaVersion:1,serverInstanceId, recommendationMigration:recommendationMigrationStatus(db) }));
app.get('/api/version', (c) => {
  c.header('Cache-Control', 'no-store');
  return c.json(deployedVersion);
});

app.get('/api/posts/:id/broadcast', async (c) => {
  const id = Number(c.req.param('id'));
  if (!Number.isSafeInteger(id) || id < 1) return c.json({ error: '帖子 ID 无效' }, 400);
  const row = db.prepare(`SELECT body_rich_json AS bodyRichJson,media_json AS mediaJson FROM posts WHERE id=?`).get(id) as {bodyRichJson:string;mediaJson:string}|undefined;
  if (!row) return c.notFound();
  const body = json<StoredBody>(row.bodyRichJson, {});
  if (storedMediaItems(row.mediaJson).length > 0 || (body.links?.length ?? 0) > 0 || shortLinksFromText(body.text || '').length === 0) return c.json({ broadcastUrl: null });
  const cached = broadcastCache.get(id);
  if (cached && cached.expiresAt > Date.now()) return c.json({ broadcastUrl: cached.url });
  const broadcastUrl = await resolveBroadcastUrl(body.text || '');
  if (broadcastCache.size >= 1_000) broadcastCache.delete(broadcastCache.keys().next().value!);
  broadcastCache.set(id, { url: broadcastUrl, expiresAt: Date.now() + (broadcastUrl ? 24 : 1) * 60 * 60_000 });
  return c.json({ broadcastUrl });
});

// Reject stale boolean filters and ambiguous selections instead of silently
// returning more posts than the reader requested.
function parseContentQuery(req: HonoRequest) {
  const params = req.query();
  if (Object.keys(params).some(key => /^has[A-Z]/.test(key) && !contentFlags.some(flag => flag === key))) return null;
  if (['channel','mediaType'].some(key => (req.queries(key)?.length ?? 0) > 1)) return null;
  return parseContentFilter(params);
}

// Author pages and in-list author filters resolve the same post identities.
// In particular a subscription is not a crawl source (For You, lists, manual imports).
function authorPosts(platform:PostPlatform, id:string, handle:string|null=null) {
  if(platform==='youtube') return {
    sql:`p.id IN (SELECT id FROM posts WHERE x_post_id GLOB 'yt:*' AND first_source_id IN (
      SELECT source_id FROM youtube_sources WHERE channel_id=? OR (channel_id IS NULL AND identifier=?))
      UNION SELECT post_id FROM youtube_videos WHERE channel_id=?)`, values:[id,id,id]
  };
  if(platform==='xyz') return {
    sql:'p.id IN (SELECT e.post_id FROM podcast_episodes e JOIN podcast_sources s ON s.source_id=e.source_id WHERE s.pid=?)',
    values:[id]
  };
  return {sql:xAuthorPostsSql,values:[id,handle]};
}

app.get('/api/search-authors',c=>{
  const query=c.req.query('q')?.trim()||'';
  if(unicodeLength(query)>100)return c.json({error:'搜索关键词过长'},400);
  c.header('Cache-Control','no-store');
  return c.json({authors:suggestAuthors(db,query)});
});

app.get('/api/posts',async(c)=>{
  const started=performance.now();let checkpoint=started;
  const timings:string[]=[];
  const timed=(name:string)=>{const at=performance.now();timings.push(`${name};dur=${(at-checkpoint).toFixed(2)}`);checkpoint=at;};
  const requestedAuthor=c.req.query('author')?.trim()||'';
  const youtubeRef=youtubeAuthorRef(requestedAuthor);
  const manualId=youtubeManualSourceId(youtubeRef);
  const manualOwner=manualId ? platform.forSource('youtube-api',manualId) : undefined;
  const manualChannel=manualId && manualOwner && 'manualChannel' in manualOwner ? manualOwner.manualChannel(manualId) : undefined;
  if(manualId&&!manualChannel)return c.json({error:'手动频道不存在'},404);
  const youtubeChannel=manualChannel?.channelId ?? youtubeRef;
  const podcastChannel=podcastIdFromKey(requestedAuthor);
  const author=youtubeChannel||podcastChannel?null:requestedAuthor?normalizeAuthorHandle(requestedAuthor):'';
  if(requestedAuthor&&!author&&!youtubeChannel&&!podcastChannel)return c.json({error:'作者标识无效'},400);
  const search=youtubeChannel||podcastChannel?'':c.req.query('q')?.trim()||'';
  if(shortKeyword(search))return c.json({error:'关键词至少需要 3 个字符'},400);
  if(unicodeLength(search)>100)return c.json({error:'搜索关键词过长'},400);
  const authorMode=Boolean(author||youtubeChannel||podcastChannel);
  const subscriptionId=c.req.query('subscriptionId');
  let scope:ReturnType<typeof authorPosts>|undefined;
  if(subscriptionId!==undefined){
    if(authorMode||!/^[1-9]\d*$/.test(subscriptionId)||!Number.isSafeInteger(Number(subscriptionId)))
      return c.json({error:'作者标识无效'},400);
    const row=db.prepare('SELECT platform,external_id,identifier FROM subscriptions WHERE id=? AND external_id IS NOT NULL')
      .get(Number(subscriptionId)) as {platform:PostPlatform;external_id:string;identifier:string|null}|undefined;
    if(!row)return c.json({error:'找不到作者'},404);
    scope=authorPosts(row.platform,row.external_id,row.identifier);
  }
  const useReaderSearch=Boolean(search||scope);
  const sourceIdsRaw=!authorMode?(c.req.query('sourceIds')??c.req.query('sourceId')):undefined;
  let sourceIds:number[]=[];
  if(sourceIdsRaw!==undefined){
    if(!/^\d+(?:,\d+)*$/.test(sourceIdsRaw))return c.json({error:'来源 ID 无效'},400);
    sourceIds=[...new Set(sourceIdsRaw.split(',').map(Number))];
    if(sourceIds.length===0||sourceIds.length>50||sourceIds.some((id)=>!Number.isInteger(id)||id<=0))return c.json({error:'来源 ID 无效'},400);
    const placeholders=sourceIds.map(()=>'?').join(',');
    const found=(db.prepare(`SELECT count(*) AS total FROM crawl_sources WHERE id IN (${placeholders}) AND deleted_at IS NULL AND kind<>'context'`).get(...sourceIds) as {total:number}).total;
    if(found!==sourceIds.length)return c.json({error:'来源不存在'},400);
  }
  const sourceMembershipClause=sourceIds.length>0?`EXISTS(SELECT 1 FROM json_each(CASE WHEN json_valid(p.source_ids_json) THEN p.source_ids_json ELSE '[]' END) source_ids WHERE CAST(source_ids.value AS INTEGER) IN (${sourceIds.map(()=>'?').join(',')}))`:'';
  const favoriteMode=!authorMode&&c.req.query('favorite')==='1';
  const favoriteKind=favoriteMode?c.req.query('favoriteKind'):undefined;
  if(favoriteKind!==undefined&&!isFavoriteKind(favoriteKind))return c.json({error:'收藏类型无效'},400);
  const unreadMode=!authorMode&&c.req.query('unread')==='1';
  const dateRange=authorMode?'all':(c.req.query('dateRange')??'all');
  if(!['1d','5d','30d','all'].includes(dateRange))return c.json({error:'日期范围无效'},400);
  const orderTime=favoriteMode?'COALESCE(p.favorited_at,p.published_at,p.collected_at)':'COALESCE(p.published_at,p.collected_at)';
  const dateCutoff=dateRange==='all'?null:new Date(Date.now()-Number(dateRange.slice(0,-1))*24*60*60*1000).toISOString();
  // Keep the incoming list cursor bound to its original filters. This
  // projection only narrows the tail and never relaxes a long/short filter.
  const videoQueue=c.req.query('videoQueue')==='1';
  const extra = authorMode ? {} : parseContentQuery(c.req);
  if (!extra) return c.json({error:'内容筛选无效，请刷新页面后重新选择'},400);
  const index=contentIndex(extra);
  // The identity subquery already resolves a narrow set of rowids. Forcing the
  // general timeline/search indexes here would walk an entire archive per author.
  const channelFrom=scope ? 'posts p NOT INDEXED' : index&&!favoriteMode ? `posts p INDEXED BY ${index}` : undefined;
  const statsFrom=channelFrom??(favoriteMode?'posts p INDEXED BY idx_posts_favorited_timeline':'posts p');
  const extraPlan=contentFilter('p',extra);
  const cursorParams=contentFilterParams(extra);
  if(subscriptionId){cursorParams.set('subscriptionId',subscriptionId);cursorParams.set('q',search);}
  if(search){
    cursorParams.set('q',search);
    if(favoriteMode)cursorParams.set('favorite',favoriteKind??'all');
    if(c.req.query('sort')==='quality')cursorParams.set('sort','quality');
  }
  const contentKey=cursorParams.toString();
  const qualityMin=Number(c.req.query('qualityMin')??0),qualityMax=Number(c.req.query('qualityMax')??10);
  let qualityRange:[number,number]|undefined;
  if(!authorMode){
    if(!Number.isInteger(qualityMin)||!Number.isInteger(qualityMax)||qualityMin<0||qualityMax>10||qualityMin>qualityMax)
      return c.json({error:'质量分数区间无效'},400);
    if(qualityMin!==0||qualityMax!==10)qualityRange=[qualityMin,qualityMax];
  }
  const categoryStatClauses:string[]=[extraPlan.sql];const categoryStatValues:Array<string|number|null>=[...extraPlan.values];
  if(scope){categoryStatClauses.push(scope.sql);categoryStatValues.push(...scope.values);}
  // Filter before taking the most recent 1,000 posts. Category and keyword
  // selections stay outside this sample, as before.
  if(qualityRange){categoryStatClauses.push('p.quality_score BETWEEN ? AND ?');categoryStatValues.push(...qualityRange);}
  if(!authorMode&&!favoriteMode)categoryStatClauses.push('p.context_only=0');
  if(favoriteMode)categoryStatClauses.push('p.is_favorite=1');
  if(favoriteKind){categoryStatClauses.push('p.favorite_kind=?');categoryStatValues.push(favoriteKind);}
  if(unreadMode)categoryStatClauses.push('p.is_read=0');
  if(!authorMode&&sourceMembershipClause){categoryStatClauses.push(sourceMembershipClause);categoryStatValues.push(...sourceIds);}
  if(dateCutoff){categoryStatClauses.push(`${orderTime}>=?`);categoryStatValues.push(dateCutoff);}
  // A score-first plan sorts the entire archive before LIMIT. Scan newest
  // first so we can stop at 1,000 matches. The search index covers the common
  // case, but media and content flags need post rows. Keep dedicated indexes.
  let categoryFromPosts=statsFrom;
  if(qualityRange&&!favoriteMode&&!channelFrom){
    const index=!contentKey?'idx_posts_reader_search':unreadMode?'idx_posts_reader_unread':'idx_posts_reader_timeline';
    categoryFromPosts=`posts p INDEXED BY ${index}`;
  }
  const categories=authorMode||videoQueue||(search&&c.req.query('qualityStats')!=='1')?undefined:{sql:`SELECT category,count(*) AS count FROM (SELECT COALESCE(NULLIF(TRIM(p.category),''),'其他') AS category FROM ${categoryFromPosts} WHERE ${categoryStatClauses.join(' AND ')} ORDER BY ${orderTime} DESC,p.id DESC LIMIT 1000) recent GROUP BY category ORDER BY count DESC,category COLLATE NOCASE`,values:categoryStatValues};
  let categoryStats=!useReaderSearch&&categories?db.prepare(categories.sql).all(...categories.values) as Array<{category:string;count:number}>:[];
  timed('categories');
  const identity=authorMode&&author&&!youtubeChannel&&!podcastChannel?xIdentity(c.req.query('userId'),author):undefined
  if(c.req.query('userId') && !identity)return c.json({error:'无法确认作者身份，请刷新'},400)
  const stableAuthor=identity?.userId
  const bySource=manualChannel && !manualChannel.channelId;
  const owner=bySource ? {sql:"p.x_post_id GLOB 'yt:*' AND p.first_source_id=?",values:[manualChannel.id]}
    : youtubeChannel ? authorPosts('youtube',youtubeChannel)
    : podcastChannel ? authorPosts('xyz',podcastChannel)
    : stableAuthor ? authorPosts('x',stableAuthor,identity?.handle)
    : authorMode ? {sql:'p.author_handle=? COLLATE NOCASE',values:[author]} : undefined;
  const clauses=owner?[owner.sql]:['1=1'];
  const values:Array<string|number|null>=owner?[...owner.values]:[];
  if(author&&!youtubeChannel)clauses.push('NOT (p.context_only=1 AND EXISTS(SELECT 1 FROM repost_sightings rs WHERE rs.x_post_id=p.x_post_id))');
  if(!authorMode&&!favoriteMode)clauses.push('p.context_only=0');
  if(unreadMode) clauses.push('p.is_read=0');
  const qualityMode=!authorMode&&c.req.query('sort')==='quality';
  if(favoriteMode) clauses.push('p.is_favorite=1');
  if(favoriteKind){clauses.push('p.favorite_kind=?');values.push(favoriteKind);}
  if(sourceMembershipClause){clauses.push(sourceMembershipClause);values.push(...sourceIds);}
  if(dateCutoff){clauses.push(`${orderTime}>=?`);values.push(dateCutoff);}
  const category=c.req.query('category');if(!authorMode&&category){clauses.push('p.category=?');values.push(category);}

  let qualityStats:Array<{score:number;count:number}>|undefined;
  let unscoredCount:number|undefined;
  const categoryFrom=!authorMode&&!favoriteMode&&category?'posts p INDEXED BY idx_posts_reader_category_time':null;
  const categoryUnreadFrom=categoryFrom&&unreadMode?'posts p INDEXED BY idx_posts_reader_category_unread':null;
  clauses.push(extraPlan.sql);values.push(...extraPlan.values);
  const qualityStatsFrom=channelFrom??categoryUnreadFrom??categoryFrom??statsFrom;
  if(!useReaderSearch&&!authorMode&&c.req.query('qualityStats')==='1'){
    const histogram=db.prepare(`SELECT quality_score AS score,count(*) AS count FROM ${qualityStatsFrom} WHERE ${clauses.join(' AND ')} AND p.quality_score BETWEEN 0 AND 10 GROUP BY quality_score`).all(...values) as Array<{score:number;count:number}>;
    const counts=new Map(histogram.map((item)=>[Number(item.score),Number(item.count)]));qualityStats=Array.from({length:11},(_,score)=>({score,count:counts.get(score)??0}));
    unscoredCount=Number((db.prepare(`SELECT count(*) AS count FROM ${qualityStatsFrom} WHERE ${clauses.join(' AND ')} AND p.quality_score IS NULL`).get(...values) as {count:number}).count);
  }
  if(qualityRange&&!useReaderSearch){clauses.push('p.quality_score BETWEEN ? AND ?');values.push(...qualityRange);}
  if(!authorMode&&!favoriteMode){const shared=timelineFilterPlan(normalizeTopicFilter({...c.req.query(),...(useReaderSearch?{q:'',qualityMin:0,qualityMax:10}:{})}),Date.now(),unreadMode);clauses.splice(0,clauses.length,shared.sql,extraPlan.sql);values.splice(0,values.length,...shared.values,...extraPlan.values);}
  if(scope){clauses.push(scope.sql);values.push(...scope.values);}
  if(videoQueue)clauses.push(videoPredicate('p.media_type'));
  // Recent unread timelines must range-scan by time, not scan historical scores and sort.
  // Favorites must first restrict to saved posts, including quality and unread counts.
  // Category counts and time ordering stay on their narrow range even with sampled planner statistics.
  const recentUnread=!authorMode&&!favoriteMode&&unreadMode&&dateCutoff!==null&&!qualityMode;
  const categoryTimeline=!authorMode&&!favoriteMode&&Boolean(category)&&!qualityMode;
  const listIndex=favoriteMode?'idx_posts_favorited_timeline':recentUnread?(category?'idx_posts_reader_category_unread':'idx_posts_reader_unread'):categoryTimeline?(unreadMode?'idx_posts_reader_category_unread':'idx_posts_reader_category_time'):null;
  const listFrom=channelFrom??`posts p${listIndex?` INDEXED BY ${listIndex}`:''}`;
  timed('filters');
  const requestedLimit=Number(c.req.query('limit'));const limit=Math.min(Math.max(Number.isInteger(requestedLimit)&&requestedLimit>0?requestedLimit:50,1),100);
  const countFrom=channelFrom??(contentKey&&!search?listFrom:!authorMode&&!favoriteMode&&(search||!category)?'posts p INDEXED BY idx_posts_reader_search':categoryUnreadFrom??categoryFrom??listFrom);
  let totals:{total?:number;unreadTotal?:number}=useReaderSearch||videoQueue?{total:0,unreadTotal:0}:db.prepare(`SELECT count(*) AS total,${unreadMode?'count(*)':'count(*) FILTER (WHERE p.is_read=0)'} AS unreadTotal FROM ${countFrom} WHERE ${clauses.join(' AND ')}`).get(...values) as {total:number;unreadTotal:number};
  timed('count');
  const cursorRaw=c.req.query('cursor');let cursor:{sortTime:string;id:number;qualityScore?:number}|null=null;
  if(cursorRaw){try{const decoded=JSON.parse(Buffer.from(cursorRaw,'base64url').toString()) as Record<string,unknown>;if((decoded.contentKey??'')!==contentKey||typeof decoded.sortTime!=='string'||!Number.isInteger(decoded.id)||(qualityMode&&(!Number.isInteger(decoded.qualityScore)||Number(decoded.qualityScore)<-1||Number(decoded.qualityScore)>10)))throw new Error();cursor={sortTime:decoded.sortTime,id:Number(decoded.id),qualityScore:qualityMode?Number(decoded.qualityScore):undefined};}catch{return c.json({error:'分页游标无效'},400);}}
  const pageClauses=[...clauses];const pageValues=[...values];
  if(cursor){if(qualityMode){pageClauses.push(`(COALESCE(p.quality_score,-1) < ? OR (COALESCE(p.quality_score,-1) = ? AND (${orderTime} < ? OR (${orderTime} = ? AND p.id < ?))))`);pageValues.push(cursor.qualityScore!,cursor.qualityScore!,cursor.sortTime,cursor.sortTime,cursor.id);}else{pageClauses.push(`(${orderTime} < ? OR (${orderTime} = ? AND p.id < ?))`);pageValues.push(cursor.sortTime,cursor.sortTime,cursor.id);}}
  const orderBy=qualityMode?`COALESCE(p.quality_score,-1) DESC,${orderTime} DESC,p.id DESC`:`${orderTime} DESC,p.id DESC`;
  let rows:Array<Record<string,unknown>>;
  if(useReaderSearch){
    try {
      // Do not join an older in-flight snapshot after a write on the server connection.
      const revision=Number(db.prepare('SELECT total_changes() AS n').get()?.n);
      const matched=await readerSearch.get({from:countFrom,where:clauses.join(' AND '),values,search,contentOnly:Boolean(scope),timelineOrder:!scope&&!authorMode&&!favoriteMode,favorites:favoriteMode,orderTime,unread:unreadMode,qualityMode,qualityRange,qualityStats:!authorMode&&c.req.query('qualityStats')==='1',cursor,limit,orderBy,categories},c.req.raw.signal,revision);
      totals={total:matched.total,unreadTotal:matched.unreadTotal};
      qualityStats=matched.qualityStats;unscoredCount=matched.unscoredCount;
      rows=matched.rows;categoryStats=matched.categoryStats;
      timings.push(`search;dur=${matched.ms.toFixed(2)}`);
    } catch {
      return c.json({error:'站内搜索暂时不可用，请稍后重试'},503);
    }
  }else rows=db.prepare(`${postSelect.replace('FROM posts p',`FROM ${listFrom}`)} WHERE ${pageClauses.join(' AND ')} ORDER BY ${orderBy} LIMIT ?`).all(...pageValues,limit+1) as Array<Record<string,unknown>>;
  const count=totals.total;
  timed('page');
  const hasMore=rows.length>limit;const pageRows=rows.slice(0,limit);const posts=publicPosts(pageRows);const last=pageRows.at(-1);const lastSortTime=favoriteMode?(last?.favoritedAt||last?.sortTime):last?.sortTime;const tailCursor=last&&typeof lastSortTime==='string'?Buffer.from(JSON.stringify({sortTime:lastSortTime,id:last.id,...(contentKey?{contentKey}:{}),...(qualityMode?{qualityScore:Number.isInteger(last.qualityScore)?last.qualityScore:-1}:{})})).toString('base64url'):null;
  const nextCursor=hasMore?tailCursor:null;
  timed('assemble');
  const unreadTotal=totals.unreadTotal;
  timed('unread');
  const response=c.json(videoQueue?{posts,nextCursor}:{posts,total:count,unreadTotal,nextCursor,...(authorMode?{tailCursor}:{}),categoryStats,qualityStats,unscoredCount});
  timed('serialize');timings.push(`total;dur=${(performance.now()-started).toFixed(2)}`);
  response.headers.set('Server-Timing',timings.join(', '));
  return response;
});

app.get('/api/timeline-entries',async(c)=>{
  const search=c.req.query('q')?.trim()||'';
  if(search)return c.json({error:'关键词搜索请使用普通列表'},400);
  const sortRaw=c.req.query('sort')||'time';
  if(sortRaw!=='quotes'&&sortRaw!=='time'&&sortRaw!=='quality')return c.json({error:'排序方式无效'},400);
  const dateRange=c.req.query('dateRange')??'all';
  if(!['1d','5d','30d','all'].includes(dateRange))return c.json({error:'日期范围无效'},400);
  const sourceIdsRaw=c.req.query('sourceIds')??c.req.query('sourceId');
  let sourceIds:number[]=[];
  if(sourceIdsRaw!==undefined){
    if(!/^\d+(?:,\d+)*$/.test(sourceIdsRaw))return c.json({error:'来源 ID 无效'},400);
    sourceIds=[...new Set(sourceIdsRaw.split(',').map(Number))];
    if(sourceIds.length===0||sourceIds.length>50||sourceIds.some((id)=>!Number.isInteger(id)||id<=0))return c.json({error:'来源 ID 无效'},400);
    const placeholders=sourceIds.map(()=>'?').join(',');
    const found=(db.prepare(`SELECT count(*) AS total FROM crawl_sources WHERE id IN (${placeholders}) AND deleted_at IS NULL AND kind<>'context'`).get(...sourceIds) as {total:number}).total;
    if(found!==sourceIds.length)return c.json({error:'来源不存在'},400);
  }
  const qualityMinRaw=c.req.query('qualityMin');const qualityMaxRaw=c.req.query('qualityMax');
  let qualityMin:number|undefined;let qualityMax:number|undefined;
  if(qualityMinRaw!==undefined||qualityMaxRaw!==undefined){
    qualityMin=Number(qualityMinRaw??0);qualityMax=Number(qualityMaxRaw??10);
    if(!Number.isInteger(qualityMin)||!Number.isInteger(qualityMax)||qualityMin<0||qualityMax>10||qualityMin>qualityMax)return c.json({error:'质量分数区间无效'},400);
  }
  const requestedLimit=Number(c.req.query('limit'));const limit=Math.min(Math.max(Number.isInteger(requestedLimit)&&requestedLimit>0?requestedLimit:50,1),100);
  const extra=parseContentQuery(c.req);
  if(!extra)return c.json({error:'内容筛选无效，请刷新页面后重新选择'},400);
  const filters:AggregateMemberFilters={...extra,unread:c.req.query('unread')==='1',category:c.req.query('category')||undefined,sourceIds,qualityMin,qualityMax};
  const query={...filters,sort:sortRaw,dateRange:dateRange as 'all'|'1d'|'5d'|'30d',limit,cursor:c.req.query('cursor'),qualityStats:c.req.query('qualityStats')==='1'} as const;
  const summaryOnly=c.req.query('summaryOnly')==='1';
  let inTransaction=false;
  try {
    if(summaryOnly){
      const token=c.req.query('summaryContext');
      const context=token?decodeSummaryContext(token,query):undefined;
      const refresh=c.req.query('summaryRefresh')==='1';
      if(refresh&&!context)return c.json({error:'刷新统计需要原列表的筛选范围',code:'INVALID_SUMMARY_CONTEXT'},400);
      const summary=await timelineSummaries.get({...query,dateCutoff:context?.cutoff??undefined});
      // Statistics describe the latest read snapshot within the original filter/cutoff.
      // New content must not invalidate every subsequent read-count refresh. Keep
      // list/member cursors untouched and tell the reader its loaded window has updates.
      const updatesAvailable=Boolean(context&&summary.contentRevision!==context.revision);
      return c.json({...summary,total:summary.totalEntries,unreadTotal:summary.unreadEntries,updatesAvailable,summaryAsOf:new Date().toISOString()});
    }
    db.exec('BEGIN');inTransaction=true;
    const result=queryTimeline(db,{...query,videoQueue:c.req.query('videoQueue')==='1',includeSummary:false,qualityStats:false});
    const ids=result.entries.flatMap(entry=>entry.rootPostId!==null?[entry.rootPostId]:[]);
    const rows=ids.length?db.prepare(`${postSelect} WHERE p.id IN (${ids.map(()=>'?').join(',')})`).all(...ids) as Array<Record<string,unknown>>:[];
    const publicRows=publicPosts(rows);
    const postsById=new Map(rows.map((row,index)=>[Number(row.id),publicRows[index]]));
    const groups=attachAggregateMembers(result.entries.filter(entry=>entry.kind==='group').map(entry=>entry.xPostId),result.filter,50);
    const groupsByKey=new Map(groups.map(group=>[String(group.xPostId),group]));
    const entries=result.entries.map(entry=>entry.kind==='single'?{key:entry.xPostId,kind:'single',activityAt:entry.activityAt,entryUnread:Boolean(entry.entryUnread),post:postsById.get(entry.rootPostId!)}:{...groupsByKey.get(entry.xPostId),key:entry.xPostId,kind:'group',activityAt:entry.activityAt,rootPost:postsById.get(entry.rootPostId! )??null});
    db.exec('COMMIT');inTransaction=false;
    const {filter,...response}=result;
    const summary=(!query.cursor&&c.req.query('includeSummary')!=='0')||query.qualityStats?await timelineSummaries.get({...query,dateCutoff:filter.dateCutoff}):undefined;
    // Statistics are a later read of the same fixed date/filter scope, not a
    // frozen page denominator. Keep page revisions distinct from summary ones.
    return c.json({...response,...summary,entries,contentRevision:result.contentRevision,stateRevision:result.stateRevision,
      updatesAvailable:result.updatesAvailable||Boolean(summary&&summary.contentRevision!==result.contentRevision),
      summaryContentRevision:summary?.contentRevision,summaryStateRevision:summary?.stateRevision,
      summaryContext:summaryContext(query,result),total:summary?.totalEntries,unreadTotal:summary?.unreadEntries});
  } catch(error) {
    if(inTransaction)db.exec('ROLLBACK');
    if(error instanceof TimelineQueryError)return c.json({error:error.message,code:error.code},error.status);
    throw error;
  }
});
app.get('/api/aggregate-posts',(c)=>c.json({error:'列表已更新，请刷新页面',code:'READER_VERSION_EXPIRED'},409));
app.on(['GET','POST','PATCH'],['/api/aggregate-posts/:xPostId/members','/api/aggregate-posts/:xPostId/read-scope','/api/aggregate-posts/:xPostId/read'],c=>c.json({error:'列表已更新，请刷新页面',code:'READER_VERSION_EXPIRED'},409));

function parseAggregateReadFilters(value:unknown):{filters:AggregateMemberFilters}|{error:string} {
  if(!value||typeof value!=='object'||Array.isArray(value))return{error:'必须明确指定标记范围，请刷新页面'};
  const raw=value as Record<string,unknown>;
  const extra=parseContentFilter(raw);
  if(!extra)return {error:'内容筛选无效'};
  if(Object.keys(raw).some(key=>!['channel',...contentFlags,'unread','category','sourceIds','qualityMin','qualityMax','search','dateCutoff'].includes(key)))return{error:'筛选参数无效'};
  if(raw.unread!==undefined&&typeof raw.unread!=='boolean')return{error:'未读筛选无效'};
  if(raw.category!==undefined&&(typeof raw.category!=='string'||raw.category.length>24))return{error:'分类筛选无效'};
  if(raw.search!==undefined&&(typeof raw.search!=='string'||unicodeLength(raw.search)>100))return{error:'搜索筛选无效'};
  if(raw.dateCutoff!==undefined&&raw.dateCutoff!==null&&(typeof raw.dateCutoff!=='string'||!Number.isFinite(Date.parse(raw.dateCutoff))))return{error:'日期范围无效'};
  const qualityMin=raw.qualityMin??0,qualityMax=raw.qualityMax??10;
  if(typeof qualityMin!=='number'||typeof qualityMax!=='number'||!Number.isInteger(qualityMin)||!Number.isInteger(qualityMax)||qualityMin<0||qualityMax>10||qualityMin>qualityMax)return{error:'分数筛选无效'};
  if(raw.sourceIds!==undefined&&(!Array.isArray(raw.sourceIds)||raw.sourceIds.length>50||raw.sourceIds.some(id=>typeof id!=='number'||!Number.isInteger(id)||id<=0)))return{error:'来源筛选无效'};
  return{filters:{...extra,unread:raw.unread===true,category:raw.category as string|undefined,search:raw.search as string|undefined,sourceIds:raw.sourceIds as number[]|undefined,qualityMin,qualityMax,dateCutoff:typeof raw.dateCutoff==='string'?raw.dateCutoff:undefined}};
}

// Preparing is read-only. Once received, the client reuses the exact IDs for every retry.
app.post('/api/timeline-entries/:xPostId/read-scope',async(c)=>{
  const xPostId=c.req.param('xPostId');
  if(!isXPostId(xPostId))return c.json({error:'X 帖子 ID 无效'},400);
  let input:Record<string,unknown>;
  try{input=await c.req.json<Record<string,unknown>>();}catch{return c.json({error:'标记范围无效，请刷新页面'},400);}
  const parsed=parseAggregateReadFilters(input?.filters);
  if('error' in parsed)return c.json({error:parsed.error},400);
  if(input.memberRevision!==undefined&&!Number.isSafeInteger(input.memberRevision))return c.json({error:'范围版本无效'},400);
  refreshReaderTrees(db);
  const entry=db.prepare(`SELECT member_revision FROM reader_entries WHERE x_post_id=? AND kind='group'`).get(xPostId) as {member_revision:number}|undefined;
  if(!entry)return c.json({error:'聚合帖子不存在'},404);
  const rows=aggregateReadScope(xPostId,parsed.filters);
  if(rows.length>5000)return c.json({error:'跟帖范围超过 5000 条，请缩小筛选范围后重试'},413);
  return c.json({changed:input.memberRevision!==undefined&&input.memberRevision!==entry.member_revision,rootId:rows.find(row=>row.isRoot===1)?.id??null,ids:rows.map(row=>row.id),unreadIds:rows.filter(row=>row.isRead!==1).map(row=>row.id)});
});

app.patch('/api/timeline-entries/:xPostId/read',async(c)=>{
  const xPostId=c.req.param('xPostId');
  if(!isXPostId(xPostId))return c.json({error:'X 帖子 ID 无效'},400);
  let input:Record<string,unknown>;
  try{input=await c.req.json<Record<string,unknown>>();}catch{return c.json({error:'标记范围无效，请刷新页面'},400);}
  if(typeof input?.isRead!=='boolean')return c.json({error:'必须明确指定标记范围，请刷新页面'},400);
  const parsed=parseAggregateReadFilters(input.filters);
  if('error' in parsed)return c.json({error:parsed.error},400);
  if(input.ids!==undefined&&(!Array.isArray(input.ids)||input.ids.length>5000||input.ids.some(id=>typeof id!=='number'||!Number.isInteger(id)||id<=0)))return c.json({error:'跟帖范围无效'},400);
  const ids=input.ids===undefined?undefined:[...new Set(input.ids as number[])];
  // A frozen scope remains valid even if its original group has since disappeared.
  refreshReaderTrees(db);
  if(ids===undefined&&!db.prepare(`SELECT 1 FROM reader_entries WHERE x_post_id=? AND kind='group'`).get(xPostId))return c.json({error:'聚合帖子不存在'},404);
  return c.json(markAggregateRead(xPostId,input.isRead,parsed.filters,ids));
});

app.get('/api/timeline-entries/:xPostId/members',(c)=>{
  const xPostId=c.req.param('xPostId');
  if(!isXPostId(xPostId))return c.json({error:'X 帖子 ID 无效'},400);
  const search=c.req.query('q')?.trim()||'';
  if(unicodeLength(search)>100)return c.json({error:'搜索关键词过长'},400);
  const sourceIdsRaw=c.req.query('sourceIds')??c.req.query('sourceId');
  let sourceIds:number[]=[];
  if(sourceIdsRaw!==undefined){
    if(!/^\d+(?:,\d+)*$/.test(sourceIdsRaw))return c.json({error:'来源 ID 无效'},400);
    sourceIds=[...new Set(sourceIdsRaw.split(',').map(Number))];
    if(sourceIds.length===0||sourceIds.length>50||sourceIds.some((id)=>!Number.isInteger(id)||id<=0))return c.json({error:'来源 ID 无效'},400);
    const placeholders=sourceIds.map(()=>'?').join(',');
    const found=(db.prepare(`SELECT count(*) AS total FROM crawl_sources WHERE id IN (${placeholders}) AND deleted_at IS NULL AND kind<>'context'`).get(...sourceIds) as {total:number}).total;
    if(found!==sourceIds.length)return c.json({error:'来源不存在'},400);
  }
  const qualityMinRaw=c.req.query('qualityMin');const qualityMaxRaw=c.req.query('qualityMax');
  let qualityMin:number|undefined;let qualityMax:number|undefined;
  if(qualityMinRaw!==undefined||qualityMaxRaw!==undefined){
    const min=Number(qualityMinRaw??0);const max=Number(qualityMaxRaw??10);
    if(!Number.isInteger(min)||!Number.isInteger(max)||min<0||max>10||min>max)return c.json({error:'质量分数区间无效'},400);
    qualityMin=min;qualityMax=max;
  }
  const requestedLimit=Number(c.req.query('limit'));const limit=Math.min(Math.max(Number.isInteger(requestedLimit)&&requestedLimit>0?requestedLimit:50,1),50);
  const cutoffRaw=c.req.query('dateCutoff'),dateRange=c.req.query('dateRange')??'all';
  if(!['all','1d','5d','30d'].includes(dateRange)||cutoffRaw!==undefined&&!Number.isFinite(Date.parse(cutoffRaw)))return c.json({error:'日期范围无效'},400);
  const dateCutoff=cutoffRaw??(dateRange==='all'?undefined:new Date(Date.now()-Number(dateRange.slice(0,-1))*86400000).toISOString());
  const extra=parseContentQuery(c.req);
  if(!extra)return c.json({error:'内容筛选无效，请刷新页面后重新选择'},400);
  const filters:AggregateMemberFilters={...extra,unread:c.req.query('unread')==='1',category:c.req.query('category')||undefined,sourceIds:sourceIds.length>0?sourceIds:undefined,qualityMin,qualityMax,search:search||undefined,dateCutoff};
  if(search)return c.json({error:'关键词搜索请使用普通列表'},400);
  db.exec('BEGIN');
  try {
  const group=getAggregate(xPostId);
  if(!group){db.exec('COMMIT');return c.json({error:'聚合帖子不存在'},404);}
  const page=treeMemberPage(xPostId,filters,limit,group.memberRevision,c.req.query('cursor'));
  const matching=aggregateMatchingCounts(xPostId,filters);
  const groupQualityScore=aggregateGroupQualityScores([xPostId]).get(xPostId)??null;
  db.exec('COMMIT');
  return c.json({...page,actualCount:matching.matchedCount,actualUnreadCount:matching.matchedUnreadCount,aggregate:{...group,...matching,groupQualityScore}});
  }catch(error){db.exec('ROLLBACK');if(error instanceof TimelineQueryError)return c.json({error:error.message,code:error.code},error.status);throw error;}
});

app.get('/api/aggregate-posts/:xPostId/avatar', async (c) => {
  const xPostId=c.req.param('xPostId');if(!isXPostId(xPostId))return c.notFound();
  const local=db.prepare(`SELECT author_avatar_url AS url FROM posts WHERE x_post_id=?`).get(xPostId) as {url:string|null}|undefined;
  const url = local?.url || getAggregateSnapshot(xPostId)?.authorAvatarUrl;
  return cachedTimelineAvatar(url, c.req.raw, c.req.query('size') === '200');
});

app.get('/api/aggregate-posts/:xPostId/media/:index', async (c) => {
  const xPostId=c.req.param('xPostId');const index=Number(c.req.param('index'));
  if(!isXPostId(xPostId)||!Number.isInteger(index)||index<0||index>7)return c.notFound();
  const row={mediaJson:JSON.stringify(getAggregateSnapshot(xPostId)?.mediaItems??[])};
  const item=storedMediaItems(row?.mediaJson)[index];
  if(!item||item.type==='video')return c.notFound();
  return cachedMedia(item.url,c.req.raw);
});

app.get('/api/aggregate-posts/:xPostId/media/:index/poster', async (c) => {
  const xPostId=c.req.param('xPostId');const index=Number(c.req.param('index'));
  if(!isXPostId(xPostId)||!Number.isInteger(index)||index<0||index>7)return c.notFound();
  const row={mediaJson:JSON.stringify(getAggregateSnapshot(xPostId)?.mediaItems??[])};
  const item=storedMediaItems(row?.mediaJson)[index];
  return item?.type==='video'?cachedMedia(item.posterUrl,c.req.raw):c.notFound();
});

app.get('/api/aggregate-posts/:xPostId/links/:index/image', async (c) => {
  const xPostId=c.req.param('xPostId');const index=Number(c.req.param('index'));
  if(!isXPostId(xPostId)||!Number.isInteger(index)||index<0||index>=maxLinks)return c.notFound();
  const row={rootSnapshotJson:JSON.stringify(getAggregateSnapshot(xPostId))};
  const snapshot=json<{links?:StoredLink[]}>(row?.rootSnapshotJson,{});
  const link=Array.isArray(snapshot.links)?snapshot.links[index]:null;
  return cachedMedia(link?.imageUrl,c.req.raw);
});

app.get('/api/posts/podcast/:eid',c=>{
  const eid=c.req.param('eid');
  if(!podcastIdPattern.test(eid))return c.json({error:'单集 ID 无效'},400);
  const post=storedPostByXId(podcastPrefix+eid);
  return post?c.json({post:publicPost(post),threadPosts:[]}):c.json({error:'单集不存在'},404);
});
app.get('/api/posts/youtube/:videoId',c=>{
  const id=c.req.param('videoId');
  if(!youtubeVideoId.test(id))return c.json({error:'YouTube 视频 ID 无效'},400);
  const post=storedPostByXId(youtubePostPrefix+id);
  return post?c.json({post:publicPost(post),threadPosts:[]}):c.json({error:'视频已不可用'},404);
});

// Local-only discussion lookup. Opening a detail never queues an upstream
// request. Missing roots are returned as placeholders for explicit fetching.
app.get('/api/posts/x/:xPostId/discussion',c=>{
  const key=c.req.param('xPostId');
  const {before,after}=c.req.query();
  if(!isXPostId(key) || (before!==undefined && after!==undefined) ||
     (before!==undefined && !isXPostId(before)) || (after!==undefined && !isXPostId(after)))
    return c.json({error:'X 帖子 ID 无效'},400);
  const page=discussionPage(db,key,before?{direction:'before',anchor:before}:after?{direction:'after',anchor:after}:undefined);
  if(!page)return c.json({error:'帖子不存在'},404);
  const ids=page.members.flatMap(m=>m.id==null?[]:[m.id]);
  const rows=ids.length?db.prepare(`${postSelect} WHERE p.id IN (${ids.map(()=>'?').join(',')})`).all(...ids):[];
  // Parents are first-class rows here. Do not fetch or duplicate the parent
  // payload for every reply, especially across a page boundary.
  const hydrated=new Map(attachQuoteTranslations(db,rows).map(row=>[Number(row.id),publicPostBase(row)]));
  const posts=page.members.map(m=>({
    ...((m.id!=null?hydrated.get(m.id):null)??{missing:true,xPostId:m.key}),
    treeParentKey:m.parent,treeDepth:m.depth,treeReadable:m.readable,
  }));
  return c.json({key:page.key,before:page.before,after:page.after,posts});
});

app.get('/api/posts/x/:xPostId',(c)=>{
  const xPostId=c.req.param('xPostId');
  if(!/^\d{1,30}$/.test(xPostId))return c.json({error:'X 帖子 ID 无效'},400);
  const post=storedPostByXId(xPostId);
  if(!post)return c.json({error:'帖子不存在'},404);
  return c.json({post:publicPost(post),threadPosts:threadPostsForRoot(Number(post.id))});
});

app.get('/api/author-subscriptions',c=>{
  const key=c.req.query('author')||''
  const youtube=youtubeAuthorChannel(key), podcast=podcastIdFromKey(key)
  const handle=normalizeAuthorHandle(key)
  if(!youtube&&!podcast&&!handle)return c.json({error:'作者无效'},400)
  const identity=!youtube&&!podcast?xSubscriptionIdentity(c.req.query('userId'),handle):undefined
  if(c.req.query('userId')&&!identity)return c.json({error:'无法确认作者身份'},400)
  const keyId=youtube||podcast||identity?.userId
  const object=db.prepare(`SELECT id,category FROM subscriptions WHERE platform=? AND external_id=?`)
    .get(youtube?'youtube':podcast?'xyz':'x',keyId??null)
  // Keep account membership separate. A synced channel can also be subscribed to locally.
  const subscriptions=db.prepare(`SELECT s.collector_instance_id instanceId,s.id sourceId,s.enabled,s.manual,s.from_account
    FROM crawl_sources s JOIN collector_instances i ON i.id=s.collector_instance_id
    WHERE i.deleted_at IS NULL AND s.deleted_at IS NULL AND s.subscription_id=? AND (s.manual=1 OR s.from_account=1)`)
    .all(object?.id??null).map(r=>({instanceId:r.instanceId,sourceId:r.sourceId,enabled:!!r.enabled,
      manual:!!r.manual,account:!!r.from_account}))
  c.header('Cache-Control','no-store')
  return c.json({subscriptions,userId:identity?.userId,category:object?.category??null})
})

app.get('/api/authors/:handle',(c)=>{
  const authorHandle=normalizeAuthorHandle(c.req.param('handle'));if(!authorHandle)return c.json({error:'作者标识无效'},400);
  const identity=xIdentity(c.req.query('userId'),authorHandle)
  return c.json({authorHandle:identity?.handle||authorHandle,authorName:identity?.name??authorNameForHandle(identity?.handle||authorHandle),blocked:isBlockedAuthor(identity?.handle||authorHandle,identity?.userId)});
});

app.get('/api/authors/:handle/refresh',(c)=>{
  const authorHandle=normalizeAuthorHandle(c.req.param('handle'));if(!authorHandle)return c.json({error:'作者标识无效'},400);
  const identity=xIdentity(c.req.query('userId'),authorHandle)
  return c.json(authorFetchStatus(identity?.handle||authorHandle,identity?.userId));
});

type KeywordRun={runId:number;collectorInstanceId:number;id:string;query:string;phase:'capturing'|'processing'|'done'|'failed';error:string|null};
function keywordRun(id:string|number) {
  return db.prepare(`SELECT s.run_id AS runId,r.run_key AS id,r.collector_instance_id AS collectorInstanceId,
      i.name AS collectorInstance,i.deleted_at AS collectorDeletedAt,i.kind AS collectorKind,
      s.query,s.phase,s.error,s.partial
    FROM x_search_runs s JOIN crawl_runs r ON r.id=s.run_id
    LEFT JOIN collector_instances i ON i.id=r.collector_instance_id
    WHERE ${typeof id==='number'?'s.run_id':'r.run_key'}=?`).get(id) as KeywordRun|undefined;
}
function keywordRows(runId:number) {
  return publicPosts(db.prepare(`${postSelect} JOIN x_search_members m ON m.post_id=p.id WHERE m.run_id=? ORDER BY m.position`).all(runId) as Record<string,unknown>[]);
}
function closeKeywordRun(runId:number,error:string|null) {
  const status=error?'failed':'success',stamp=nowIso();
  const changed=db.prepare("UPDATE x_search_runs SET phase=?,error=? WHERE run_id=? AND phase IN ('capturing','processing')").run(error?'failed':'done',error,runId);
  if(!changed.changes)return;
  const counts=db.prepare(`SELECT count(CASE WHEN quality_score>=6 THEN 1 END) visible,count(CASE WHEN quality_score<6 THEN 1 END) filtered,count(CASE WHEN score_pending=1 THEN 1 END) pending FROM posts p JOIN x_search_members m ON m.post_id=p.id WHERE m.run_id=?`).get(runId)!;
  db.prepare('UPDATE crawl_runs SET status=?,finished_at=? WHERE id=?').run(status,stamp,runId);
  db.prepare('UPDATE crawl_run_sources SET status=?,finished_at=?,visible_count=?,luna_filtered_count=?,ai_pending_count=? WHERE run_id=?').run(status,stamp,counts.visible,counts.filtered,counts.pending,runId);
  if(error)db.prepare("INSERT INTO crawl_events(run_id,occurred_at,severity,stage,error_code,message,retryable,retry_attempt) VALUES(?,?,'error','collector','X_SEARCH_FAILED',?,1,0)").run(runId,stamp,error);
}
function createKeywordRun(job:Pick<SearchJob,'id'|'query'|'lease'>,instanceId=1) {
  immediate(()=>{
    const stamp=nowIso(),client=[...clients.values()].find(c=>c.leaseToken===job.lease);
    const id=Number(db.prepare(`INSERT INTO crawl_runs(run_key,collector_owner_id,collector_instance,settings_revision,trigger_type,started_at,status,extractor_version,filter_version,created_at) VALUES(?,?,?,?,'on_demand_search',?,'running','collector-v3-json','search-v2',?)`).run(job.id,client?.ownerId??null,client?.instance??null,settingsRevision(),stamp,stamp).lastInsertRowid);
    db.prepare('UPDATE crawl_runs SET collector_instance_id=? WHERE id=?').run(client?.instanceId||instanceId,id)
    db.prepare("INSERT INTO x_search_runs(run_id,query,phase) VALUES(?,?,'capturing')").run(id,job.query);
    db.prepare("INSERT INTO crawl_run_sources(run_id,source_id,status,started_at,created_at) SELECT ?,id,'running',?,? FROM crawl_sources WHERE source_key='system-context-posts'").run(id,stamp,stamp);
  });
}
function storeKeywordHits(job:SearchJob,hits:SearchHit[]) {
  immediate(()=>{
    const run=keywordRun(job.id);
    if(!run||run.phase!=='capturing')throw new SearchError('搜索抓取已结束',409);
    const sourceId=Number(db.prepare('SELECT source_id FROM crawl_run_sources WHERE run_id=?').get(run.runId)!.source_id);
    const stamp=nowIso();let added=0;
    for(const [position,hit] of hits.entries()){
      const item=normalizeObservation({...hit.capture,...hit,sourceUrl:'https://x.com/i/web/status/'+hit.xPostId,extractionMethod:'x_keyword_search'});
      const stored=upsertContextObservation(item,sourceId,run.runId,stamp);
      db.prepare('INSERT INTO x_search_members(run_id,post_id,position) VALUES(?,?,?)').run(run.runId,stored.id,position);
      if(stored.inserted)added++;
      for(const xid of [item.replyToXPostId,item.quotePost?.xPostId,item.repostPost?.xPostId,hit.capture?.quotedId,hit.capture?.repostedId]){
        if(typeof xid==='string'&&isXPostId(xid)&&xid!==hit.xPostId)db.prepare('INSERT OR IGNORE INTO x_instance_backfill VALUES(?,0,?,?)').run(xid,run.collectorInstanceId,run.runId);
      }
      if(item.bodyTruncated||item.articleTruncated||(stored.inserted&&!item.isReply&&!item.isRepost&&item.replyCount>0))db.prepare('INSERT OR IGNORE INTO x_instance_backfill VALUES(?,1,?,?)').run(hit.xPostId,run.collectorInstanceId,run.runId);
    }
    db.prepare('UPDATE crawl_run_sources SET observed_count=?,unique_new_count=?,duplicate_count=? WHERE run_id=?').run(hits.length,added,hits.length-added,run.runId);
    db.prepare("UPDATE x_search_runs SET phase='processing' WHERE run_id=?").run(run.runId);
    db.prepare("UPDATE crawl_runs SET status='success',finished_at=?,post_ai_status='queued' WHERE id=?").run(stamp,run.runId);
    db.prepare("UPDATE crawl_run_sources SET status='success',finished_at=? WHERE run_id=?").run(stamp,run.runId);
    refreshRunPostAi(run.runId);
    postAiWorker.wake();
  });
}
function serviceKeywordWork() {
  if(maintenanceActive())return;
  if(db.prepare('SELECT 1 FROM youtube_reader_jobs WHERE deadline>0 AND deadline<=? LIMIT 1').get(Date.now()))immediate(()=>expireReaderJobs(db))
  for(const queue of searches.values())queue.update()
  for(const client of clients.values())if(client.ready&&ownsLease(client))serviceBackfill(client)
}
// Entries submitted during a quota cooldown may already be queued. Resume
// once on the same lease, without resending the active jobs on every poll.
const waitingForApi = new WeakSet<Machine>()
function serviceBackfill(client:Machine){
  if(client.kind==='x-api' && !mayFetch(client.instanceId)){waitingForApi.add(client);return}
  if(waitingForApi.delete(client))pushPendingPostFetches(client,true)
  const systemRun=Number(db.prepare("SELECT id FROM crawl_runs WHERE run_key='system-context-posts'").get()?.id);
  if(!systemRun)return;
  // In-flight jobs and failed jobs in cooldown must not occupy the first
  // 30 slots. Never reassign another collector's failed job.
  const refs=db.prepare(`SELECT b.rowid AS ref_id,b.x_post_id,b.own_capture,j.status,j.collector_instance_id AS owner,t.stopped
    FROM x_instance_backfill b LEFT JOIN post_fetch_jobs j ON j.x_post_id=b.x_post_id
    LEFT JOIN x_api_post_retry t ON t.collector_instance_id=b.collector_instance_id AND t.x_post_id=b.x_post_id
    WHERE b.collector_instance_id=? AND (t.retry_at IS NULL OR t.retry_at<=? OR j.status='success')
      AND (b.own_capture=1 OR j.status IS NULL OR j.status IN ('success','deleted','exhausted') OR t.stopped IS NOT NULL
      OR (j.status='failed' AND j.collector_instance_id<>b.collector_instance_id AND ?=1 AND EXISTS (
        SELECT 1 FROM x_api_post_retry other WHERE other.collector_instance_id=j.collector_instance_id AND other.x_post_id=j.x_post_id))
      OR (j.status='failed' AND COALESCE(j.collector_instance_id,1)=b.collector_instance_id AND j.updated_at<?))
    ORDER BY b.rowid LIMIT 30`).all(client.instanceId,nowIso(),+(client.kind==='x-api'),new Date(Date.now()-automaticOriginalRetryMs).toISOString());
  for(const ref of refs){
    const xid=String(ref.x_post_id);
    // Each account needs its own recorded reference. Only reuse a completed
    // queue slot. A target explicitly reported deleted remains stopped.
    const independent=!ref.stopped && client.kind==='x-api' && ref.owner!==client.instanceId &&
      (ref.status==='failed'||ref.status==='exhausted') &&
      db.prepare('SELECT 1 FROM x_api_post_retry WHERE collector_instance_id=? AND x_post_id=?').get(ref.owner,xid)
    if(!independent && (ref.stopped||ref.status==='deleted'||ref.status==='exhausted')){
      db.prepare('DELETE FROM x_instance_backfill WHERE rowid=?').run(ref.ref_id);
      continue;
    }
    const existing=db.prepare("SELECT extractor_version,CASE WHEN json_valid(raw_capture_json) THEN json_extract(raw_capture_json,'$.extractionMethod') END AS method FROM posts WHERE x_post_id=?").get(xid)
    const complete=existing&&existing.extractor_version!=='quoted-snapshot'&&existing.method!=='repost_original'
    if(ref.own_capture || (independent && !complete)) {
      if(Number(db.prepare("SELECT count(*) AS n FROM post_fetch_jobs WHERE run_id=? AND status IN ('queued','fetching') AND COALESCE(collector_instance_id,1)=?").get(systemRun,client.instanceId)?.n)>=20)break;
      if(independent){
        const stamp=nowIso()
        const queued=db.prepare(`UPDATE post_fetch_jobs SET status='queued',requested_at=?,updated_at=?,last_error=NULL,
          run_id=?,force_overwrite=0,collector_instance_id=?,manual_requested_at=NULL
          WHERE x_post_id=? AND collector_instance_id=? AND status IN ('failed','exhausted')`)
          .run(stamp,stamp,systemRun,client.instanceId,xid,ref.owner)
        if(queued.changes)sendPostFetch(client,xid,'background')
      }else queueScheduledThreadFetches(systemRun,[xid],client.instanceId)
    }else if(!complete)queueAutomaticOriginalFetches([xid],20,client.instanceId)
    if(ref.status==='success'||complete||(ref.own_capture&&db.prepare('SELECT 1 FROM post_fetch_jobs WHERE x_post_id=?').get(xid)))
      db.prepare('DELETE FROM x_instance_backfill WHERE rowid=?').run(ref.ref_id);
  }
}

const searches=new Map<number,XSearchJobs>()
function searchFor(id:number){
  let queue=searches.get(id)
  if(!queue){
    queue=new XSearchJobs(()=>{
      const c=clients.get(id)
      return c&&ownsLease(c)&&mayFetch(id)?{...c,keywordSearchV1:c.keywordIngestV2}:undefined
    },Date.now,{created:job=>createKeywordRun(job,id),captured:storeKeywordHits,failed:(job,error)=>immediate(()=>{const run=keywordRun(job.id);if(run)closeKeywordRun(run.runId,error);})})
    searches.set(id,queue)
  }
  return queue
}
const keywordTimer=setInterval(()=>{try{serviceKeywordWork();}catch(e){console.error('X search work dispatch failed',e);}},5000);
keywordTimer.unref();

const searchApi=new Hono();
searchApi.onError((error,c)=>{
  if(error instanceof SearchError)return c.json({error:error.message},error.status);
  throw error;
});
searchApi.use('*',async(c,next)=>{c.header('Cache-Control','private, no-store');await next();});
searchApi.post('/',async c=>{
  const input=await c.req.json().catch(()=>null);
  let iid=1
  try{
    if(Number.isSafeInteger(input?.collectorInstanceId)&&instanceRow(input.collectorInstanceId)?.kind==='youtube-api'){
      try{iid=chooseInstance('keyword_search',input.collectorInstanceId,'youtube')}catch(e){return c.json({error:(e as Error).message},409)}
      const id=immediate(()=>enqueueYouTube(db,iid,{query:typeof input.query==='string'?input.query:''}))
      return c.json({id,status:'queued'},202)
    }
    try{iid=chooseInstance('keyword_search',input?.collectorInstanceId)}catch(e){
      return c.json({error:(e as Error).message},409)
    }
    const job=searchFor(iid).create(input?.query);
    return c.json({id:job.id,status:job.status},202);
  }catch(error){
    if(error instanceof SearchError && error.status===503){
      const id=crypto.randomUUID();
      createKeywordRun({id,query:input.query.trim(),lease:''},iid);immediate(()=>closeKeywordRun(keywordRun(id)!.runId,error.message));
      return c.json({id,error:error.message},503);
    }
    throw error;
  }
});
searchApi.post('/channel/history',async c=>{
  const body=await c.req.json().catch(()=>null)
  let iid:number
  if(!Number.isSafeInteger(body?.collectorInstanceId)||typeof body?.channelId!=='string')throw new SearchError('请选择 YouTube 采集器',400)
  try{iid=chooseInstance('fetch_author_history',body.collectorInstanceId,'youtube')}catch(e){return c.json({error:(e as Error).message},409)}
  const id=immediate(()=>enqueueYouTube(db,iid,{channelId:body.channelId,beforeId:body.beforeId}))
  return c.json({id},202)
})
searchApi.get('/channel/history/:id',c=>{
  const status=historyStatus(db,c.req.param('id'))
  if(!status)throw new SearchError('找不到频道历史补抓任务',404)
  return c.json(status)
})
searchApi.get('/:id',c=>{
  const run=keywordRun(c.req.param('id'));
  if(!run)throw new SearchError('未找到这次搜索',404);
  const count=Number(db.prepare('SELECT count(*) n FROM x_search_members WHERE run_id=?').get(run.runId)?.n);
  const status=run.phase==='capturing'?'running':run.phase==='done'?'succeeded':run.phase;
  if(c.req.query('summary')==='1')return c.json({...run,status,count});
  // Old tabs may still poll the v1 response until the next page load.
  const results=db.prepare(`SELECT p.x_post_id AS xPostId,p.author_name AS authorName,p.author_handle AS authorHandle,p.published_at AS publishedAt,
    json_extract(p.body_rich_json,'$.text') AS bodyText,json_extract(p.quote_post_json,'$.text') AS quoteText,
    json_array_length(p.media_json)>0 AS hasMedia,p.is_favorite AS favorite,p.favorite_kind AS favoriteKind
    FROM x_search_members m JOIN posts p ON p.id=m.post_id WHERE m.run_id=? ORDER BY m.position`).all(run.runId);
  return c.json({...run,status,count,results});
});
searchApi.post('/:id/favorites/:xPostId',async c=>{
  const run=keywordRun(c.req.param('id'));
  const hit=run&&db.prepare('SELECT p.id FROM posts p JOIN x_search_members m ON m.post_id=p.id WHERE m.run_id=? AND p.x_post_id=?').get(run.runId,c.req.param('xPostId'));
  if(!hit)throw new SearchError('搜索结果中没有该帖',404);
  const text=await c.req.text();let input;
  try{input=text?JSON.parse(text):{};}catch{throw new SearchError('请求无效',400);}
  if(!input||typeof input!=='object'||Array.isArray(input))throw new SearchError('请求无效',400);
  const enabled=input.isFavorite===undefined?true:input.isFavorite,kind=input.favoriteKind;
  if(typeof enabled!=='boolean'||(kind!==undefined&&(!enabled||!isFavoriteKind(kind))))throw new SearchError('收藏类型无效',400);
  const postId=Number(hit.id);immediate(()=>writeFavorite(postId,enabled,kind,nowIso()));return c.json({postId,favorite:enabled,...favoriteState(postId)});
});
searchApi.get('/:id/posts',c=>{
  const run=keywordRun(c.req.param('id'));
  if(!run)throw new SearchError('未找到这次搜索',404);
  const posts:Record<string,unknown>[]=keywordRows(run.runId);
  return c.json({posts,total:posts.length,unreadTotal:posts.filter(p=>!p.isRead).length,nextCursor:null});
});
app.route('/api/reader-search',searchApi);
app.route('/api/x-search',searchApi);

app.post('/api/authors/:handle/refresh',async(c)=>{
  const authorHandle=normalizeAuthorHandle(c.req.param('handle'));if(!authorHandle)return c.json({error:'作者标识无效'},400);
  const body=await c.req.json().catch(()=>null)
  const beforeId=c.req.query('beforeId')??null
  const userId=c.req.query('userId')??body?.userId
  const identity=xIdentity(userId,authorHandle)
  if(userId&&!identity)return c.json({error:'作者身份无效，请刷新'},400)
  const handle=identity?.handle||authorHandle
  if(beforeId!==null&&(!/^[1-9]\d{0,24}$/.test(beforeId)||!db.prepare(`SELECT 1 FROM posts WHERE platform='x' AND x_post_id=? AND
      (x_author_id=? OR ((x_author_id IS NULL OR ? IS NULL) AND author_handle=? COLLATE NOCASE))`).get(beforeId,userId??null,userId??null,handle)))
    return c.json({error:'请刷新作者页后重试'},400)
  let iid:number
  try{iid=chooseInstance(beforeId?'fetch_author_history':'fetch_author',c.req.query('collectorInstanceId')??body?.collectorInstanceId)}catch(e){return c.json({error:(e as Error).message},409)}
  const result=requestAuthorFetch(handle,iid,beforeId,identity?.userId);return c.json(result,result.status==='queue_full'?429:result.status==='busy'?409:200);
});

app.get('/api/posts/x/:xPostId/resolve',(c)=>{
  const xPostId=c.req.param('xPostId');if(!/^\d{1,30}$/.test(xPostId))return c.json({error:'X 帖子 ID 无效'},400);
  return c.json(postFetchStatus(xPostId));
});

app.post('/api/posts/x/:xPostId/resolve',async(c)=>{
  const xPostId=c.req.param('xPostId');if(!/^\d{1,30}$/.test(xPostId))return c.json({error:'X 帖子 ID 无效'},400);
  let iid:number
  try{iid=chooseInstance('fetch_post',c.req.query('collectorInstanceId')??(await c.req.json().catch(()=>null))?.collectorInstanceId)}catch(e){return c.json({error:(e as Error).message},409)}
  const result=requestPostFetch(xPostId,c.req.query('force')==='1',iid,c.req.query('intent')==='repost');return c.json(result,result.status==='queue_full'?429:result.status==='busy'?409:200);
});

// A continuation is a separate action. Reading the status, toggling the
// translation and ordinary /translate requests must never enqueue another part.
function readPostTranslation(id:number) {
  const row=db.prepare(`SELECT x_post_id AS xPostId,post_translation AS postTranslation,body_rich_json AS bodyRichJson,
    CASE WHEN json_valid(feature) THEN json_extract(feature,'$.translationOffset') END AS translationOffset,
    CASE WHEN post_translation IS NOT NULL THEN COALESCE(CASE WHEN json_valid(feature) THEN json_extract(feature,'$.translationTarget') END,'zh') END AS translationTarget,
    translation_status AS status,translation_error AS error,translation_skip_reason AS reason FROM posts WHERE id=?`).get(id);
  if(!row)return null;
  const view=translationView({xPostId:row.xPostId,bodyRichJson:row.bodyRichJson,postTranslation:row.postTranslation,translationOffset:row.translationOffset,translationTarget:row.translationTarget});
  return {xPostId:row.xPostId,status:row.status,error:row.error,reason:row.reason,translationTarget:row.translationTarget,translation:view.postTranslation??row.postTranslation,translationCursor:view.translationCursor};
}

app.get('/api/posts/:id/translation',c=>{
  c.header('Cache-Control','no-store');
  const id=Number(c.req.param('id'));
  if(!Number.isSafeInteger(id)||id<1)return c.json({error:'帖子 ID 无效'},400);
  const item=readPostTranslation(id);
  if(item && !item.translation && (item.status==='queued'||item.status==='translating'))return c.json({xPostId:item.xPostId,status:item.status});
  return item?c.json(item):c.json({error:'帖子不存在'},404);
});

app.post('/api/posts/:id/translate/continue',c=>{
  const id=Number(c.req.param('id'));
  const cursor=c.req.query('cursor');
  if(!Number.isSafeInteger(id)||id<1||!cursor||!/^[a-f0-9]{64}$/.test(cursor))return c.json({error:'续译参数无效'},400);
  const result=immediate(()=>{
    const current=readPostTranslation(id);
    if(!current)return c.json({error:'帖子不存在'},404);
    if(isYouTubePost(current.xPostId))return c.json({error:'YouTube 视频不支持帖子翻译'},400);
    if(current.translationCursor!==cursor || current.translationTarget!==getTranslationLanguage())return c.json(current,409);
    if(current.status==='queued'||current.status==='translating')return c.json(current,202);
    if(!models.status('translation').configured)return c.json({error:'Server 的帖子翻译模型尚未配置'},503);
    const unavailable=postAiWorker.manualError();
    if(unavailable)return c.json({error:unavailable},503);
    const stamp=nowIso();
    db.prepare(`UPDATE posts SET translation_status='queued',translation_error=NULL,translation_requested_at=?,
      translation_run_id=NULL,translation_operation_id=NULL,translation_parent_run_id=NULL,translation_manual=1,updated_at=? WHERE id=?`).run(stamp,stamp,id);
    return c.json({...current,status:'queued',error:null},202);
  });
  if(result.status===202)postAiWorker.wake();
  return result;
});

app.post('/api/posts/:id/translate',(c)=>{
  const id=Number(c.req.param('id'));if(!Number.isInteger(id)||id<1)return c.json({error:'帖子 ID 无效'},400);
  const row=db.prepare('SELECT x_post_id AS key FROM posts WHERE id=?').get(id);
  if(isYouTubePost(row?.key))return c.json({error:'YouTube 视频不支持帖子翻译'},400);
  const retranslate=c.req.query('retranslate')==='1';
  if((retranslate || c.req.query('target')!==undefined) && c.req.query('target')!==getTranslationLanguage())return c.json({error:'翻译语言已改变，请重新确认'},409);
  try{return c.json(requestPostTranslation(id,retranslate));}catch(error){const message=error instanceof Error?error.message:String(error);return c.json({error:message},message==='帖子不存在'?404:400);}
});

app.get('/api/posts/:id/ai-conversation',(c)=>{
  const postId=Number(c.req.param('id'));if(!Number.isInteger(postId)||postId<1)return c.json({error:'帖子 ID 无效'},400);
  if(!db.prepare(`SELECT 1 FROM posts WHERE id=?`).get(postId))return c.json({error:'帖子不存在'},404);
  return c.json(aiConversationForPost(postId));
});

app.post('/api/ai/cancel',async(c)=>{
  let input:Record<string,unknown>;
  try{input=await c.req.json<Record<string,unknown>>();}catch{return c.json({error:'请求无效'},400);}
  const requestId=typeof input.requestId==='string'?input.requestId:'';
  if(!requestId||requestId.length>100)return c.json({error:'AI 请求 ID 无效'},400);
  if(activeAiExplain?.requestId!==requestId)return c.json({cancelled:false});
  const active=activeAiExplain;finishAiTurn(active.assistantMessageId,'interrupted',active.answer,'请求已中断');active.abort.abort();activeAiExplain=null;
  return c.json({cancelled:true});
});

app.post('/api/ai/explain',async(c)=>{
  let input:Record<string,unknown>;
  try{input=await c.req.json<Record<string,unknown>>();}catch{return c.json({error:'请求无效'},400);}
  const postId=Number(input.postId);
  if(!Number.isInteger(postId)||postId<1)return c.json({error:'帖子 ID 无效'},400);
  const llm=models.status('conversation');
  const target=models.target('conversation');
  const modelLabel=llm.model;
  if(!llm.configured)return c.json({error:`${modelLabel} 未连接，请在设置中检查授权`},409);
  if(activeAiExplain)return c.json({error:'AI 解释正在处理另一个请求，请稍后再试'},429);
  const row=db.prepare(`${postSelect} WHERE p.id=?`).get(postId) as Record<string,unknown>|undefined;
  if(!row)return c.json({error:'帖子不存在'},404);
  if(isYouTubePost(row.xPostId))return c.json({error:'YouTube 视频不支持 AI 解释'},400);
  // Freeze capability at turn admission; settings changes affect only later turns.
  const webSearchEnabled=aiConversationSettings().webSearchEnabled;
  const question=normalizeAiPrompt(input.prompt);const turn=beginAiTurn(row,question,target.model);
  let context=turn.context;
  if(webSearchEnabled){
    const body=json<StoredBody>(typeof row.bodyRichJson==='string'?row.bodyRichJson:'{}',{});
    const quote=json<StoredQuotePost|null>(typeof row.quotePostJson==='string'?row.quotePostJson:'null',null);
    const repost=json<StoredQuotePost|null>(typeof row.repostPostJson==='string'?row.repostPostJson:'null',null);
    const savedLinks=[body.links,quote?.links,repost?.links].flatMap(links=>Array.isArray(links)?links.map(link=>typeof link?.url==='string'?link.url:''):[]);
    context=appendAiSearchLinks(context,savedLinks);
  }
  const prompt=buildExplainPrompt(context,question,turn.history,webSearchEnabled,target.provider);
  const requestId=typeof input.requestId==='string'&&input.requestId.length>0&&input.requestId.length<=100?input.requestId:crypto.randomUUID();
  const abort=new AbortController();activeAiExplain={postId,requestId,abort,assistantMessageId:turn.assistantMessageId,answer:''};
  c.header('Cache-Control','no-cache, no-transform');c.header('X-Accel-Buffering','no');
  return streamSSE(c,async(stream)=>{
    stream.onAbort(()=>abort.abort());
    let answer='';let persisted=false;
    try{
      for await(const event of runServerModelExplain({target,prompt,signal:abort.signal,webSearchEnabled,conversation:{userSequence:turn.userSequence,checkpoint:turn.checkpoint,currentPrompt:buildExplainPrompt(context,question,[],webSearchEnabled,target.provider),history:turn.nativeHistory,resumedHistory:turn.resumedHistory}})){
        if(abort.signal.aborted)return;
        if('error' in event){finishAiTurn(turn.assistantMessageId,'failed',answer,event.error);persisted=true;await stream.writeSSE({data:JSON.stringify({error:event.error})});return;}
        if('delta' in event&&event.delta){answer+=event.delta;if(activeAiExplain?.requestId===requestId)activeAiExplain.answer=answer;await stream.writeSSE({data:JSON.stringify({delta:event.delta})});}
        if('done' in event){
          finishAiTurn(turn.assistantMessageId,'completed',answer,null,event.checkpoint,event.citations);
          persisted=true;
          await stream.writeSSE({data:JSON.stringify({done:true,citations:event.citations})});
          return;
        }
      }
    }catch{
      if(!persisted){const interrupted=abort.signal.aborted;finishAiTurn(turn.assistantMessageId,interrupted?'interrupted':'failed',answer,interrupted?'请求已中断':`${modelLabel} 调用失败`);persisted=true;}
      if(!abort.signal.aborted)await stream.writeSSE({data:JSON.stringify({error:`${modelLabel} 调用失败`})});
    }finally{
      if(!persisted)finishAiTurn(turn.assistantMessageId,abort.signal.aborted?'interrupted':'failed',answer,abort.signal.aborted?'请求已中断':`${modelLabel} 未完成回答`);
      if(activeAiExplain?.requestId===requestId)activeAiExplain=null;
      await stream.close();
    }
  });
});

function sourceAvatarId(raw: string): number | null {
  const id = Number(raw);
  return /^[1-9]\d*$/.test(raw) && Number.isSafeInteger(id) ? id : null;
}

app.get('/api/podcast-sources/:id/avatar', async (c) => {
  const id = sourceAvatarId(c.req.param('id'));
  return id === null ? c.notFound() : cachedMedia(platform.forSource('xyz',id)?.avatarSourceUrl(id)??null, c.req.raw, podcastImageUrl);
});

app.get('/api/youtube-sources/:id/avatar', async (c) => {
  const id = sourceAvatarId(c.req.param('id'));
  return id === null ? c.notFound() : cachedMedia(platform.forSource('youtube-api',id)?.avatarSourceUrl(id)??null, c.req.raw, youtubeAvatarImageUrl);
});

app.get('/api/posts/:id/avatar', async (c) => {
  const id=Number(c.req.param('id'));if(!Number.isInteger(id)||id<1)return c.notFound();
  const row=db.prepare(`SELECT x_post_id AS key,author_avatar_url AS url FROM posts WHERE id=?`).get(id) as {key:string;url:string|null}|undefined;
  if (podcastIdFromKey(row?.key)) return cachedMedia(row?.url, c.req.raw, podcastImageUrl);
  return cachedTimelineAvatar(row?.url, c.req.raw, c.req.query('size') === '200');
});

app.get('/api/posts/:id/podcast-image/:index', async (c) => {
  const id=Number(c.req.param('id')), index=Number(c.req.param('index'));
  if(!Number.isSafeInteger(id)||id<1||!Number.isSafeInteger(index)||index<0)return c.notFound();
  const row=db.prepare(`SELECT post.body_rich_json AS body FROM podcast_episodes episode
    JOIN posts post ON post.id=episode.post_id WHERE episode.post_id=?`).get(id);
  const notes=json<{ podcast?:{ notes?:PodcastNote[] } }>(typeof row?.body==='string'?row.body:null,{}).podcast?.notes;
  const image=Array.isArray(notes)?notes.filter(note=>note?.type==='image')[index]:undefined;
  return image?.type==='image'?cachedMedia(image.url,c.req.raw,podcastImageUrl):c.notFound();
});

app.get('/api/posts/:id/media/:index', async (c) => {
  const id=Number(c.req.param('id'));const index=Number(c.req.param('index'));
  if(!Number.isInteger(id)||id<1||!Number.isInteger(index)||index<0||index>7)return c.notFound();
  const row=db.prepare(`SELECT media_json AS mediaJson FROM posts WHERE id=?`).get(id) as {mediaJson:string}|undefined;
  const item=storedMediaItems(row?.mediaJson)[index];
  if(!item)return c.notFound();
  return item.type==='video'?c.notFound():cachedMedia(item.url,c.req.raw);
});

app.get('/api/posts/:id/media/:index/poster', async (c) => {
  const id=Number(c.req.param('id'));const index=Number(c.req.param('index'));
  if(!Number.isInteger(id)||id<1||!Number.isInteger(index)||index<0||index>7)return c.notFound();
  const row=db.prepare(`SELECT media_json AS mediaJson FROM posts WHERE id=?`).get(id) as {mediaJson:string}|undefined;
  const item=storedMediaItems(row?.mediaJson)[index];
  return item?.type==='video'?cachedMedia(item.posterUrl,c.req.raw):c.notFound();
});

app.get('/api/posts/:id/quote/avatar', async (c) => {
  const id=Number(c.req.param('id'));if(!Number.isInteger(id)||id<1)return c.notFound();
  const row=db.prepare(`SELECT quote_post_json AS quotePostJson FROM posts WHERE id=?`).get(id) as {quotePostJson:string|null}|undefined;
  const quote=json<StoredQuotePost|null>(row?.quotePostJson,null);
  return cachedMedia(quote?.authorAvatarUrl,c.req.raw);
});

app.get('/api/posts/:id/quote/media/:index', async (c) => {
  const id=Number(c.req.param('id'));const index=Number(c.req.param('index'));
  if(!Number.isInteger(id)||id<1||!Number.isInteger(index)||index<0||index>7)return c.notFound();
  const row=db.prepare(`SELECT quote_post_json AS quotePostJson FROM posts WHERE id=?`).get(id) as {quotePostJson:string|null}|undefined;
  const quote=json<StoredQuotePost|null>(row?.quotePostJson,null);const item=Array.isArray(quote?.mediaItems)?quote.mediaItems[index]:null;
  if(!item)return c.notFound();
  return cachedMedia(item.type==='video'?item.posterUrl:item.url,c.req.raw);
});

app.get('/api/posts/:id/repost/avatar', async (c) => {
  const id=Number(c.req.param('id'));if(!Number.isInteger(id)||id<1)return c.notFound();
  const row=db.prepare('SELECT repost_post_json AS repostPostJson FROM posts WHERE id=?').get(id) as {repostPostJson:string|null}|undefined;
  const repost=json<StoredQuotePost|null>(row?.repostPostJson,null);
  return cachedMedia(repost?.authorAvatarUrl,c.req.raw);
});

app.get('/api/posts/:id/repost/media/:index', async (c) => {
  const id=Number(c.req.param('id'));const index=Number(c.req.param('index'));
  if(!Number.isInteger(id)||id<1||!Number.isInteger(index)||index<0||index>7)return c.notFound();
  const row=db.prepare('SELECT repost_post_json AS repostPostJson FROM posts WHERE id=?').get(id) as {repostPostJson:string|null}|undefined;
  const repost=json<StoredQuotePost|null>(row?.repostPostJson,null);const item=Array.isArray(repost?.mediaItems)?repost.mediaItems[index]:null;
  return item?cachedMedia(item.type==='video'?item.posterUrl:item.url,c.req.raw):c.notFound();
});

app.get('/api/posts/:id/:kind/links/:index/image', async (c) => {
  const id=Number(c.req.param('id'));const index=Number(c.req.param('index'));const kind=c.req.param('kind');
  if(!Number.isInteger(id)||id<1||!Number.isInteger(index)||index<0||index>=maxLinks||!['quote','repost'].includes(kind))return c.notFound();
  const column=kind==='quote'?'quote_post_json':'repost_post_json';
  const row=db.prepare(`SELECT ${column} AS referenceJson FROM posts WHERE id=?`).get(id) as {referenceJson:string|null}|undefined;
  const reference=json<StoredQuotePost|null>(row?.referenceJson,null);const link=Array.isArray(reference?.links)?reference.links[index]:null;
  return cachedMedia(link?.imageUrl,c.req.raw);
});

app.get('/api/posts/:id/links/:index/image', async (c) => {
  const id=Number(c.req.param('id'));const index=Number(c.req.param('index'));
  if(!Number.isInteger(id)||id<1||!Number.isInteger(index)||index<0||index>=maxLinks)return c.notFound();
  const row=db.prepare(`SELECT body_rich_json AS bodyRichJson FROM posts WHERE id=?`).get(id) as {bodyRichJson:string}|undefined;
  const body=json<StoredBody>(row?.bodyRichJson,{});const link=Array.isArray(body.links)?body.links[index]:null;
  return cachedMedia(link?.imageUrl,c.req.raw);
});

app.get('/api/posts/:id/raw',(c)=>{
  const id=Number(c.req.param('id'));
  if(!Number.isInteger(id)||id<1)return c.json({error:'帖子 ID 无效'},400);
  const row=db.prepare(`SELECT raw_capture_json AS rawCaptureJson,body_rich_json AS bodyRichJson,media_json AS mediaJson,quote_post_json AS quotePostJson,matched_rules_json AS matchedRulesJson,luna_result_json AS lunaResultJson,extractor_version AS extractorVersion,filter_version AS filterVersion,collected_at AS collectedAt FROM posts WHERE id=?`).get(id) as Record<string,unknown>|undefined;
  if(!row)return c.json({error:'帖子不存在'},404);
  const parsed=(value:unknown)=>typeof value==='string'?json(value,value):value;
  return c.json({rawCapture:parsed(row.rawCaptureJson),bodyRich:parsed(row.bodyRichJson),media:parsed(row.mediaJson),quotePost:parsed(row.quotePostJson),matchedRules:parsed(row.matchedRulesJson),lunaResult:parsed(row.lunaResultJson),extractorVersion:row.extractorVersion,filterVersion:row.filterVersion,collectedAt:row.collectedAt});
});

function isFavoriteKind(value:unknown):value is 'regular'|'later' {
  return value==='regular'||value==='later';
}
function writeFavorite(id:number, enabled:boolean, kind:'regular'|'later'|undefined, stamp:string) {
  db.prepare(`UPDATE posts SET is_favorite=$saved,
    favorite_kind=CASE WHEN $saved=0 THEN 'regular' ELSE COALESCE($kind,favorite_kind) END,
    favorited_at=CASE WHEN $saved=0 THEN NULL WHEN is_favorite=0 THEN $stamp ELSE favorited_at END,
    updated_at=$stamp WHERE id=$id AND (is_favorite<>$saved OR ($kind IS NOT NULL AND favorite_kind<>$kind))`)
    .run({id,saved:enabled?1:0,kind:kind??null,stamp});
}
function favoriteState(id:number) {
  return db.prepare('SELECT favorite_kind AS favoriteKind,favorited_at AS favoritedAt FROM posts WHERE id=?').get(id);
}

app.patch('/api/posts/:id/category',async c=>{
  const key=c.req.param('id'),id=Number(key);
  if(!/^[1-9]\d*$/.test(key)||!Number.isSafeInteger(id))return c.json({error:'帖子 ID 无效'},400);
  const input=await c.req.json().catch(()=>null);
  const category=input?.category;
  if(typeof category!=='string'||!configuredPostCategories().includes(category))
    return c.json({error:'请选择设置中已有的分类'},400);
  // An ordinary category write. Future scoring and source updates may replace it.
  const result=db.prepare('UPDATE posts SET category=?,updated_at=? WHERE id=? AND category IS NOT ?')
    .run(category,nowIso(),id,category);
  if(!result.changes&&!db.prepare('SELECT 1 FROM posts WHERE id=?').get(id))
    return c.json({error:'帖子不存在'},404);
  return c.json({id,category});
});

app.patch('/api/posts',async(c)=>{
  const input=await c.req.json<Record<string,unknown>>();
  if('status' in input)return c.json({error:'保留/过滤操作已移除，请使用分数筛选'},400);
  const ids=Array.isArray(input.ids)?[...new Set(input.ids.map((value)=>Number(value)).filter((id)=>Number.isInteger(id)&&id>0))]:Number.isInteger(Number(input.id))?[Number(input.id)]:[];
  if(ids.length===0)return c.json({error:'帖子 ID 无效'},400);
  const kind=input.favoriteKind;
  if(kind!==undefined&&(!isFavoriteKind(kind)||input.isFavorite!==true))return c.json({error:'收藏类型无效'},400);
  if(typeof input.isFavorite==='boolean'&&ids.length===1&&!favoriteState(ids[0]))return c.json({error:'帖子不存在'},404);
  diagnosticCounts({ids:ids.length});
  const stamp=nowIso();
  const update=()=>{
    for(const id of ids){
      if(typeof input.isRead==='boolean')db.prepare(`UPDATE posts SET is_read=?,read_at=?,updated_at=? WHERE id=? AND is_read<>?`).run(input.isRead?1:0,input.isRead?stamp:null,stamp,id,input.isRead?1:0);
      if(typeof input.isFavorite==='boolean')writeFavorite(id,input.isFavorite,kind,stamp);
    }
  };
  diagnosticPhase('posts.patch.update',()=>{
    if(typeof input.isFavorite==='boolean'&&(ids.length>1||typeof input.isRead==='boolean'))immediate(update);
    else update();
  },{ids:ids.length});
  const state=ids.length===1&&typeof input.isFavorite==='boolean'?favoriteState(ids[0]):undefined;
  return c.json({id:ids[0],ids,isRead:input.isRead,isFavorite:input.isFavorite,...state});
});

app.get('/api/sources',(c)=>{
  const kinds = `s.kind<>'context'`;
  const rows=db.prepare(`SELECT s.id,s.name,s.kind,s.source_url AS sourceUrl,s.enabled,s.priority,s.category,0 AS isSystem,s.created_at AS createdAt,s.updated_at AS updatedAt,
    rs.status AS lastRunStatus,rs.finished_at AS lastRunAt
    FROM crawl_sources s LEFT JOIN crawl_run_sources rs ON rs.id=(
      SELECT id FROM crawl_run_sources WHERE source_id=s.id ORDER BY id DESC LIMIT 1
    )
    WHERE s.deleted_at IS NULL AND ${kinds} ORDER BY s.priority,s.id`).all() as Array<Record<string,unknown>>;
  const sources=rows.map((source)=>({...source,enabled:source.enabled===1,isSystem:source.isSystem===1}));
  return c.json({sources});
});

// Only the settings screen needs paused subscriptions. X collector snapshots stay X-only.
app.get('/api/blocked-authors', (c) => {
  const all = c.req.query('scope') === 'all';
  const authors = blockedAuthors(all && c.req.query('avatars') !== '0');
  if (!all) return c.json({ authors });
  return c.json({ authors, subscriptions: platform.paused() });
});
app.post('/api/blocked-authors',async(c)=>{
  const input=await c.req.json<Record<string,unknown>>().catch(()=>({} as Record<string,unknown>));
  const authorHandle=typeof input.authorHandle==='string'?input.authorHandle:typeof input.handle==='string'?input.handle:'';
  const authorName=typeof input.authorName==='string'?input.authorName:null;
  try{
    const result=immediate(()=>{const blocked=blockAuthor(authorHandle,authorName,input.userId);bumpSettingsRevision();return blocked;});
    broadcastSettings();
    return c.json(result,201);
  }catch(error){return c.json({error:error instanceof Error?error.message:'屏蔽作者失败'},400);}
});
app.delete('/api/blocked-authors',(c)=>{
  const handle=c.req.query('handle')||c.req.query('authorHandle')||'';
  try{
    const result=immediate(()=>{const unblocked=unblockAuthor(handle,c.req.query('userId'));if(unblocked.deleted)bumpSettingsRevision();return unblocked;});
    if(result.deleted)broadcastSettings();
    return c.json(result);
  }catch(error){return c.json({error:error instanceof Error?error.message:'取消屏蔽失败'},400);}
});

app.get('/api/settings',async(c)=>{await loadHistoryCache();const row=db.prepare(`SELECT updated_at FROM app_settings WHERE key='collector_policy'`).get() as {updated_at:string}|undefined;const client=clients.get(1);return c.json({collector:collectorPolicy(),reader:readerPreferences(),llm:models.status('conversation'),articleTranslation:articleTranslationSettings(),aiConversation:aiConversationSettings(),mediaCache:{...mediaCachePolicy(),...mediaCacheStats()},blockedAuthors:blockedAuthors(),settingsRevision:settingsRevision(),collectorAckedRevision:client?.ackedRevision??null,collectorConnected:Boolean(client),collectorArticleRefreshSupported:client?.articleRefreshV1===true,collectorInstance:client?.instance??null,postAi:postAiModel.status(),categories:configuredPostCategories(),updatedAt:row?.updated_at??null});});
app.put('/api/categories',async(c)=>{
  const input=await c.req.json<Record<string,unknown>>().catch(()=>null);
  if(!input||typeof input!=='object'||Array.isArray(input))return c.json({error:'分类列表无效'},400);
  const result=immediate(()=>{
    const saved=savePostCategories(input);
    return saved.status===200?{...saved,settingsRevision:bumpSettingsRevision()}:saved;
  });
  if(result.status!==200)return c.json({error:result.error},result.status);
  broadcastSettings();
  postAiWorker.wake();
  return c.json({categories:result.categories,settingsRevision:result.settingsRevision});
});

app.patch('/api/settings',async(c)=>{
  const input=await c.req.json<Record<string,unknown>>();const policy=collectorPolicy();const cachePolicy=mediaCachePolicy();const reader=readerPreferences();
  const interval = input.intervalMinutes === undefined ? policy.intervalMinutes : collectionInterval(input.intervalMinutes);
  if (interval === undefined) return c.json({error:'采集频率只支持 15、30 或 60 分钟'},400);
  if(input.aiWebSearchEnabled!==undefined&&typeof input.aiWebSearchEnabled!=='boolean')return c.json({error:'AI 网页搜索开关状态无效'},400);
  if(input.aiWebSearchEnabled===true&&!aiConversationSettings().webSearchEnabled&&input.aiWebSearchConfirmed!==true)return c.json({error:'开启 AI 网页搜索前须确认隐私与提示注入风险'},400);
  if(input.translationEnabled!==undefined&&typeof input.translationEnabled!=='boolean')return c.json({error:'翻译开关状态无效'},400);
  if(input.scoringMode!==undefined)return c.json({error:'请在 AI 模型中配置帖子评分'},400);
  if(input.topicCompactionProvider!==undefined||input.topicCompactionOfferThreshold!==undefined||input.categoryFilterSide!==undefined)
    return c.json({error:'主题合并已关闭',code:'TOPICS_DISABLED'},400);
  if(input.articleTranslationModel!==undefined)return c.json({error:'请在 AI 模型中选择网页翻译模型'},400);
  if(input.translationModel!==undefined||input.aiModel!==undefined)return c.json({error:'翻译和 AI 按钮模型暂不可切换'},400);
  const maxMb=input.mediaCacheMaxMb===undefined?cachePolicy.maxMb:Number(input.mediaCacheMaxMb);if(!allowedMediaCacheLimitsMb.has(maxMb))return c.json({error:'图片缓存上限不受支持'},400);
  if(input.postDensity!==undefined&&(typeof input.postDensity!=='string'||!allowedPostDensities.has(input.postDensity)))return c.json({error:'字体大小档位无效'},400);
  if(input.autoReadEnabled!==undefined&&typeof input.autoReadEnabled!=='boolean')return c.json({error:'自动已读开关状态无效'},400);
  if (input.xVideoQuality !== undefined && !isXVideoQuality(input.xVideoQuality)) return c.json({error:'X 视频清晰度无效'},400);
  if (input.timelineVideoAutoplayEnabled !== undefined && typeof input.timelineVideoAutoplayEnabled !== 'boolean') return c.json({error:'列表视频自动播放开关状态无效'},400);
  if(input.translationReplacesOriginal!==undefined&&typeof input.translationReplacesOriginal!=='boolean')return c.json({error:'译文替换原文开关状态无效'},400);
  if(input.fixedToolbar!==undefined&&typeof input.fixedToolbar!=='boolean')return c.json({error:'固定顶栏开关状态无效'},400);
  if(input.miniPlayerSide!==undefined&&(typeof input.miniPlayerSide!=='string'||!allowedReaderSides.has(input.miniPlayerSide)))return c.json({error:'迷你播放器位置无效'},400);
  if(input.mobileCategoryFilterSide!==undefined&&(typeof input.mobileCategoryFilterSide!=='string'||!allowedReaderSides.has(input.mobileCategoryFilterSide)))return c.json({error:'手机分类筛选区位置无效'},400);
  if(input.actionRetryCount!==undefined&&(!Number.isInteger(input.actionRetryCount)||Number(input.actionRetryCount)<0||Number(input.actionRetryCount)>10))return c.json({error:'操作重试次数须为 0–10 次'},400);
  const collectorChanged=input.intervalMinutes!==undefined||input.translationEnabled!==undefined;const cacheChanged=input.mediaCacheMaxMb!==undefined;const readerChanged=input.translationReplacesOriginal!==undefined||input.postDensity!==undefined||input.autoReadEnabled!==undefined||input.xVideoQuality!==undefined||input.timelineVideoAutoplayEnabled!==undefined||input.mobileCategoryFilterSide!==undefined||input.miniPlayerSide!==undefined||input.fixedToolbar!==undefined||input.actionRetryCount!==undefined;const translationEnabled=typeof input.translationEnabled==='boolean'?input.translationEnabled:policy.translationEnabled;
  const translationReplacesOriginal=typeof input.translationReplacesOriginal==='boolean'?input.translationReplacesOriginal:reader.translationReplacesOriginal;const postDensity=typeof input.postDensity==='string'?input.postDensity:reader.postDensity;const autoReadEnabled=typeof input.autoReadEnabled==='boolean'?input.autoReadEnabled:reader.autoReadEnabled;const fixedToolbar=typeof input.fixedToolbar==='boolean'?input.fixedToolbar:reader.fixedToolbar;const actionRetryCount=typeof input.actionRetryCount==='number'?input.actionRetryCount:reader.actionRetryCount;
  const miniPlayerSide = input.miniPlayerSide ?? reader.miniPlayerSide;
  const mobileCategoryFilterSide = input.mobileCategoryFilterSide ?? reader.mobileCategoryFilterSide;
  const xVideoQuality = input.xVideoQuality ?? reader.xVideoQuality;
  const timelineVideoAutoplayEnabled = input.timelineVideoAutoplayEnabled ?? reader.timelineVideoAutoplayEnabled;
  const result=immediate(()=>{
    const stamp = nowIso();
    const collector = {...policy, intervalMinutes: interval, translationEnabled};
    let revision = settingsRevision();
    if (collectorChanged) {
      db.prepare(`INSERT INTO app_settings(key,value_json,updated_at) VALUES('collector_policy',?,?)
        ON CONFLICT(key) DO UPDATE SET value_json=excluded.value_json,updated_at=excluded.updated_at`)
        .run(JSON.stringify({interval_minutes:interval,enabled:policy.enabled,translation_enabled:translationEnabled}),stamp);
      if (input.intervalMinutes !== undefined)
        db.prepare('UPDATE collector_instances SET interval_minutes=? WHERE id=1 AND registered=1 AND deleted_at IS NULL').run(interval);
      revision = bumpSettingsRevision();
    }
    if(cacheChanged)db.prepare(`INSERT INTO app_settings(key,value_json,updated_at) VALUES('media_cache_policy',?,?) ON CONFLICT(key) DO UPDATE SET value_json=excluded.value_json,updated_at=excluded.updated_at`).run(JSON.stringify({max_mb:maxMb}),stamp);if(readerChanged)db.prepare(`INSERT INTO app_settings(key,value_json,updated_at) VALUES('reader_preferences',?,?) ON CONFLICT(key) DO UPDATE SET value_json=excluded.value_json,updated_at=excluded.updated_at`).run(JSON.stringify({post_density:postDensity,translation_replaces_original:translationReplacesOriginal,auto_read_enabled:autoReadEnabled,timeline_video_autoplay_enabled:timelineVideoAutoplayEnabled,x_video_quality:xVideoQuality,mobile_category_filter_side:mobileCategoryFilterSide,mini_player_side:miniPlayerSide,fixed_toolbar:fixedToolbar,action_retry_count:actionRetryCount}),stamp);if(input.aiWebSearchEnabled!==undefined)db.prepare(`INSERT INTO app_settings(key,value_json,updated_at) VALUES('ai_conversation_settings',?,?) ON CONFLICT(key) DO UPDATE SET value_json=excluded.value_json,updated_at=excluded.updated_at`).run(JSON.stringify({web_search_enabled:input.aiWebSearchEnabled}),stamp);return{collector,settingsRevision:revision};});
  if(cacheChanged)await pruneMediaCache(maxMb);await loadHistoryCache();const cacheStats=mediaCacheStats();if(collectorChanged){
    if(input.translationEnabled!==undefined)immediate(refreshActivePostAiRuns);
    broadcastSettings();postAiWorker.wake(input.translationEnabled===true);
  }return c.json({...result,reader:{postDensity,translationReplacesOriginal,autoReadEnabled,timelineVideoAutoplayEnabled,xVideoQuality,fixedToolbar,autoReadThresholdPercent:70,mobileCategoryFilterSide,miniPlayerSide,actionRetryCount},llm:models.status('conversation'),articleTranslation:articleTranslationSettings(),aiConversation:aiConversationSettings(),mediaCache:{maxMb,...cacheStats}});
});

// X search history is independent of the currently loaded run list.
app.get('/api/runs/search-history',c=>{
  const q=(c.req.query('q')??'').trim().slice(0,100),before=Number(c.req.query('before')??Number.MAX_SAFE_INTEGER);
  if(!Number.isSafeInteger(before)||before<=0)return c.json({error:'分页位置无效'},400);
  const rows=db.prepare(`SELECT x.run_id AS runId,x.query,r.started_at AS startedAt,r.status FROM x_search_runs x JOIN crawl_runs r ON r.id=x.run_id
    WHERE x.run_id<? AND instr(lower(x.query),lower(?))>0 ORDER BY x.run_id DESC LIMIT 21`).all(before,q);
  return c.json({rows:rows.slice(0,20),next:rows.length>20?rows[19].runId:null});
});

app.get('/api/runs/latest',(c)=>{const summary=db.prepare(`SELECT s.* FROM crawl_run_summary s WHERE s.run_id=(SELECT id FROM crawl_runs WHERE trigger_type='scheduled' ORDER BY id DESC LIMIT 1)`).get();if(!summary)return c.json({summary:null,sources:[],events:[],calls:[]});const runId=(summary as {run_id:number}).run_id;const sources=db.prepare(`SELECT s.name,rs.status,rs.screens_processed AS screensProcessed,rs.screen_limit AS screenLimit,rs.observed_count AS observedCount,rs.unique_new_count AS uniqueNewCount,rs.duplicate_count AS duplicateCount,rs.visible_count AS visibleCount,rs.review_count AS reviewCount,rs.reached_committed_watermark AS reachedWatermark FROM crawl_run_sources rs JOIN crawl_sources s ON s.id=rs.source_id WHERE rs.run_id=? ORDER BY s.priority,s.id`).all(runId);const events=db.prepare(`SELECT occurred_at AS occurredAt,severity,stage,error_code AS errorCode,message FROM crawl_events WHERE run_id=? ORDER BY id`).all(runId);const calls=db.prepare(`SELECT model,attempt_number AS attemptNumber,post_count AS postCount,duration_ms AS durationMs,status,error_message AS errorMessage FROM codex_cli_calls WHERE run_id=? ORDER BY id`).all(runId);return c.json({summary,sources,events,calls});});

app.get('/api/runs',(c)=>{
  const before = Number(c.req.query('before') ?? Number.MAX_SAFE_INTEGER);
  if (!Number.isSafeInteger(before) || before < 1) return c.json({error:'抓取记录位置无效'},400);
  const requested = Number(c.req.query('limit') ?? 30);
  const limit = Number.isInteger(requested) ? Math.min(Math.max(requested,1),100) : 30;
  // Seek by run ID so new arrivals cannot displace the next batch of older runs.
  const runs = db.prepare(`
    SELECT s.*,t.retry_at AS retry_at,t.reason AS page_error,r.trigger_type,r.collector_instance_id,(SELECT kind FROM collector_instances WHERE id=r.collector_instance_id) AS collector_kind,x.query AS search_query,CASE WHEN x.run_id IS NOT NULL THEN r.run_key END AS search_job_id,
      COALESCE(xs.unique_new_count,s.unique_new_count) AS unique_new_count,xs.duplicate_count,
      COALESCE(xs.visible_count,s.visible_count) AS visible_count,COALESCE(xs.luna_filtered_count,s.filtered_count) AS filtered_count
    FROM crawl_run_summary s JOIN crawl_runs r ON r.id=s.run_id
    LEFT JOIN x_api_run_state t ON t.run_id=r.id
    LEFT JOIN x_search_runs x ON x.run_id=r.id LEFT JOIN crawl_run_sources xs ON xs.run_id=x.run_id
    WHERE s.run_id IN (
      SELECT id FROM crawl_runs WHERE id < ? AND run_key IS NOT 'system-context-posts'
        AND trigger_type IN (
          'scheduled','on_demand_context','on_demand_author','on_demand_article','on_demand_search',
          'scheduled_youtube','on_demand_youtube_channel','scheduled_podcast','on_demand_podcast'
        )
      ORDER BY id DESC LIMIT ?
    )
    ORDER BY s.run_id DESC
  `).all(before,limit+1);
  c.header('Cache-Control','no-store');
  return c.json({runs:runs.slice(0,limit),next:runs.length>limit ? runs[limit-1].run_id : null});
});

app.get('/api/runs/metrics',async(c)=>{
  c.header('Cache-Control','no-store');
  try{return c.json(await runMetrics.get());}
  catch{return c.json({error:'暂时无法读取核心数字，请稍后重试。'},503);}
});

app.get('/api/runs/:id',(c)=>{
  const runId=Number(c.req.param('id'));
  if(!Number.isInteger(runId)||runId<1)return c.json({error:'运行 ID 无效'},400);
  // Historical runs keep their original instance ID even after deletion or replacement.
  const summary=db.prepare(`
    SELECT s.*,t.retry_at AS retry_at,t.reason AS page_error,r.trigger_type,r.collector_instance_id,i.kind AS collector_kind,
      i.name AS instance_name,i.deleted_at AS instance_deleted_at,
      x.query AS search_query,CASE WHEN x.run_id IS NOT NULL THEN r.run_key END AS search_job_id,
      COALESCE(xs.unique_new_count,s.unique_new_count) AS unique_new_count,xs.duplicate_count,
      COALESCE(xs.visible_count,s.visible_count) AS visible_count,COALESCE(xs.luna_filtered_count,s.filtered_count) AS filtered_count
    FROM crawl_run_summary s JOIN crawl_runs r ON r.id=s.run_id
    LEFT JOIN x_api_run_state t ON t.run_id=r.id
    LEFT JOIN collector_instances i ON i.id=r.collector_instance_id
    LEFT JOIN x_search_runs x ON x.run_id=r.id LEFT JOIN crawl_run_sources xs ON xs.run_id=x.run_id
    WHERE s.run_id=?
  `).get(runId);
  c.header('Cache-Control','no-store');
  if(!summary)return c.json({error:'运行记录不存在'},404);
  const sources=db.prepare(`SELECT s.name,rs.status,rs.started_at AS startedAt,rs.finished_at AS finishedAt,rs.screens_processed AS screensProcessed,rs.screen_limit AS screenLimit,rs.observed_count AS observedCount,rs.unique_new_count AS uniqueNewCount,rs.duplicate_count AS duplicateCount,rs.visible_count AS visibleCount,rs.rule_filtered_count+rs.luna_filtered_count AS filteredCount,rs.review_count AS reviewCount,rs.ai_pending_count AS aiPendingCount,rs.reached_committed_watermark AS reachedWatermark FROM crawl_run_sources rs JOIN crawl_sources s ON s.id=rs.source_id WHERE rs.run_id=? ORDER BY s.priority,s.id`).all(runId);
  const events=db.prepare(`SELECT occurred_at AS occurredAt,severity,stage,error_code AS errorCode,message,retryable,retry_attempt AS retryAttempt FROM crawl_events WHERE run_id=? ORDER BY id`).all(runId);
  const calls=db.prepare(`SELECT model,batch_number AS batchNumber,attempt_number AS attemptNumber,post_count AS postCount,input_character_count AS inputCharacterCount,started_at AS startedAt,finished_at AS finishedAt,duration_ms AS durationMs,status,error_message AS errorMessage FROM codex_cli_calls WHERE run_id=? ORDER BY id`).all(runId);
  return c.json({summary,sources,events,calls});
});

function resumeJobs(client:SocketClient){
  waitingForApi.delete(client)
  queueMissingTimelineRoots();pushPendingPostFetches(client);pushPendingAuthorFetches(client)
}
function ownsTask(m:Machine,type:'post'|'author',target:unknown,runId:unknown){
  if(typeof target!=='string')return false
  const row=type==='post'?db.prepare('SELECT collector_instance_id AS iid,run_id AS run,status FROM post_fetch_jobs WHERE x_post_id=?').get(target):
    db.prepare('SELECT collector_instance_id AS iid,run_id AS run,status,before_id FROM author_fetch_jobs WHERE author_handle=? COLLATE NOCASE AND status IN (\'queued\',\'fetching\')').get(normalizeAuthorHandle(target)||'')
  return !!row&&Number(row.iid??1)===m.instanceId&&Number(runId)===row.run&&['queued','fetching'].includes(String(row.status))
}
const apiSchedule=createApiSchedule({
  ingest:(input,client,recovered)=>ingestSource(input,client,op=>op(),recovered as Observation[]) as {threadFetchPostIds?:string[];originalFetchPostIds?:string[]},
  commit:commitCapturedRun,
  enqueue(run,iid,thread,original){
    queueScheduledThreadFetches(run,thread,iid)
    queueAutomaticOriginalFetches(original,20,iid)
  }
})
app.route('/api/collector-instances',instanceRoutes(()=>{platform.prune();bumpSettingsRevision();broadcastSettings()},stopApiSource))
app.route('/api/x-authors',authorDirectory())
app.route('/api/collector-instances',bindingRoutes(port,resumeJobs))
app.get('/oauth/x/callback',c=>{c.header('Cache-Control','no-store');return c.html(callbackPage)})
app.get('/api/v1/collector/control',async(c)=>{
  const identity=socketIdentity(c.req.header('authorization'));const ownerId=c.req.header('x-collector-owner')||'';if(!identity||!ownerId||ownerId.length>150)return c.json({error:'unauthorized'},401);
  const instanceId=identity.id,kind=identity.kind as SocketClient['kind'];const instance=identity.name;
  const ip=(c.env as any)?.incoming?.socket?.remoteAddress||'unknown';const leaseToken=acquireLease(instanceId,ownerId,ip);if(!leaseToken){c.header('Retry-After','30');return c.json({error:'collector already connected'},409);}
  const handler=upgradeWebSocket(()=>({
    onOpen(_event,ws){
      const client:SocketClient={ownerId,instanceId,kind,leaseToken,ip,instance,ws};
      clients.set(instanceId,client)
      ws.send(JSON.stringify({type:'lease.granted',leaseToken,serverInstanceId,collectorInstanceId:instanceId,heartbeatSeconds:10}))
    },
    onMessage(event,ws){
      const message=json<Record<string,unknown>>(String(event.data),{}),current=clients.get(instanceId)
      if(!current||current.leaseToken!==leaseToken||!ownsLease(current)){ws.close(4001,'lease expired');return}
      if(kind==='x-api'&&message.type==='api.limit'){
        applyGate(instanceId,Number(message.status),message.retryAt,Date.now())
        return
      }
      if(kind==='x-api'&&String(message.type).startsWith('api.')){
        if(onApiMessage(current,message))resumeJobs(current)
        return
      }
      if(message.type==='heartbeat'){if(!heartbeat(instanceId,ownerId,leaseToken))ws.close(4001,'lease expired');else ws.send(JSON.stringify({type:'heartbeat.ack',at:Date.now()}));}else if(message.type==='article.fetch.ack'){try{if(clients.get(instanceId)?.leaseToken===leaseToken&&db.prepare('SELECT 1 FROM crawl_runs WHERE run_key=? AND collector_instance_id=?').get(String(message.taskId),instanceId))articleRefreshJobs.ack({...message,ownerId});}catch{/* Stale article acknowledgements never mutate post jobs. */}}else if(message.type==='post.fetch.ack'&&typeof message.xPostId==='string'&&/^\d{1,30}$/.test(message.xPostId)){if(!ownsTask(current,'post',message.xPostId,message.runId))return;const state=message.state==='queued'?'queued':'fetching';const stamp=nowIso();const job=db.prepare(`SELECT j.run_id AS runId,r.trigger_type AS triggerType FROM post_fetch_jobs j LEFT JOIN crawl_runs r ON r.id=j.run_id WHERE j.x_post_id=?`).get(message.xPostId) as {runId:number|null;triggerType:string|null}|undefined;if(job?.triggerType==='on_demand_article')return;db.prepare(`UPDATE post_fetch_jobs SET status=?,updated_at=?,last_error=NULL WHERE x_post_id=? AND status IN ('queued','fetching')`).run(state,stamp,message.xPostId);if(job?.runId&&job.triggerType==='on_demand_context')db.prepare(`UPDATE crawl_run_sources SET status=?,started_at=CASE WHEN ?='running' THEN COALESCE(started_at,?) ELSE started_at END WHERE run_id=? AND status IN ('queued','running')`).run(state==='fetching'?'running':'queued',state==='fetching'?'running':'queued',stamp,job.runId);}else if(message.type==='author.fetch.ack'&&typeof message.authorHandle==='string'){const authorHandle=normalizeAuthorHandle(message.authorHandle);if(authorHandle){if(!ownsTask(current,'author',authorHandle,message.runId))return;const state=message.state==='queued'?'queued':'fetching';const stamp=nowIso();const job=db.prepare(`SELECT run_id AS runId FROM author_fetch_jobs WHERE author_handle=? COLLATE NOCASE AND status IN ('queued','fetching')`).get(authorHandle) as {runId:number|null}|undefined;const changed=db.prepare(`UPDATE author_fetch_jobs SET status=?,updated_at=?,last_error=NULL WHERE author_handle=? COLLATE NOCASE AND status IN ('queued','fetching')`).run(state,stamp,authorHandle);if(changed.changes&&job?.runId)db.prepare(`UPDATE crawl_run_sources SET status=?,started_at=CASE WHEN ?='running' THEN COALESCE(started_at,?) ELSE started_at END WHERE run_id=? AND status IN ('queued','running')`).run(state==='fetching'?'running':'queued',state==='fetching'?'running':'queued',stamp,job.runId);}}else if(message.type==='lease.release'){releaseLease(ownerId,leaseToken);ws.close(1000,'released');}},
    onClose(){const client=clients.get(instanceId);if(client?.leaseToken===leaseToken)clients.delete(instanceId);},
    onError(){const client=clients.get(instanceId);if(client?.leaseToken===leaseToken)clients.delete(instanceId);},
  }));
  return handler(c,async()=>{});
});

app.post('/api/v1/collector',async(c,next)=>{
  if(!['youtube','xiaoyuzhou'].includes(c.req.header('x-silk-collector-kind')||''))return next()
  if(!platform.identity(c))return c.json({error:'unauthorized'},401)
  return youtubeBodyLimit(c,next)
},async(c)=>{
  if(['youtube','xiaoyuzhou'].includes(c.req.header('x-silk-collector-kind')||'')){
    try{
      const result=platform.machine(c,await c.req.json().catch(()=>null))
      if(result instanceof Response)return result
      if(!result)return c.json({error:'采集请求无效'},400)
      if('inserted' in result && Number(result.inserted)>0)postAiWorker.wake(true)
      return c.json(result)
    }catch{return c.json({error:'写入采集数据失败'},500)}
  }
  const auth=collectorAuth(c.req.raw.headers);if(!auth)return c.json({error:'collector lease invalid'},401);
  try{const input=await c.req.json<Record<string,unknown>>();diagnosticAction(input.action,{results:Array.isArray(input.results)?input.results.length:0});let result:unknown;
    const act=String(input.action)
    if(!ownsLease(auth))return c.json({error:'collector lease invalid'},401)
    // A continuation or supplement may lose authorization after the primary read.
    // Only finish requests already dispatched on this lease, never start new work.
    const finishingPost=auth.kind==='x-api' && !auth.ready && act==='ingestContextPost' && typeof input.requestedAt==='string' &&
      db.prepare("SELECT 1 FROM post_fetch_jobs WHERE x_post_id=? AND requested_at=? AND status='fetching' AND collector_instance_id=?")
        .get(String(input.xPostId),input.requestedAt,auth.instanceId)
    if(auth.kind==='x-api'&&!auth.ready&&!finishingPost&&act!=='failContextPost'&&act!=='failAuthorFetch'&&act!=='article.fail'&&act!=='apiFailure'&&!(act==='apiPage'&&input.recoveryStatus===401))return c.json({error:'X 账号未授权'},409)
    if(['apiPlan','apiCheck','apiPage','apiFailure'].includes(act)){
      if(auth.kind!=='x-api')return c.json({error:'采集器类型无效'},403)
      if(act==='apiPlan'&&!mayCollect(auth.instanceId))return c.json({sources:[]})
      return c.json(apiSchedule(auth,input))
    }
    if(['ingestAuthorPosts','failAuthorFetch'].includes(act)&&!ownsTask(auth,'author',input.authorHandle,input.runId))return c.json({error:'作者任务已失效'},409)
    if(['ingestContextPost','failContextPost'].includes(act)&&!ownsTask(auth,'post',input.xPostId,input.runId)&&
       !(auth.instanceId===1&&act==='ingestContextPost'&&input.runId==null&&!db.prepare('SELECT 1 FROM post_fetch_jobs WHERE x_post_id=?').get(String(input.xPostId))))return c.json({error:'帖子任务已失效'},409)
    if(auth.kind==='x-api'&&['ingestContextPost','failContextPost'].includes(act)&&input.requestedAt!=null&&
       input.requestedAt!==db.prepare('SELECT requested_at FROM post_fetch_jobs WHERE x_post_id=?').get(String(input.xPostId))?.requested_at)
       return c.json({error:'帖子任务已失效'},409)
    if(['article.capture','article.fail'].includes(act)&&!db.prepare("SELECT 1 FROM crawl_runs WHERE run_key=? AND collector_instance_id=? AND trigger_type='on_demand_article'").get(String(input.taskId),auth.instanceId))return c.json({error:'文章任务已失效'},409)
    switch(input.action){
    case'article.capture':result=articleRefreshJobs.capture({...input,ownerId:auth.ownerId});break;
    case'article.fail':result=articleRefreshJobs.fail({...input,ownerId:auth.ownerId},auth.kind==='x-api');break;
    case'ingestContextPost':if(db.prepare("SELECT 1 FROM post_fetch_jobs j JOIN crawl_runs r ON r.id=j.run_id WHERE j.x_post_id=? AND r.trigger_type='on_demand_article'").get(String(input.xPostId)))throw new Error('文章任务不能写入帖子');result=diagnosticPhase('collector.context.transaction',()=>ingestContextPost(input,auth.instanceId));break;
    case'finishKeywordSearch':{
      try{searchFor(auth.instanceId).finish(input.jobId,auth.leaseToken,input);
      if(input.partial===true)db.prepare('UPDATE x_search_runs SET partial=1 WHERE run_id IN (SELECT id FROM crawl_runs WHERE run_key=? AND collector_instance_id=?)').run(String(input.jobId),auth.instanceId);}catch(error){if(error instanceof SearchError)return c.json({error:error.message},error.status);throw error;}
      result={accepted:true};break;
    }
    case'ingestAuthorPosts':result=diagnosticPhase('collector.author.transaction',()=>ingestAuthorPosts({...input,apiEmpty:auth.kind==='x-api'&&Array.isArray(input.observations)&&!input.observations.length},auth.instanceId));break;
    case'failAuthorFetch':{const authorHandle=typeof input.authorHandle==='string'?normalizeAuthorHandle(input.authorHandle):null;if(!authorHandle)throw new Error('作者标识无效');const error=typeof input.error==='string'?truncateUnicode(input.error,1000).value:'作者时间线抓取失败';result=failAuthorFetch(authorHandle,error,asInt(input.runId));break;}
    case'failContextPost':{
      const xPostId=typeof input.xPostId==='string'&&/^\d{1,30}$/.test(input.xPostId)?input.xPostId:null;if(!xPostId)throw new Error('X 帖子 ID 无效');
      immediate(()=>{
        const job=db.prepare(`SELECT j.run_id AS runId,r.trigger_type AS triggerType,p.id AS postId,
            j.manual_requested_at AS manual
          FROM post_fetch_jobs j LEFT JOIN crawl_runs r ON r.id=j.run_id LEFT JOIN posts p ON p.x_post_id=j.x_post_id
          WHERE j.x_post_id=? AND j.status IN ('queued','fetching') AND COALESCE(j.collector_instance_id,1)=?`).get(xPostId,auth.instanceId) as
          {runId:number|null;triggerType:string|null;postId:number|null;failures:number;unavailable:number;retryAt:string|null;status:string|null;manual:string|null}|undefined;
        if(!job)throw new Error('帖子任务已失效');
        if(job.triggerType==='on_demand_article')throw new Error('文章任务必须使用独立回调');
        const stamp=nowIso();
        if(auth.kind==='x-api'){
          const result=recordApiPostFailure(db,auth.instanceId,xPostId,input.diagnostic,stamp,job.manual!=null)
          const status=result.status
          const retryable=+(status==='failed')
          db.prepare(`UPDATE post_fetch_jobs SET status=?,updated_at=?,last_error=?,manual_requested_at=NULL
            WHERE x_post_id=?`).run(status,stamp,result.message,xPostId)
          // The shared background run is hidden from history. Surface a warning on
          // the originating run without changing that run's success or watermark.
          const origin=job.manual==null && job.triggerType!=='scheduled' ? db.prepare(`
            SELECT b.run_id FROM x_instance_backfill b JOIN crawl_runs r ON r.id=b.run_id
            WHERE b.collector_instance_id=? AND b.x_post_id=? AND r.collector_instance_id=b.collector_instance_id
              AND r.run_key<>'system-context-posts' ORDER BY b.run_id DESC LIMIT 1`).get(auth.instanceId,xPostId) : null
          if(!retryable)db.prepare('DELETE FROM x_instance_backfill WHERE x_post_id=? AND collector_instance_id=?').run(xPostId,auth.instanceId)
          const visibleRun=job.triggerType==='scheduled'?job.runId:origin?.run_id
          if(visibleRun){
            db.prepare(`INSERT INTO crawl_events(run_id,post_id,occurred_at,severity,stage,error_code,message,technical_detail,retryable,retry_attempt)
              VALUES(?,?,?,'warning','collector',?,?,?,?,?)`)
              .run(visibleRun,job.postId??null,stamp,origin?'CONTEXT_FETCH_FAILED':'SCHEDULED_THREAD_FETCH_FAILED',
                result.message,result.detail,retryable,result.failures)
          }else failContextRun(job.runId??undefined,result.message,undefined,result.detail,retryable,'collector',result.failures)
          return
        }
        throw new Error('采集器类型无效');
      });
      result={failed:true};break;
    }
    default:return c.json({error:'未知 action'},400);
  }return c.json(result);}catch(error){return c.json({error:error instanceof Error?error.message:String(error)},400);}
});

if(!maintenanceMode)retireTopicCompactions(db);
// Already-open readers can finish their activity check without blocking
// the ordinary timeline. No job, result, or topic read action is available.
app.get('/api/topic-compactions/context',c=>c.json({
  activeJob:null,unacknowledgedFailure:null,result:null,unreadCount:0,requestedJob:null,
}));
app.all('/api/topic-compactions',c=>c.json({error:'主题合并已关闭',code:'TOPICS_DISABLED'},410));
app.all('/api/topic-compactions/*',c=>c.json({error:'主题合并已关闭',code:'TOPICS_DISABLED'},410));

// Retired private pages must not fall through to the SPA or an old static build.
for (const route of [
  '/api/experiments/recommendations', '/experiment/recommendations', '/topic-preview/*',
  '/demo/voice/*', '/demo/web-translation/*', '/api/demo/article/*',
  '/gemini-live-capture.js', '/progress-preview.html',
]) {
  app.all(route, c => c.notFound());
}

app.use('/*',serveStatic({root:path.resolve(import.meta.dirname,'../dist/web')}));
app.get('*',(c)=>c.html(readFileSync(path.resolve(import.meta.dirname,'../dist/web/index.html'),'utf8')));

if(!maintenanceMode){postAiWorker.start();}

const wss=new WebSocketServer({noServer:true});
const stopPerfDiagnostics=startPerfDiagnostics();
const server=serve({fetch:app.fetch,hostname:host,port,websocket:{server:wss}},()=>{
  if (process.send && process.env.SILK_LAUNCHER === '1') { process.send({ type: 'silk-listening' }); return; }
  console.log(`Silk Reader Server 已启动：http://${host}:${port}`);
  console.log(`数据库：${dbFile}`);
});

function shutdown(){platform.stop();clearInterval(youtubeExpiryTimer);clearInterval(missingRootsTimer);clearInterval(keywordTimer);stopPerfDiagnostics();for(const client of clients.values())client.ws.close(1001,'server shutdown');void Promise.all([postAiWorker.stop(),runMetrics.stop(),timelineSummaries.stop(),readerSearch.stop()]).finally(()=>server.close(()=>{db.close();process.exit(0);}));setTimeout(()=>process.exit(1),5000).unref();}
process.on('SIGINT',shutdown);process.on('SIGTERM',shutdown);
if (process.send && process.env.SILK_LAUNCHER === '1') process.once('disconnect', shutdown);

export { app };
