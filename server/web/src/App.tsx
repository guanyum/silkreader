import { shortKeyword } from '../../shared/reader-search.ts';
import {matchesPlatform,xProfileUrl} from '@/lib/author-actions'
import {AuthorHistory} from '@/components/author-history'
import {useSelectCollector,useCollectors,AuthorSubscription} from '@/components/collector-instances'
'use client';

import { categoryLabel, languageLabel, t, translationLanguage, locale } from './i18n.ts';
import type { Language } from '../../shared/languages';
import { toolbarTopGesture } from './lib/toolbar-tap';
import { MiniPlayer } from './components/mini-player';
import { collapseVideo, currentMini, type MiniTrack } from './lib/listening';
import { playPodcast, PodcastPlayback, type PodcastMedia } from './components/podcast-playback';
import { isXVideoQuality, type XVideoQuality } from '../../shared/x-video-quality';
import { podcastIdFromKey, podcastIdPattern, podcastPrefix } from '../../shared/xiaoyuzhou';
import { YouTubePlatformIcon } from '@/components/youtube-platform-icon';
import { XPlatformIcon } from '@/components/x-platform-icon';
import { parseYouTubePreview, type YouTubePreview, isYouTubePost, parseYouTubeChannel, youtubeAuthorChannel, youtubeAuthorRef, youtubeManualSourceId, youtubeChannelId, youtubePostPrefix } from '../../shared/youtube';

import { observeVisibleReads } from './lib/reader-auto-read';

import { ContinueTranslation, usePostContinuation } from './components/continue-translation';
import { readerJson } from './lib/reader-json';

import { resolvePostLink, collectPostLinks } from '@/lib/post-link-routing';
import { InlinePostText, InlineArticleContext } from '@/components/inline-post-text';

import { translatedBody, translatedBodyClassName, translationCardClasses } from '@/lib/translation-display';

import { flushSync } from 'react-dom';
import { createVideoPreloader } from './lib/video-preload';
import { OpenVideo, useVideoCover, VideoOverlay, VideoPreloadContext } from './components/video-overlay';
import { VideoPlayback } from './lib/video-session';
import { videoQueue, youtubeVideoId, type Clip, type VideoCard, type VideoSource } from './lib/video-queue';
import { useContext, useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, type CSSProperties, type MouseEvent as ReactMouseEvent, type ReactNode, type SyntheticEvent } from 'react';
import { Ban, Bookmark, Bot, Check, ChevronDown, ChevronLeft, ChevronRight, ExternalLink, FileText, PanelTopOpen, History, Inbox, Languages, LoaderCircle, Play, RefreshCw, Repeat2, RotateCcw, Search, ShieldCheck, Sparkles, X } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { DropdownMenu, DropdownMenuContent, DropdownMenuRadioGroup, DropdownMenuRadioItem, DropdownMenuTrigger } from '@/components/ui/dropdown-menu';
import { Switch } from '@/components/ui/switch';
import { Sheet, SheetContent, SheetTitle } from '@/components/ui/sheet';
import { FavoriteButton, FavoriteKindFilter } from '@/components/favorite-button';
import { matchesFavorite, type FavoriteKind, type FavoriteFilter } from '@/lib/favorite-state';
import { KeywordSearchBar, XSearchResults, useXKeywordSearch, type SearchAuthor, type SearchScope } from '@/components/keyword-search';
import { ReaderNotice } from '@/components/reader-notice';
import { SourceCategorySelect } from '@/components/source-category-select';
import { PostCategoryBadge } from '@/components/post-category-badge';
import { useYouTubePending, SettingsIcon } from '@/components/youtube-pending';
import { SettingsPanel } from '@/components/settings-loader';
import { useSettingsNavigation } from '@/lib/settings-navigation';
import { CrawlRunsPanel } from '@/components/crawl-runs-panel';
import { categoryAccent, MobileCategoryFilter } from '@/components/mobile-category-filter';
import { AiExplainSheet, type AiExplainPost } from '@/components/ai-explain-sheet';
import { formatAiPostContext } from '@/lib/ai-context';
import { PostShareButton, type SharePostData } from '@/components/post-share-button';
import { SourceBrowser, SourceLink } from '@/components/source-browser';
import { ReaderSheetHeader } from '@/components/reader-sheet-header';
import { bindReaderSheetDrag } from '@/lib/reader-sheet-drag';
import { contentFilterParams, type ReaderContentFilter } from '../../shared/reader-content-filter';
import { ReaderContentFilterButton } from '@/components/reader-content-filter';
import { ExternalLinkSheet } from '@/components/external-link-sheet';
import { YouTubePlayback } from '@/components/youtube-playback';
import { articleTarget, articleHistoryTarget, createArticleNavigation, handleArticleLinkClick, type ArticleTarget } from '@/lib/article-navigation';
import { isHttpUrl, isXSourceUrl, mobileSourceBreakpoint } from '@/lib/source-browser';
import { categoryFilterOptions, favoriteFiltersStorageKey, globalQualityDateStorageKey, listFiltersFor, readStoredModeFilterState, rememberListFilters, switchModeList, timelineFiltersStorageKey, type DateRange, type ListFilterSnapshot, type ModeFilterState } from '@/lib/list-filters';
import { queueTranslationRequests, summarizeTranslationFailures } from '@/lib/translation-requests';
import { canRequestTranslation, hasTranslationText, translationSkipLabel } from '../../shared/translation';
import { useTopicCompaction } from '@/hooks/use-topic-compaction';
import { TopicReadFooter, ListReadFooter } from '@/components/topic-compaction-panel';
import { ListScrollProgress } from '@/components/list-scroll-progress';
import { createFeedProgress, copyFeedProgress, type FeedProgressState } from '@/lib/list-scroll-progress';
import { MasonryTimeline } from '@/components/masonry-timeline';
import { TopicFilterToolbar } from '@/components/topic-filter-toolbar';
import { listFilterActionClass, listFilterChipClass, listFilterDateIconClass, listFilterHeaderClass, listFilterUnreadClass, listFilterValuesClass } from '@/lib/toolbar-layout';
import { readDebugMode, ReadDiagnostics } from '@/lib/read-diagnostics';
import { ReadDiagnosticMark } from '@/components/read-diagnostic-mark';
import { acquireReaderAction, createReadWrites, normalizeActionRetryCount, ReaderRequestError, requestReaderAction } from '@/lib/reader-actions';
import { postBodyIsClipped } from '@/lib/post-body-preview';
import { captureListPosition, restoreListPosition, reconcileListSnapshot, type ListPosition } from '@/lib/list-return-state';
import { traceReaderEvent } from '@/lib/reader-diagnostics';
import { createReferencePostLoader, ReferencePostPollingPaused, type ReferencePostProgress } from '@/lib/reference-post-loader';


export type PostLink = { url: string; shortUrl?: string; displayUrl?: string; domain: string; title?: string; description?: string; imageUrl?: string; cardType?: string; postXId?: string };
type TopicReadingSnapshot = { aggregates:AggregatePost[]; members:Record<string,AggregateMembersState>; order:TimelineEntryRef[]; collapsed:Set<string>; accordion:string|null; progress:FeedProgressState; completed:Set<string>; posts:Post[]; retained:Set<string>; nextCursor:string|null; total:number; unreadTotal:number; anchor:{id:string;offset:number}|null; savedAt:number };
type SourceBrowserTarget = { url: string; article?: PostLink };
type PostMediaItem = { type: 'image' | 'video'; url: string; hlsUrl?: string; posterUrl?: string };
export type QuotePost = { translation?: string; translationTarget?: Language; translationPostId?: string; xPostId?: string; author: string; handle: string; avatarUrl?: string; time?: string; sourceUrl?: string; text: string; contentTruncated: boolean; mediaUrls: string[]; links: PostLink[] };
export type Post = { id: string; xAuthorId?: string; xPostId: string; youtubeChannelId?: string; shortLayout?: 'portrait' | 'square'; youtubePreview?: YouTubePreview; podcast?: PodcastMedia; treeDepth?:number; treeParentKey?:string; treeReadable?:boolean; treeContextReadable?:boolean; treeCountsAsMember?:boolean; replyToXPostId?: string; replyParent?: Post; author: string; handle: string; initials: string; avatarUrl?: string; media: PostMediaItem[]; links: PostLink[]; quote?: QuotePost; repost?: QuotePost; isRepost?: boolean; thread?: Post[]; sourceLanguage?: string; translation?: string; translationTarget?: Language; translationCursor?: string; translationStatus?: string; translationManual?: boolean; translationError?: string; translationSkipReason?: string; time: string; fullTime: string; favoriteTime?: string; category: string; qualityScore?: number; source: string; sourceUrl?: string; text: string; contentTruncated: boolean; note?: string; unread: boolean; favorite: boolean; favoriteKind?: FavoriteKind; isRecommended: boolean | null; recommendationJobId: string | null };
type TimelineEntryRef = {key:string;kind:'single'|'group';postId?:string};
type TimelineDisplayEntry = {kind:'single';post:Post}|{kind:'group';group:AggregatePost};
type CategoryStat = { category: string; count: number };
export type TimelineSnapshot = {
  onlyUnread:boolean; onlyFavorites:boolean; favoriteFilter?:FavoriteFilter; showingAggregates:boolean; position:ListPosition;
  entryOrder?: TimelineEntryRef[];
  feedProgress?: FeedProgressState;
  posts: Post[]; aggregates: AggregatePost[]; membersByKey: Record<string, AggregateMembersState>;
  postTotal: number; unreadTotal: number; nextCursor: string | null; categoryStats: CategoryStat[] | null;
  loadedListIdentity: string; postsError: string; postsRefreshRequired?:boolean; autoReadRetained: Set<string>; autoReadFailures: Set<string>;
  expandedPostBodies: Set<string>; expandedLinkLists: Set<string>;
};
type AggregatePost = { isRecommended?:boolean|null; rootMatches:boolean; rootParticipates:boolean; dateCutoff:string|null; memberRevision?:number; rootUnread:boolean; entryUnread:boolean; xPostId: string; authorName: string; handle: string; initials: string; avatarUrl?: string; publishedAt: string; time: string; fullTime: string; summary: string; text: string; contentTruncated: boolean; originalLength: number; sourceLanguage?: string; translation?: string; translationTarget?: Language; translationCursor?: string; translationStatus?: string; translationManual?: boolean; translationError?: string; translationSkipReason?: string; favorite: boolean; favoriteKind?: FavoriteKind; sourceUrl?: string; media: PostMediaItem[]; links: PostLink[]; fetched: boolean; category: string; firstSourceId?: number | null; sourceName: string; lastQuotedAt: string; memberCount: number; unreadCount: number; matchedCount: number; matchedUnreadCount: number; qualityScore?: number; groupQualityScore?: number; localPostId: number | null };
type AggregateMembersState = { posts: Post[]; nextCursor: string | null; loading: boolean; error: string; refreshRequired?:boolean };
type ConfirmedAggregateRead = { total?:number; unreadTotal?:number; groups:Array<Pick<AggregatePost,'xPostId'|'memberCount'|'memberRevision'|'unreadCount'|'matchedCount'|'matchedUnreadCount'|'rootUnread'|'entryUnread'|'rootMatches'|'rootParticipates'|'dateCutoff'>>; memberships:Array<{id:number;xPostId:string|null}> };
type ReaderReadContext={diagnostics?:ReadDiagnostics;identity:string;onlyUnread:boolean;inTopic:boolean;author:boolean;aggregates:boolean;favorites:boolean;favoriteFilter?:FavoriteFilter;topicScope:{base:string;viewToken:string}|null};
type PreparedGroupRead = {context?:ReaderReadContext;topicScope?:{base:string;viewToken:string}|null;scope:{ids:number[];unreadIds:number[];rootId?:number|null;changed?:boolean};filters:{unread:boolean;category?:string;qualityMin:number;qualityMax:number;search:string;dateCutoff?:string|null}};
type AggregateReadConfirmation = { group: AggregatePost; loadedCount: number; visibleContextCount: number; isRead: boolean; prepared:PreparedGroupRead };
type AggregateSwipePosition = { groupKey: string; followingKeys: string[]; groupTop: number; identity: string };
type DiscussionSide = 'before'|'after';
type DiscussionWindow = {before:string|null;after:string|null;failed?:DiscussionSide};
type DiscussionResult = DiscussionWindow & {key:string;posts:Record<string,unknown>[]};
type AggregateDetailState = {discussion?:DiscussionWindow;membersPath?:string;token:number;key:string;focusXId:string;root:Post;rootReadable:boolean;posts:Post[];nextCursor:string|null;query:string;loaded:boolean;loading:boolean;error:string;refreshRequired?:boolean;updatesAvailable?:boolean};
type DetailPresentation = 'side' | 'bottom';
type View = 'timeline' | 'runs' | 'settings';
type PostDensity = 'small' | 'medium' | 'large';
type ReaderSide = 'left' | 'right';
type PostSwipeAction = 'toggle-read';
type AggregateFetchState = (ReferencePostProgress & { paused?: boolean }) | { status: 'failed'; error: string; paused?: false };
type ReferenceResolutionState = { parentXPostId: string; status: 'fetching' | 'failed'; error?: string };
type AuthorFetchState = { status: 'idle' | 'submitting' | 'queued' | 'fetching' | 'classifying' | 'waiting_collector' | 'success' | 'failed'; error?: string; observedCount?: number; insertedCount?: number };

function referenceFetchLabel(status?:AggregateFetchState['status']) {
  switch(status){
    case 'loading': return t('正在读取原推');
    case 'queued': return t('已排队，等待补抓原推');
    case 'fetching': return t('正在补抓原推全文');
    case 'waiting_collector': return t('正在等待 Collector 补抓原推');
    case 'failed': return t('原推抓取失败');
    default: return t('原推全文尚未抓取');
  }
}

const initialPosts: Post[] = [];
const pageSize = 50;
const readTimelineModeFilters = () => readStoredModeFilterState(window.localStorage.getItem(timelineFiltersStorageKey), undefined, window.localStorage.getItem(globalQualityDateStorageKey));
const readFavoriteModeFilters = () => readStoredModeFilterState(window.localStorage.getItem(favoriteFiltersStorageKey), 0, window.localStorage.getItem(globalQualityDateStorageKey));

const pullRefreshThreshold = 64;
const detailSwipeThreshold = 72;
const postDensityClasses: Record<PostDensity, { article: string; mobileMember: string; body: string; quoteBody: string; translation: string; detailBody: string; footer: string; paragraphGap: string }> = {
  small: { article: 'py-2', mobileMember: 'max-sm:py-1', body: 'mt-1 text-[0.925rem] leading-5', quoteBody: 'mt-1 leading-[1.125rem]', translation: 'mt-1.5 text-[0.925rem] leading-[1.125rem]', detailBody: 'mt-3 text-[0.95rem] leading-5', footer: 'mt-1.5', paragraphGap: '' },
  medium: { article: 'py-3', mobileMember: 'max-sm:pt-1.5 max-sm:pb-1.25', body: 'mt-1.5 text-[1rem] leading-[1.2]', quoteBody: 'mt-1.5 leading-[1.2]', translation: 'mt-2.5 text-[1rem] leading-[1.2]', detailBody: 'mt-4 text-lg leading-[1.2]', footer: 'mt-2', paragraphGap: 'gap-1.5' },
  large: { article: 'py-3.5', mobileMember: 'max-sm:pt-2 max-sm:pb-1.75', body: 'mt-2 text-[1.125rem] leading-[1.18]', quoteBody: 'mt-2 text-[1.0625rem] leading-[1.18]', translation: 'mt-3 text-[1.125rem] leading-[1.18]', detailBody: 'mt-5 text-xl leading-[1.2]', footer: 'mt-2.5', paragraphGap: 'gap-2' },
};

function normalizePostDensity(value?: string): PostDensity {
  if (value === 'small' || value === 'compact3') return 'small';
  if (value === 'large') return 'large';
  return 'medium';
}

type AggregateStyleId = '1' | '2' | '3' | '4' | '5' | '6' | '7' | '8' | '9' | '10' | '11' | '12' | '13' | '14' | '15' | '16';
const aggregateSortLabels = { quotes: '引用', time: '最新', quality: '分数' } as const;
type AggregateSort = keyof typeof aggregateSortLabels;
const aggregateStyle: AggregateStyleId = '13';
const aggregateSortStorageKey = 'silk-reader-aggregate-sort';
const toolbarMenuTriggerClass = `${listFilterChipClass} text-white shadow-sm transition focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring`;
const toolbarMenuContentClass = 'w-max min-w-[4.5rem] rounded-xl border border-border bg-card p-1 shadow-lg ring-0';
const toolbarMenuItemClass = 'min-h-9 cursor-pointer rounded-lg py-1 pr-5 pl-2 font-medium whitespace-nowrap [&_[data-slot=dropdown-menu-radio-item-indicator]]:right-1.5';

function ScoreDescendingIcon({className}: {className:string}) {
  return <svg aria-hidden="true" className={className} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.1" strokeLinecap="round" strokeLinejoin="round">
    <path d="M6 4v16m-4-4 4 4 4-4M12 5h10m-10 5h7m-7 5h4" />
  </svg>;
}

function readAggregateSort(): AggregateSort {
  try {
    const sort = window.localStorage.getItem(aggregateSortStorageKey);
    return sort === 'quotes' || sort === 'quality' ? sort : 'time';
  } catch {
    return 'time';
  }
}

const aggregateAccordionStyles = new Set<AggregateStyleId>(['11', '12', '15', '16']);

function aggregateTheme(id: AggregateStyleId, density: (typeof postDensityClasses)[PostDensity]) {
  const codexCompact = id === '14';
  const headerPad = id === '6' || codexCompact ? 'py-2 max-sm:py-1.5' : id === '7' ? 'py-4 max-sm:py-3' : aggregateAccordionStyles.has(id) ? 'pt-4 pb-3' : density.article;
  const memberPad = id === '6' || id === '7' || aggregateAccordionStyles.has(id) ? 'py-3 max-sm:py-2.5' : codexCompact ? 'py-2 max-sm:py-1.5' : density.article;
  const header = id === '12' ? `group relative px-6 transition hover:bg-muted/55 max-sm:px-4 ${headerPad} bg-gradient-to-br from-card to-muted/45`
    : id === '15' ? `group relative m-2 rounded-2xl border border-border/80 bg-card px-5 shadow-sm transition hover:bg-muted/45 max-sm:px-4 ${headerPad}`
    : id === '16' ? `group relative border-s-4 border-primary bg-primary/5 px-6 transition hover:bg-primary/10 max-sm:px-4 ${headerPad}`
    : id === '13' ? `group relative bg-primary/5 px-6 transition hover:bg-primary/10 max-sm:px-4 ${headerPad}`
    : `group relative px-6 transition hover:bg-muted/55 max-sm:px-4 ${headerPad}${id === '5' ? ' bg-muted/35' : ''}`;
  const memberBase = `relative px-6 transition hover:bg-muted/55 max-sm:px-4 ${memberPad}`;
  const member = id === '11' ? `relative ps-11 pe-6 transition hover:bg-muted/40 max-sm:ps-9 max-sm:pe-4 ${memberPad}`
    : id === '12' ? `relative mx-3 mb-2 rounded-2xl border border-border/70 bg-card px-5 shadow-sm transition hover:-translate-y-px hover:shadow-md max-sm:mx-2 max-sm:px-4 ${memberPad}`
    : id === '13' ? `${memberBase} border-t border-border/70 ps-14 max-sm:ps-10 ${density.mobileMember}`
    : id === '14' ? `${memberBase} border-t border-border/60 bg-muted/15`
    : id === '15' ? `relative mx-4 mb-2 rounded-xl bg-background px-5 shadow-[0_1px_2px_rgb(0_0_0/0.08)] transition hover:bg-card max-sm:mx-2 max-sm:px-4 ${memberPad}`
    : id === '16' ? `relative border-t border-primary/15 bg-primary/[0.025] ps-12 pe-6 transition hover:bg-primary/[0.07] max-sm:ps-10 max-sm:pe-4 ${memberPad}`
    : id === '2' ? memberBase
    : id === '4' ? `${memberBase} border-t border-border/70 ps-16 max-sm:ps-12`
    : id === '10' ? `${memberBase} mx-5 mt-1 rounded-r-xl border-s-2 border-primary/40 bg-muted/25 max-sm:mx-3`
    : `${memberBase} border-t border-border/70`;
  const accordion = aggregateAccordionStyles.has(id);
  return {
    groupClass: id === '3' || id === '11' ? 'mx-3 my-2 overflow-hidden rounded-2xl border border-border shadow-sm'
      : id === '12' ? 'mx-3 my-3 overflow-hidden rounded-[1.75rem] border border-primary/15 shadow-[0_12px_32px_rgb(0_0_0/0.08)]'
      : id === '13' ? 'border-b border-border/80'
      : id === '14' ? 'border-b-4 border-muted'
      : id === '15' ? 'mx-3 my-3 overflow-hidden rounded-3xl border border-border bg-muted/55 shadow-sm'
      : id === '16' ? 'mx-3 my-2 overflow-hidden rounded-2xl border border-primary/20 shadow-sm'
      : id === '8' ? 'border-b-8 border-muted' : 'border-b border-border',
    surfaceClass: ['3','11','12','15','16'].includes(id) ? id === '12' || id === '15' ? 'rounded-3xl' : 'rounded-2xl' : '',
    header,
    member,
    rail: id === '2' || id === '13',
    smallMember: id === '2' || id === '14',
    shrinkMember: id === '11' || id === '12' || id === '15' || id === '16',
    countChips: id === '9' || id === '14',
    accordion,
    headerBody: id === '7' ? 'mt-2 text-[1.05rem] leading-7 max-sm:text-[1rem] max-sm:leading-6' : id === '6' || id === '11' || id === '14' ? 'mt-1 text-[0.95rem] leading-6' : id === '12' || id === '15' || id === '16' ? 'mt-1.5 text-[1rem] leading-6' : density.body,
    memberBody: id === '6' || id === '7' || id === '11' || id === '14' ? 'mt-1 text-[0.925rem] leading-5' : id === '12' || id === '15' || id === '16' ? 'mt-1.5 text-[0.95rem] leading-5' : density.body,
    quietMemberFooter: id === '7' || id === '11' || id === '12' || id === '14' || id === '15' || id === '16',
    membersClass: id === '12' ? 'bg-muted/45 pb-1' : id === '15' ? 'bg-muted/70 pb-1' : id === '16' ? 'bg-primary/[0.025]' : accordion ? 'bg-muted' : undefined,
  };
}

function stripTrailingMediaPlaceholder(text: string, mediaCount: number) {
  if (mediaCount === 0) return text;
  const placeholder = /\s*(?:https:\/\/t\.co\/[A-Za-z0-9]+|https:\/\/(?:www\.)?x\.com\/[^/\s]+\/status\/\d+\/(?:photo|video)\/\d+)\s*$/u;
  let cleaned = text;
  while (placeholder.test(cleaned)) cleaned = cleaned.replace(placeholder, '');
  return cleaned.trimEnd();
}

function splitPostParagraphs(text: string) {
  return text.split(/\n[\t ]*\n+/).map((part) => part.replace(/\s+$/u, '')).filter((part) => part.length > 0);
}

export function DensityText({ text, density, className, clampClass = '', attrs }: { text: string; density: PostDensity; className: string; clampClass?: string; attrs?: Record<string, string> }) {
  const paragraphs = splitPostParagraphs(text);
  // Keep card padding outside the line-clamped element: padding on -webkit-box
  // exposes part of the next line and corrupts the overflow measurement.
  const translationCard = className.startsWith(`${translationCardClasses} `);
  const bodyClassName = translationCard ? '' : className;
  const content = clampClass
    ? <span dir="auto" {...attrs} className={`${bodyClassName} whitespace-pre-wrap break-words [overflow-wrap:anywhere] ${clampClass}`}><InlinePostText text={paragraphs.join('\n')} /></span>
    : density === 'small'
      ? <span dir="auto" {...attrs} className={`${bodyClassName} block whitespace-pre-wrap break-words [overflow-wrap:anywhere]`}><InlinePostText text={paragraphs.join('\n')} /></span>
      : <span dir="auto" {...attrs} className={`${bodyClassName} flex flex-col break-words [overflow-wrap:anywhere] ${postDensityClasses[density].paragraphGap}`}>{paragraphs.map((paragraph, index) => <span key={index} dir="auto" className="whitespace-pre-wrap"><InlinePostText text={paragraph} /></span>)}</span>;
  return translationCard ? <span className={`${className} block`} data-inplace-translation>{content}</span> : content;
}

export function CollapsiblePostBody({ continuation, text, density, className, expanded, hasExtraContent = false, aggregateRoot = false, onToggle }: { continuation?: ReactNode; text: string; density: PostDensity; className: string; expanded: boolean; hasExtraContent?: boolean; aggregateRoot?: boolean; onToggle: () => void }) {
  const container=useRef<HTMLDivElement>(null);
  const [clipped,setClipped]=useState(false);
  useLayoutEffect(()=>{
    if(expanded)return;
    const root=container.current;
    const body=root?.querySelector<HTMLElement>('[data-collapsible-post-body]');
    if(!root||!body)return;
    let disposed=false;
    const measure=()=>{if(!disposed)setClipped(postBodyIsClipped(body));};
    measure();
    const observer=typeof ResizeObserver==='undefined'?null:new ResizeObserver(measure);
    observer?.observe(root);
    observer?.observe(body);
    // Parent changes include sibling translations and the available text width.
    if(root.parentElement)observer?.observe(root.parentElement);
    window.addEventListener('resize',measure);
    // A font swap can change scrollHeight without resizing the clamped box.
    const fonts=document.fonts;
    void fonts?.ready.then(measure,()=>undefined);
    fonts?.addEventListener('loadingdone',measure);
    fonts?.addEventListener('loadingerror',measure);
    return()=>{
      disposed=true;
      observer?.disconnect();
      window.removeEventListener('resize',measure);
      fonts?.removeEventListener('loadingdone',measure);
      fonts?.removeEventListener('loadingerror',measure);
    };
  },[text,density,className,expanded]);
  return <div ref={container}>
    <DensityText text={text} density={density} className={className} clampClass={!expanded?'overflow-hidden [display:-webkit-box] [-webkit-box-orient:vertical] [-webkit-line-clamp:6]':''} attrs={{'data-collapsible-post-body':'',...(aggregateRoot?{'data-aggregate-root-body':''}:{'data-post-body':''}),'data-density':density}} />
    {(clipped||hasExtraContent||expanded)&&<button data-post-swipe-ignore type="button" aria-expanded={expanded} className={`relative z-10 mt-1 text-sm font-medium text-primary hover:underline ${continuation?'align-middle':''}`} onClick={(event)=>{event.stopPropagation();onToggle();}}>{expanded?t('收起'):t('显示更多')}</button>}
    {continuation&&(expanded||!clipped)&&<span className={expanded||hasExtraContent?'ml-4':''}
      onClickCapture={event=>{if(!expanded && (event.target as Element).closest('button'))onToggle();}}>{continuation}</span>}
  </div>;
}

function AggregateMemberBody({ continuation, text, density, className, expanded, onToggle }: { continuation?: ReactNode; text: string; density: PostDensity; className: string; expanded: boolean; onToggle: () => void }) {
  return <CollapsiblePostBody continuation={continuation} text={text} density={density} className={className} expanded={expanded} onToggle={onToggle} />;
}

function AggregateRootBody({ continuation, text, density, className, expanded, hasExtraContent, onToggle }: { continuation?: ReactNode; text: string; density: PostDensity; className: string; expanded: boolean; hasExtraContent: boolean; onToggle: () => void }) {
  return <CollapsiblePostBody continuation={continuation} text={text} density={density} className={className} expanded={expanded} hasExtraContent={hasExtraContent} aggregateRoot onToggle={onToggle} />;
}

function formatFavoriteTime(value: string | Date) {
  return new Intl.DateTimeFormat(locale(), { month: 'numeric', day: 'numeric', hour: '2-digit', minute: '2-digit', hour12: false }).format(new Date(value));
}

function handleImageLoad(event: SyntheticEvent<HTMLImageElement>) {
  const image=event.currentTarget;image.hidden=false;image.style.visibility='';delete image.dataset.loadFailed;
}

function handleImageError(event: SyntheticEvent<HTMLImageElement>) {
  const image=event.currentTarget;const original=image.dataset.retrySource||image.getAttribute('src')||'';
  if(original)image.dataset.retrySource=original;
  image.dataset.loadFailed='true';image.hidden=true;
}

function retryFailedImage(image: HTMLImageElement | null) {
  if(!image||image.dataset.loadFailed!=='true')return false;
  const original=image.dataset.retrySource||image.getAttribute('src')||'';if(!original)return false;
  const retryUrl=new URL(original,window.location.href);retryUrl.searchParams.set('_mediaRetry',String(Date.now()));
  image.hidden=false;image.style.visibility='hidden';image.src=retryUrl.toString();return true;
}

function formatTimelineTime(value: string | Date, now = Date.now()) {
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return t('未知时间');
  const isOlderThanTwentyFourHours = now - date.getTime() > 24 * 60 * 60 * 1000;
  return isOlderThanTwentyFourHours
    ? formatFavoriteTime(date)
    : new Intl.DateTimeFormat(locale(), { hour: '2-digit', minute: '2-digit', hour12: false }).format(date);
}

function parseCategoryStats(value: unknown): CategoryStat[] {
  if(!Array.isArray(value))return [];
  const seen=new Set<string>();
  return value.flatMap((item):CategoryStat[]=>{
    if(!item||typeof item!=='object')return[];
    const raw=item as Record<string,unknown>;const category=typeof raw.category==='string'?raw.category.trim():'';const count=Number(raw.count);
    if(!category||category==='全部'||category.length>24||!Number.isInteger(count)||count<1||seen.has(category))return[];
    seen.add(category);return[{category,count}];
  }).sort((left,right)=>right.count-left.count||left.category.localeCompare(right.category,locale()));
}

// A displayed ancestor is read only when its own reading point crosses the edge.
// Topic membership, the group header and explicit read actions keep their scopes.
function memberAutoReadable(post:Post,inTopic:boolean) {
  return !inTopic || post.treeReadable!==false;
}

function treeIndent(depth=1) {
  return depth>1?{marginInlineStart:`min(${(depth-1)*0.7}rem, 12%)`}:undefined;
}

function TreeLevel({depth}:{depth?:number}){
  return depth!==undefined&&depth>1?<span className="text-xs text-muted-foreground">{t('第 {level} 层', { level: depth + 1 })}</span>:null;
}

export function parsePost(item: Record<string, unknown>): Post {
  let body: { youtubeFormat?: string; squarePlayer?: boolean; youtubePreview?: unknown; podcast?: PodcastMedia; text?: string; truncated?: boolean; links?: Array<Record<string, unknown>> } = {};
  let quoteRaw: Record<string, unknown> | null = null;
  let repostRaw: Record<string, unknown> | null = null;
  try { body = JSON.parse(typeof item.bodyRichJson === 'string' ? item.bodyRichJson : '{}') as typeof body; } catch {}
  try { const parsed=JSON.parse(typeof item.quotePostJson === 'string' ? item.quotePostJson : 'null');if(parsed&&typeof parsed==='object')quoteRaw=parsed as Record<string,unknown>; } catch {}
  try { const parsed=JSON.parse(typeof item.repostPostJson === 'string' ? item.repostPostJson : 'null');if(parsed&&typeof parsed==='object')repostRaw=parsed as Record<string,unknown>; } catch {}
  const handle = typeof item.authorHandle === 'string' ? item.authorHandle : '';
  const author = typeof item.authorName === 'string' ? item.authorName : (handle || t('未知作者'));
  const publishedAt = typeof item.publishedAt === 'string' ? item.publishedAt : '';
  const favoritedAt = typeof item.favoritedAt === 'string' ? item.favoritedAt : '';

  const id = typeof item.id === 'number' ? String(item.id) : '';
  const mediaCount = typeof item.mediaCount === 'number' ? Math.max(0, Math.min(8, item.mediaCount)) : 0;
  const mediaTypes = Array.isArray(item.mediaTypes) ? item.mediaTypes : [];
  const mediaVideoUrls = Array.isArray(item.mediaVideoUrls) ? item.mediaVideoUrls : [];
  const mediaVideoHlsUrls = Array.isArray(item.mediaVideoHlsUrls) ? item.mediaVideoHlsUrls : [];
  const podcast = body.podcast&&podcastIdFromKey(item.xPostId)&&podcastIdPattern.test(body.podcast.pid)?body.podcast:undefined;
  const podcastImages = Array.isArray(podcast?.notes) ? podcast.notes.filter(note=>note?.type==='image') : [];
  const media: PostMediaItem[] = podcastImages.length ? podcastImages.map((_, index)=>({ type:'image', url:`/api/posts/${id}/podcast-image/${index}` })) : Array.from({ length: mediaCount }, (_, index) => mediaTypes[index] === 'video' && typeof mediaVideoUrls[index] === 'string' ? { type: 'video', url: mediaVideoUrls[index], hlsUrl: typeof mediaVideoHlsUrls[index] === 'string' ? mediaVideoHlsUrls[index] : undefined, posterUrl: `/api/posts/${id}/media/${index}/poster` } : { type: 'image', url: mediaTypes[index] === 'video' ? `/api/posts/${id}/media/${index}/poster` : `/api/posts/${id}/media/${index}` });
  const links = (Array.isArray(body.links) ? body.links : []).flatMap((link, index): PostLink[] => typeof link.url === 'string' && typeof link.domain === 'string' ? [{ url: link.url, shortUrl: typeof link.shortUrl === 'string' ? link.shortUrl : undefined, postXId: typeof item.xPostId === 'string' ? item.xPostId : undefined, displayUrl: typeof link.displayUrl === 'string' ? link.displayUrl : undefined, domain: link.domain, title: typeof link.title === 'string' ? link.title : undefined, description: typeof link.description === 'string' ? link.description : undefined, imageUrl: typeof link.imageUrl === 'string' ? `/api/posts/${id}/links/${index}/image` : undefined, cardType: typeof link.cardType === 'string' ? link.cardType : undefined }] : []);
  const parseReference=(raw:Record<string,unknown>|null,kind:'quote'|'repost'):QuotePost|undefined=>{
    if(!raw)return undefined;
    const mediaItems=Array.isArray(raw.mediaItems)?raw.mediaItems:[];
    if(typeof raw.text!=='string'&&mediaItems.length===0)return undefined;
    const links=(Array.isArray(raw.links)?raw.links:[]).flatMap((value,index):PostLink[]=>{
      if(!value||typeof value!=='object')return[];
      const link=value as Record<string,unknown>;
      if(typeof link.url!=='string'||typeof link.domain!=='string')return[];
      return[{url:link.url,shortUrl:typeof link.shortUrl==='string'?link.shortUrl:undefined,postXId:typeof raw.xPostId==='string'?raw.xPostId:undefined,domain:link.domain,displayUrl:typeof link.displayUrl==='string'?link.displayUrl:undefined,title:typeof link.title==='string'?link.title:undefined,description:typeof link.description==='string'?link.description:undefined,imageUrl:typeof link.imageUrl==='string'?`/api/posts/${id}/${kind}/links/${index}/image`:undefined,cardType:typeof link.cardType==='string'?link.cardType:undefined}];
    });
    const publishedAt=typeof raw.publishedAt==='string'?raw.publishedAt:'';
    return{xPostId:typeof raw.xPostId==='string'?raw.xPostId:undefined,author:typeof raw.authorName==='string'?raw.authorName:typeof raw.authorHandle==='string'?raw.authorHandle:t('原推作者'),handle:typeof raw.authorHandle==='string'?raw.authorHandle:'',avatarUrl:typeof raw.authorAvatarUrl==='string'?`/api/posts/${id}/${kind}/avatar`:undefined,time:publishedAt?new Intl.DateTimeFormat(locale(),{month:'numeric',day:'numeric',hour:'2-digit',minute:'2-digit'}).format(new Date(publishedAt)):undefined,sourceUrl:typeof raw.sourceUrl==='string'?raw.sourceUrl:undefined,text:typeof raw.text==='string'?raw.text:'',contentTruncated:raw.truncated===true,mediaUrls:mediaItems.slice(0,8).map((_,index)=>`/api/posts/${id}/${kind}/media/${index}`),links};
  };
  const quote=parseReference(quoteRaw,'quote');
  if (quote && typeof item.quotePostTranslation === 'string' && item.quotePostTranslation.trim()) {
    quote.translation = item.quotePostTranslation;
    quote.translationTarget = item.quoteTranslationTarget as Language | undefined;
    if (item.quoteTranslationPostId) quote.translationPostId = String(item.quoteTranslationPostId);
  }
  const repost=parseReference(repostRaw,'repost');
  if(repost&&(!/^\d{1,30}$/.test(repost.xPostId??'')||repost.xPostId===item.xPostId)){
    // Older snapshots sometimes have only a status permalink. Never use an
    // article link or the ID of the post that shared it.
    const id=repost.sourceUrl?.match(/^https:\/\/(?:www\.|mobile\.)?(?:x|twitter)\.com\/(?:\w{1,32}|i\/web)\/status\/(\d{1,30})(?:[/?#]|$)/i)?.[1];
    repost.xPostId=id!==item.xPostId?id:undefined;
  }
  const replyParentRaw=item.replyParent&&typeof item.replyParent==='object'?item.replyParent as Record<string,unknown>:null;
  const sourceAvatarUrl = typeof item.sourceAvatarUrl === 'string' &&
    /^\/api\/youtube-sources\/[1-9]\d*\/avatar\?v=[a-f0-9]{16}$/.test(item.sourceAvatarUrl) ? item.sourceAvatarUrl : undefined;
  const treeDepth=typeof item.treeDepth==='number'&&Number.isSafeInteger(item.treeDepth)&&item.treeDepth>=0?item.treeDepth:undefined;
  const shortLayout = body.youtubeFormat === 'short' ? (body.squarePlayer ? 'square' : 'portrait') : undefined;
  const youtubePreview = body.youtubePreview ? parseYouTubePreview(body.youtubePreview) : undefined;
  return { id, podcast, shortLayout, youtubePreview, xAuthorId:typeof item.xAuthorId==='string'&&/^[1-9]\d{0,24}$/.test(item.xAuthorId)?item.xAuthorId:undefined, youtubeChannelId: typeof item.youtubeChannelId === 'string' && youtubeChannelId.test(item.youtubeChannelId) ? item.youtubeChannelId : undefined, treeDepth, treeParentKey:typeof item.treeParentKey==='string'?item.treeParentKey:undefined,treeReadable:item.treeReadable!==false,treeContextReadable:item.treeContextReadable===true,treeCountsAsMember:typeof item.treeCountsAsMember==='boolean'?item.treeCountsAsMember:undefined, xPostId: typeof item.xPostId === 'string' ? item.xPostId : '', replyToXPostId: typeof item.replyToXPostId === 'string' ? item.replyToXPostId : undefined, replyParent: replyParentRaw ? parsePost(replyParentRaw) : undefined, author, handle, initials: author.slice(0, 2).toUpperCase(), avatarUrl: sourceAvatarUrl ?? (item.avatarAvailable === 1 ? `/api/posts/${id}/avatar` : undefined), media, links, quote, repost, isRepost:item.isRepost===1, sourceLanguage: typeof item.sourceLanguage === 'string' ? item.sourceLanguage : undefined, translation: typeof item.postTranslation === 'string' && item.postTranslation.trim() ? item.postTranslation : undefined, translationTarget: item.translationTarget as Language | undefined, translationCursor: typeof item.translationCursor === 'string' ? item.translationCursor : undefined, translationStatus: typeof item.translationStatus === 'string' ? item.translationStatus : undefined, translationManual: item.translationManual === true, translationError: typeof item.translationError === 'string' ? item.translationError : undefined, translationSkipReason: typeof item.translationSkipReason === 'string' ? item.translationSkipReason : undefined, time: publishedAt ? formatTimelineTime(publishedAt) : t('未知时间'), fullTime: publishedAt ? new Intl.DateTimeFormat(locale(), { dateStyle: 'long', timeStyle: 'short' }).format(new Date(publishedAt)) : t('未知时间'), favoriteTime: favoritedAt ? formatFavoriteTime(favoritedAt) : undefined, category: typeof item.category === 'string' ? item.category : '其他', qualityScore: Number.isInteger(item.qualityScore) && Number(item.qualityScore) >= 0 && Number(item.qualityScore) <= 10 ? Number(item.qualityScore) : undefined, source: typeof item.sourceName === 'string' ? item.sourceName : t('未知来源'), sourceUrl: typeof item.sourceUrl === 'string' ? item.sourceUrl : undefined, text: stripTrailingMediaPlaceholder(body.text ?? '', mediaCount), contentTruncated: body.truncated === true, note: typeof item.scoreReason === 'string' ? item.scoreReason : undefined, unread: item.isRead !== 1, favorite: item.isFavorite === 1, favoriteKind:item.favoriteKind==='later'?'later':'regular', isRecommended: typeof item.isRecommended === 'boolean' ? item.isRecommended : null, recommendationJobId: typeof item.recommendationJobId === 'string' ? item.recommendationJobId : null };
}

function parsePostBundle(data:{post?:Record<string,unknown>;threadPosts?:Array<Record<string,unknown>>}) {
  if(!data.post)return null;const post=parsePost(data.post);return{...post,thread:Array.isArray(data.threadPosts)?data.threadPosts.map(parsePost):[]};
}

// Refresh translation fields throughout the displayed tree without replacing reading state.
export function mergePostTranslation(post: Post, next: Post): Post {
  const translations = new Map<string, Post>();
  const collect = (item: Post) => {
    // The explicit response root wins over repeated, shallow copies of that ID.
    if (item.id && !translations.has(item.id)) translations.set(item.id, item);
    if (item.replyParent) collect(item.replyParent);
    item.thread?.forEach(collect);
  };
  collect(next);
  const merge = (item: Post): Post => {
    const fresh = translations.get(item.id);
    let updated = fresh ? { ...item, translation: fresh.translation, translationTarget: fresh.translationTarget, translationCursor: fresh.translationCursor, translationStatus: fresh.translationStatus, translationManual: fresh.translationManual, translationError: fresh.translationError, translationSkipReason: fresh.translationSkipReason } : item;
    const quote = item.quote;
    const quotedPost = quote?.translationPostId && translations.get(quote.translationPostId);
    if (quote && quotedPost && quotedPost.xPostId === quote.xPostId) {
      updated = { ...updated, quote: { ...quote, translation: quotedPost.translation, translationTarget: quotedPost.translationTarget } };
    }
    if (item.replyParent) {
      const parent = merge(item.replyParent);
      if (parent !== item.replyParent) updated = { ...updated, replyParent: parent };
    }
    if (item.thread) {
      const thread = item.thread.map(merge);
      if (thread.some((child, index) => child !== item.thread![index])) updated = { ...updated, thread };
    }
    return updated;
  };
  return merge(post);
}

function canTranslatePost(post: Post) {
  return /^\d+$/.test(post.id) && !isYouTubePost(post.xPostId) && canRequestTranslation(post, translationLanguage())
    && (!/^\d+$/.test(post.xPostId) || hasTranslationText(post.text));
}

function translationBusy(post: Post) {
  return post.translationStatus === 'translating' || (post.translationStatus === 'queued' && post.translationManual === true);
}

function postsPendingTranslation(post: Post) {
  return [post, ...(post.thread || [])].filter((item) => canTranslatePost(item) && !item.translation && ['queued', 'translating'].includes(item.translationStatus || ''));
}

function postsMissingTranslation(post: Post) {
  return [post, ...(post.thread || [])].filter((item) => canTranslatePost(item) && Boolean(item.id) && !item.translation);
}

function hasStoredTranslation(post: Post) {
  return Boolean(post.translation || post.replyParent?.translation || post.quote?.translation || (post.thread || []).some((item) => item.translation || item.quote?.translation));
}

// Only inspect the cards displayed by this action. Switching language must
// never enqueue work for the rest of the timeline or for hidden references.
export function staleTranslationTargets(post: Post, target: Language): Post[] {
  const stale = new Map<string, Post>();
  const add = (item?: Post) => {
    if (item?.translation && /^\d+$/.test(item.id) && (item.translationTarget || 'zh') !== target
        && !translationBusy(item) && !stale.has(item.id)) stale.set(item.id, item);
  };
  add(post);
  add(post.replyParent);
  for (const item of [post, ...(post.thread || [])]) {
    add(item);
    const quote = item.quote;
    if (quote?.translation && quote.translationPostId && quote.xPostId) {
      add({ ...previewPostForQuote(quote.xPostId, quote), id: quote.translationPostId });
    }
  }
  return [...stale.values()];
}

function canToggleTranslations(post: Post, missing: Post[]) {
  return missing.length === 0 && hasStoredTranslation(post);
}

function storedTranslationFailureSummary(post: Post) {
  const failed=[post,...(post.thread||[])].filter((item)=>canTranslatePost(item)&&!item.translation&&item.translationStatus==='failed').map((target)=>({target,error:target.translationError||t('翻译失败')}));
  return summarizeTranslationFailures(failed);
}

function parseAggregate(item: Record<string, unknown>): AggregatePost | null {
  const xPostId = typeof item.xPostId === 'string' ? item.xPostId : '';
  if (!/^\d{1,30}$/.test(xPostId)) return null;
  const handle = typeof item.authorHandle === 'string' ? item.authorHandle : '';
  const authorName = typeof item.authorName === 'string' && item.authorName ? item.authorName : (handle || t('原推'));
  const publishedAt = typeof item.publishedAt === 'string' ? item.publishedAt : '';
  const lastQuotedAt = typeof item.lastQuotedAt === 'string' ? item.lastQuotedAt : '';
  const mediaCount = typeof item.mediaCount === 'number' ? Math.max(0, Math.min(8, item.mediaCount)) : 0;
  const mediaTypes = Array.isArray(item.mediaTypes) ? item.mediaTypes : [];
  const mediaVideoUrls = Array.isArray(item.mediaVideoUrls) ? item.mediaVideoUrls : [];
  const mediaVideoHlsUrls = Array.isArray(item.mediaVideoHlsUrls) ? item.mediaVideoHlsUrls : [];
  const media: PostMediaItem[] = Array.from({ length: mediaCount }, (_, index) => mediaTypes[index] === 'video' && typeof mediaVideoUrls[index] === 'string'
    ? { type: 'video', url: mediaVideoUrls[index], hlsUrl: typeof mediaVideoHlsUrls[index] === 'string' ? mediaVideoHlsUrls[index] : undefined, posterUrl: `/api/aggregate-posts/${xPostId}/media/${index}/poster` }
    : { type: 'image', url: `/api/aggregate-posts/${xPostId}/media/${index}` });
  const links = (Array.isArray(item.links) ? item.links : []).flatMap((link): PostLink[] => {
    if (!link || typeof link !== 'object') return [];
    const value=link as Record<string,unknown>;
    if(typeof value.url!=='string'||typeof value.domain!=='string')return[];
    return [{url:value.url,shortUrl:typeof value.shortUrl==='string'?value.shortUrl:undefined,postXId:xPostId,displayUrl:typeof value.displayUrl==='string'?value.displayUrl:undefined,domain:value.domain,title:typeof value.title==='string'?value.title:undefined,description:typeof value.description==='string'?value.description:undefined,imageUrl:typeof value.imageUrl==='string'?value.imageUrl:undefined,cardType:typeof value.cardType==='string'?value.cardType:undefined}];
  });
  return {
    xPostId,
    isRecommended:typeof item.isRecommended==='boolean'?item.isRecommended:null,
    authorName,
    handle,
    initials: authorName.slice(0, 2).toUpperCase(),
    avatarUrl: item.avatarAvailable === 1 ? `/api/aggregate-posts/${xPostId}/avatar` : undefined,
    publishedAt,
    time: publishedAt ? formatTimelineTime(publishedAt) : (lastQuotedAt ? formatTimelineTime(lastQuotedAt) : t('未知时间')),
    fullTime: publishedAt ? new Intl.DateTimeFormat(locale(), { dateStyle: 'long', timeStyle: 'short' }).format(new Date(publishedAt)) : t('未知时间'),
    summary: typeof item.summary === 'string' ? item.summary : '',
    text: typeof item.text === 'string' ? item.text : (typeof item.summary === 'string' ? item.summary : ''),
    contentTruncated: item.contentTruncated === true,
    originalLength: Number.isInteger(item.originalLength) ? Number(item.originalLength) : 0,
    sourceLanguage: typeof item.sourceLanguage === 'string' ? item.sourceLanguage : undefined,
    translation: typeof item.translation === 'string' && item.translation.trim() ? item.translation : undefined,
    translationTarget: item.translationTarget as Language | undefined, translationCursor: typeof item.translationCursor === 'string' ? item.translationCursor : undefined, translationStatus: typeof item.translationStatus === 'string' ? item.translationStatus : undefined, translationManual: item.translationManual === true,
    translationError: typeof item.translationError === 'string' ? item.translationError : undefined, translationSkipReason: typeof item.translationSkipReason === 'string' ? item.translationSkipReason : undefined,
    favorite: item.favorite === true, favoriteKind:item.favoriteKind==='later'?'later':'regular',
    sourceUrl: typeof item.sourceUrl === 'string' ? item.sourceUrl : undefined,
    media,
    links,
    fetched: item.fetched === true,
    category: typeof item.category === 'string' ? item.category : '其他',
    firstSourceId: Number.isInteger(item.firstSourceId) ? Number(item.firstSourceId) : null,
    sourceName: typeof item.sourceName === 'string' ? item.sourceName : t('未知来源'),
    lastQuotedAt,
    memberRevision:Number.isSafeInteger(item.memberRevision)?Number(item.memberRevision):undefined,
    rootMatches:item.rootMatches===true,
    rootParticipates:item.rootParticipates===true,
    dateCutoff:typeof item.dateCutoff==='string'?item.dateCutoff:null,
    rootUnread:item.rootUnread===true,
    entryUnread:item.entryUnread===true,
    memberCount: Number(item.memberCount) || 0,
    unreadCount: Number(item.unreadCount) || 0,
    matchedCount: Number.isInteger(item.matchedCount) ? Math.max(0,Number(item.matchedCount)) : Number(item.memberCount) || 0,
    matchedUnreadCount: Number.isInteger(item.matchedUnreadCount) ? Math.max(0,Number(item.matchedUnreadCount)) : Number(item.unreadCount) || 0,
    qualityScore: Number.isInteger(item.qualityScore) && Number(item.qualityScore) >= 0 && Number(item.qualityScore) <= 10 ? Number(item.qualityScore) : undefined,
    groupQualityScore: Number.isInteger(item.groupQualityScore) && Number(item.groupQualityScore) >= 0 && Number(item.groupQualityScore) <= 10 ? Number(item.groupQualityScore) : undefined,
    localPostId: Number.isInteger(item.localPostId) ? Number(item.localPostId) : null,
  };
}

function parseAggregatePage(items:Array<Record<string,unknown>>) {
  const aggregates:AggregatePost[]=[],posts:Post[]=[],entryOrder:TimelineEntryRef[]=[];
  const membersByKey:Record<string,AggregateMembersState>={};
  for(const item of items){
    if(item.kind==='single'&&item.post&&typeof item.post==='object'){
      const post=parsePost(item.post as Record<string,unknown>);posts.push(post);entryOrder.push({key:String(item.key),kind:'single',postId:post.id});continue;
    }
    const aggregate=parseAggregate(item);if(!aggregate)continue;
    aggregates.push(aggregate);entryOrder.push({key:aggregate.xPostId,kind:'group'});
    if(Array.isArray(item.members))membersByKey[aggregate.xPostId]={posts:item.members.flatMap((member):Post[]=>member&&typeof member==='object'?[parsePost(member as Record<string,unknown>)]:[]),nextCursor:typeof item.membersNextCursor==='string'?item.membersNextCursor:null,loading:false,error:''};
  }
  return{aggregates,posts,entryOrder,membersByKey};
}

function headerPostFromAggregate(group: AggregatePost): Post {
  return {
    id: group.localPostId ? String(group.localPostId) : `agg:${group.xPostId}`,
    xPostId: group.xPostId,
    author: group.authorName,
    handle: group.handle,
    initials: group.initials,
    avatarUrl: group.avatarUrl,
    media: group.media,
    links: group.links,
    sourceLanguage: group.sourceLanguage,
    translation: group.translation, translationTarget: group.translationTarget,
    translationCursor: group.translationCursor,
    translationStatus: group.translationStatus,
    translationManual: group.translationManual,
    translationError: group.translationError, translationSkipReason: group.translationSkipReason,
    time: group.time,
    fullTime: group.fullTime,
    category: group.category,
    qualityScore: group.qualityScore,
    source: group.sourceName,
    sourceUrl: group.sourceUrl,
    text: group.text || group.summary || (group.fetched ? '' : t('点开后抓取源推全文')),
    contentTruncated: group.contentTruncated,
    unread: group.rootUnread,
    favorite: group.favorite, favoriteKind:group.favoriteKind,
    isRecommended: group.isRecommended??null,
    recommendationJobId: null,

  };
}

function previewPostForQuote(xPostId:string,quote?:QuotePost):Post {
  const author=quote?.author||t('原推');const time=quote?.time||t('未知时间');
  return{id:'',xPostId,author,handle:quote?.handle||'',initials:author.slice(0,2).toUpperCase(),avatarUrl:quote?.avatarUrl,media:(quote?.mediaUrls||[]).map((url)=>({type:'image' as const,url})),links:quote?.links||[],time,fullTime:time,category:'其他',source:t('按需抓取'),sourceUrl:quote?.sourceUrl||`https://x.com/i/web/status/${xPostId}`,text:quote?.text||'原推尚未抓取',translation:quote?.translation,translationTarget:quote?.translationTarget,contentTruncated:quote?.contentTruncated===true,unread:false,favorite:false,isRecommended:null,recommendationJobId:null};
}

export function RecommendationBadge({ isRecommended, topic = false }: { isRecommended: boolean | null | undefined; topic?: boolean }) {
  if (isRecommended !== true) return null;
  return <span data-post-recommendation className={topic?"topic-post-recommendation inline-flex shrink-0 items-center text-xs font-semibold":"inline-flex shrink-0 items-center rounded-md bg-primary/10 px-2 py-1 text-xs font-medium text-primary"} aria-label={t('推荐帖子')}>{t('推荐')}</span>;
}

export function Avatar({ post, large = false, small = false, compact = false, preferHighResolution = false }: { post: Post; large?: boolean; small?: boolean; compact?: boolean; preferHighResolution?: boolean }) {
  const retinaAvatar = preferHighResolution && post.avatarUrl && /^\d+$/.test(post.xPostId) ? post.avatarUrl + '?size=200 2x' : undefined;
  return <div className={`reader-avatar-face relative grid shrink-0 place-items-center overflow-hidden rounded-full bg-avatar font-semibold text-avatar-foreground ${large ? 'size-11 text-xs' : compact ? 'size-[1.75rem] text-[9px]' : small ? 'size-8 text-[10px]' : 'size-10 text-xs'}`}>{post.initials}{post.avatarUrl && <img src={post.avatarUrl} srcSet={retinaAvatar} alt="" loading="lazy" decoding="async" className="absolute inset-0 size-full object-cover" onLoad={handleImageLoad} onError={handleImageError} />}</div>;
}

export function SourceAttribution({ source, youtube = false, podcast=false }: { source: string; youtube?:boolean; podcast?:boolean }) {
  if(podcast)return <span data-source-platform="xiaoyuzhou" className="text-xs text-muted-foreground">{t('小宇宙')}</span>;
  if(youtube)return <span data-source-platform="youtube" className="inline-flex shrink-0 items-center gap-1 text-xs text-muted-foreground"><YouTubePlatformIcon />YouTube</span>;
  return <span data-source-platform="x" className="inline-flex min-w-0 items-center gap-1 text-xs text-muted-foreground" title={`X · ${source}`}><XPlatformIcon className="size-3 shrink-0" /><span className="truncate">{source}</span></span>;
}

function InlinePostVideo({ media, post, index, detail, single, className }: { media: PostMediaItem; post: Post; index: number; detail: boolean; single: boolean; className: string }) {
  const open = useContext(OpenVideo);
  const key = post.xPostId + '/media/' + index;
  const cover = useVideoCover(post,key);
  return <div data-post-swipe-ignore className={`relative min-w-0 overflow-hidden bg-black ${className}`}>
    {media.posterUrl&&<img src={media.posterUrl} alt="" loading="lazy" decoding="async" draggable={false} className={single?`h-auto w-full object-contain ${detail?'max-h-[70vh]':'max-h-[420px] max-sm:max-h-[380px]'}`:'aspect-square w-full object-contain'} onLoad={handleImageLoad} onError={handleImageError}/>}
    <span className="pointer-events-none absolute right-2 top-2 rounded-full bg-black/65 px-2 py-1 text-[11px] font-medium text-white">{t('视频')}</span>
    <button ref={cover} type="button" className="absolute inset-0 grid touch-manipulation place-items-center bg-black/10 text-white" aria-label={t('播放视频')}
      onClick={event=>{event.stopPropagation(); if (open) open(post, key, event.currentTarget); else window.open(post.sourceUrl || media.url,'_blank','noopener');}}>
      <span className="grid size-12 place-items-center rounded-full bg-black/75 shadow-lg"><Play className="size-6 fill-current"/></span>
    </button>
  </div>;
}

export function PostMedia({ post, detail = false, alignWithAvatarOnMobile = false, onOpen }: { post: Post; detail?: boolean; alignWithAvatarOnMobile?: boolean; onOpen: (index: number) => void }) {
  const items = post.podcast && !detail ? post.media.slice(0, 4) : post.media;
  if (items.length === 0) return null;
  const single = items.length === 1;
  const singleVideo = single && items[0]?.type === 'video';
  const videoWidthClass = alignWithAvatarOnMobile && !detail ? 'reader-list-video-player' : 'w-full';
  return <div className={`relative z-10 mt-3 grid overflow-hidden rounded-2xl border border-border bg-muted ${singleVideo ? `${videoWidthClass} grid-cols-1` : single ? 'w-fit max-w-full grid-cols-1 justify-items-start' : 'grid-cols-2'} ${detail ? 'max-w-2xl' : ''}`}>{items.map((media, index) => media.type === 'video' ? <InlinePostVideo key={`${media.type}-${index}-${media.url}`} media={media} post={post} index={index} detail={detail} single={single} className={`${single?'min-h-40':'aspect-square'} ${index > 1 ? 'border-t border-border' : ''} ${index % 2 === 1 ? 'border-l border-border' : ''}`}/> : <button data-post-swipe-ignore key={`${media.type}-${index}`} type="button" className={`block min-w-0 touch-manipulation cursor-zoom-in overflow-hidden ${index > 1 ? 'border-t border-border' : ''} ${index % 2 === 1 ? 'border-l border-border' : ''}`} aria-label={`${t('全屏查看图片')} ${index + 1}/${items.length}`} onClick={(event) => { event.stopPropagation();if(retryFailedImage(event.currentTarget.querySelector('img')))return;onOpen(index); }}><img src={media.url} alt="" loading="lazy" decoding="async" draggable={false} className={`${single ? `h-auto w-auto max-w-full object-contain ${detail ? 'max-h-[70vh]' : 'max-h-[420px] max-sm:max-h-[380px]'}` : 'aspect-square w-full object-cover'}`} onLoad={handleImageLoad} onError={handleImageError} /></button>)}</div>;
}

function PodcastShowNotes({ post, density, onOpen }: { post: Post; density: PostDensity; onOpen: (index: number) => void }) {
  let imageIndex = 0;
  return <div data-podcast-show-notes className="mt-4 grid gap-3">
    {post.podcast?.notes?.map((note, index) => {
      if (note.type === 'text') return <DensityText key={index} text={note.text} density={density} className="text-post-foreground" />;
      const i = imageIndex++;
      const image = post.media[i];
      if (!image) return null;
      return <button key={index} type="button" className="w-fit max-w-full overflow-hidden rounded-xl text-left" aria-label={note.alt || `${t('全屏查看节目配图')} ${i+1}`} onClick={event => {
        if (!retryFailedImage(event.currentTarget.querySelector('img'))) onOpen(i);
      }}><img src={image.url} alt={note.alt} loading="lazy" decoding="async" className="h-auto max-w-full" onLoad={handleImageLoad} onError={handleImageError}/></button>;
    })}
  </div>;
}

function ImageViewer({ post, initialIndex, onClose }: { post: Post; initialIndex: number; onClose: () => void }) {
  const imageUrls = useMemo(() => post.media.filter((item) => item.type === 'image').map((item) => item.url), [post.media]);
  const initialImageIndex = Math.max(0, post.media.slice(0, initialIndex + 1).filter((item) => item.type === 'image').length - 1);
  const viewerSurface = useRef<HTMLDivElement>(null);
  const track = useRef<HTMLDivElement>(null);
  const [index, setIndex] = useState(initialImageIndex);
  const indexRef = useRef(initialImageIndex);
  const [zoom, setZoom] = useState({ imageIndex: initialImageIndex, scale: 1, originX: 50, originY: 50, offsetX: 0, offsetY: 0 });
  const zoomRef = useRef(zoom);
  const pointerPan = useRef<{ pointerId: number; imageIndex: number; startX: number; startY: number; offsetX: number; offsetY: number } | null>(null);
  const lastTouchZoomAt = useRef(0);
  const onCloseRef = useRef(onClose);
  const closeState = useRef<'open' | 'animating' | 'closed'>('open');
  const closeTimer = useRef<number | null>(null);
  useEffect(() => { zoomRef.current = zoom; }, [zoom]);
  useEffect(() => { onCloseRef.current = onClose; }, [onClose]);
  const finishClose = useCallback(() => {
    if (closeState.current === 'closed') return;
    closeState.current = 'closed';
    if (closeTimer.current !== null) { window.clearTimeout(closeTimer.current);closeTimer.current=null; }
    onCloseRef.current();
  }, []);
  useEffect(() => () => { if(closeTimer.current!==null)window.clearTimeout(closeTimer.current); }, []);
  const toggleZoom = useCallback((imageIndex: number, clientX: number, clientY: number, image: HTMLElement) => {
    const rect = image.getBoundingClientRect();
    const originX = Math.max(0, Math.min(100, ((clientX - rect.left) / Math.max(1, rect.width)) * 100));
    const originY = Math.max(0, Math.min(100, ((clientY - rect.top) / Math.max(1, rect.height)) * 100));
    setZoom((current) => {
      const next = current.imageIndex === imageIndex && current.scale > 1
        ? { imageIndex, scale: 1, originX: 50, originY: 50, offsetX: 0, offsetY: 0 }
        : { imageIndex, scale: 2.5, originX, originY, offsetX: 0, offsetY: 0 };
      zoomRef.current = next;
      return next;
    });
  }, []);
  const moveZoomedImage = useCallback((imageIndex: number, image: HTMLElement, offsetX: number, offsetY: number) => {
    const current = zoomRef.current;
    if (current.imageIndex !== imageIndex || current.scale <= 1) return;
    const maxX = Math.max(24, image.offsetWidth * (current.scale - 1));
    const maxY = Math.max(24, image.offsetHeight * (current.scale - 1));
    const next = {
      ...current,
      offsetX: Math.max(-maxX, Math.min(maxX, offsetX)),
      offsetY: Math.max(-maxY, Math.min(maxY, offsetY)),
    };
    zoomRef.current = next;
    setZoom(next);
  }, []);
  const scrollToIndex = useCallback((next: number, behavior: ScrollBehavior = 'smooth') => {
    const bounded = Math.max(0, Math.min(imageUrls.length - 1, next));
    const surface = track.current;
    if (surface) surface.scrollTo({ left: surface.clientWidth * bounded, behavior });
    indexRef.current = bounded;
    setIndex(bounded);
  }, [imageUrls.length]);

  useLayoutEffect(() => {
    const surface = track.current;
    if (!surface) return;
    surface.scrollLeft = surface.clientWidth * initialImageIndex;
    indexRef.current = initialImageIndex;
    setIndex(initialImageIndex);
  }, [initialImageIndex]);

  useEffect(() => {
    const previousOverflow = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') finishClose();
      else if (event.key === 'ArrowLeft') scrollToIndex(indexRef.current - 1);
      else if (event.key === 'ArrowRight') scrollToIndex(indexRef.current + 1);
    };
    window.addEventListener('keydown', onKeyDown);
    return () => { window.removeEventListener('keydown', onKeyDown); document.body.style.overflow = previousOverflow; };
  }, [finishClose, scrollToIndex]);

  useEffect(() => {
    const surface = viewerSurface.current;
    if (!surface) return;
    let startX = 0; let startY = 0; let currentY = 0; let startedAt = 0;
    let lastTapAt = 0; let lastTapX = 0; let lastTapY = 0; let lastTapIndex = -1;
    let axis: 'pending' | 'horizontal' | 'vertical' | 'pinch' | 'pan' = 'pending';
    let pinch: { imageIndex: number; startDistance: number; startScale: number; originX: number; originY: number; offsetX: number; offsetY: number } | null = null;
    let pan: { imageIndex: number; image: HTMLElement; startX: number; startY: number; offsetX: number; offsetY: number; moved: boolean } | null = null;
    const distance = (first: Touch, second: Touch) => Math.hypot(second.clientX - first.clientX, second.clientY - first.clientY);
    const viewerImageAt = (clientX: number, clientY: number, fallback: EventTarget | null) => {
      const hit = document.elementFromPoint(clientX, clientY);
      return (hit instanceof Element ? hit.closest<HTMLElement>('[data-viewer-image-index]') : null)
        ?? (fallback instanceof Element ? fallback.closest<HTMLElement>('[data-viewer-image-index]') : null);
    };
    const restore = () => { surface.style.transition = 'transform 180ms ease-out, opacity 180ms ease-out'; surface.style.transform = ''; surface.style.opacity = ''; window.setTimeout(() => { surface.style.transition = ''; }, 190); };
    const onTouchStart = (event: TouchEvent) => {
      if (event.touches.length === 2) {
        event.preventDefault();
        const first = event.touches[0]; const second = event.touches[1];
        const midpointX = (first.clientX + second.clientX) / 2; const midpointY = (first.clientY + second.clientY) / 2;
        const image = viewerImageAt(midpointX, midpointY, event.target);
        if (!image) return;
        const imageIndex = Number(image.dataset.viewerImageIndex);
        const rect = image.getBoundingClientRect();
        const current = zoomRef.current.imageIndex === imageIndex ? zoomRef.current.scale : 1;
        pinch = {
          imageIndex,
          startDistance: Math.max(1, distance(first, second)),
          startScale: current,
          originX: Math.max(0, Math.min(100, ((midpointX - rect.left) / Math.max(1, rect.width)) * 100)),
          originY: Math.max(0, Math.min(100, ((midpointY - rect.top) / Math.max(1, rect.height)) * 100)),
          offsetX: zoomRef.current.imageIndex === imageIndex ? zoomRef.current.offsetX : 0,
          offsetY: zoomRef.current.imageIndex === imageIndex ? zoomRef.current.offsetY : 0,
        };
        axis = 'pinch';
        surface.style.transition = 'none'; surface.style.transform = ''; surface.style.opacity = '';
        return;
      }
      if (event.touches.length !== 1) return;
      startX = event.touches[0].clientX; startY = event.touches[0].clientY; currentY = 0; startedAt = performance.now(); axis = 'pending';
      if (zoomRef.current.scale > 1) {
        const image = viewerImageAt(startX, startY, event.target);
        if (!image) return;
        const imageIndex = Number(image.dataset.viewerImageIndex);
        if (zoomRef.current.imageIndex !== imageIndex) return;
        event.preventDefault();
        axis = 'pan';
        pan = { imageIndex, image, startX, startY, offsetX: zoomRef.current.offsetX, offsetY: zoomRef.current.offsetY, moved: false };
        image.style.transition = 'none';
        return;
      }
      surface.style.transition = 'none';
    };
    const onTouchMove = (event: TouchEvent) => {
      if (event.touches.length === 2 && pinch) {
        event.preventDefault();
        const scale = Math.max(1, Math.min(4, pinch.startScale * distance(event.touches[0], event.touches[1]) / pinch.startDistance));
        const next = { imageIndex: pinch.imageIndex, scale, originX: pinch.originX, originY: pinch.originY, offsetX: pinch.offsetX, offsetY: pinch.offsetY };
        zoomRef.current = next; setZoom(next);
        return;
      }
      if (event.touches.length !== 1) return;
      if (axis === 'pan' && pan) {
        event.preventDefault();
        const deltaX = event.touches[0].clientX - pan.startX; const deltaY = event.touches[0].clientY - pan.startY;
        if (Math.hypot(deltaX, deltaY) >= 4) pan.moved = true;
        moveZoomedImage(pan.imageIndex, pan.image, pan.offsetX + deltaX, pan.offsetY + deltaY);
        return;
      }
      const deltaX = event.touches[0].clientX - startX; const deltaY = event.touches[0].clientY - startY;
      if (axis === 'pending' && Math.max(Math.abs(deltaX), Math.abs(deltaY)) >= 10) axis = Math.abs(deltaY) > Math.abs(deltaX) * 1.15 ? 'vertical' : 'horizontal';
      if (axis !== 'vertical') return;
      event.preventDefault(); currentY = Math.max(0, deltaY);
      surface.style.transform = `translate3d(0, ${currentY}px, 0)`;
      surface.style.opacity = String(Math.max(0.35, 1 - currentY / Math.max(1, window.innerHeight * 0.9)));
    };
    const onTouchEnd = (event: TouchEvent) => {
      if (axis === 'pinch') {
        event.preventDefault();
        if (event.touches.length < 2) {
          const current = zoomRef.current;
          if (current.scale < 1.08) {
            const next = { imageIndex: current.imageIndex, scale: 1, originX: 50, originY: 50, offsetX: 0, offsetY: 0 };
            zoomRef.current = next; setZoom(next);
          }
          pinch = null;
        }
        return;
      }
      const touch = event.changedTouches[0];
      const image = touch ? viewerImageAt(touch.clientX, touch.clientY, event.target) : null;
      if ((axis === 'pending' || (axis === 'pan' && !pan?.moved)) && touch && image) {
        const imageIndex = Number(image.dataset.viewerImageIndex);
        const now = performance.now();
        const isDoubleTap = now - lastTapAt <= 320 && imageIndex === lastTapIndex && Math.hypot(touch.clientX - lastTapX, touch.clientY - lastTapY) <= 36;
        if (isDoubleTap) {
          event.preventDefault();
          lastTouchZoomAt.current = performance.now();
          toggleZoom(imageIndex, touch.clientX, touch.clientY, image);
          lastTapAt = 0;
        } else {
          lastTapAt = now; lastTapX = touch.clientX; lastTapY = touch.clientY; lastTapIndex = imageIndex;
        }
      }
      if (axis === 'pan') {
        if (pan?.image) pan.image.style.transition = '';
        pan = null;
        return;
      }
      if (axis === 'vertical') {
        const velocity = currentY / Math.max(1, performance.now() - startedAt);
        if (currentY >= 96 || (currentY >= 42 && velocity >= 0.5)) {
          if(closeState.current!=='open')return;
          closeState.current='animating';
          surface.style.transition = 'transform 200ms cubic-bezier(.22,1,.36,1), opacity 160ms ease-out'; surface.style.transform = 'translate3d(0, 100dvh, 0)'; surface.style.opacity = '0';
          closeTimer.current = window.setTimeout(finishClose, 200);
        } else restore();
      }
    };
    const onTouchCancel = () => { if (axis === 'vertical') restore(); };
    surface.addEventListener('touchstart', onTouchStart, { passive: false });
    surface.addEventListener('touchmove', onTouchMove, { passive: false });
    surface.addEventListener('touchend', onTouchEnd, { passive: false });
    surface.addEventListener('touchcancel', onTouchCancel, { passive: true });
    return () => { surface.removeEventListener('touchstart', onTouchStart); surface.removeEventListener('touchmove', onTouchMove); surface.removeEventListener('touchend', onTouchEnd); surface.removeEventListener('touchcancel', onTouchCancel); };
  }, [finishClose, moveZoomedImage, toggleZoom]);

  return <div ref={viewerSurface} className="fixed inset-0 z-[100] h-[100dvh] w-screen max-w-full overflow-hidden bg-black text-white" role="dialog" aria-modal="true" aria-label={t('图片查看器')}>
    <button type="button" className="absolute left-4 z-20 grid size-10 place-items-center rounded-full bg-black/55 transition hover:bg-white/15 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-white" style={{ top: 'max(1rem, env(safe-area-inset-top))' }} onClick={(event) => { event.stopPropagation(); finishClose(); }} aria-label={t('关闭图片')}><X className="size-6" /></button>
    {imageUrls.length > 1 && <div className="absolute left-1/2 z-20 -translate-x-1/2 rounded-full bg-black/55 px-3 py-1 text-sm tabular-nums" style={{ top: 'max(1.25rem, env(safe-area-inset-top))' }}>{index + 1} / {imageUrls.length}</div>}
    <div ref={track} className={`flex h-[100dvh] min-h-0 w-full snap-x snap-mandatory items-stretch overflow-x-auto overscroll-x-contain [scrollbar-width:none] [&::-webkit-scrollbar]:hidden ${zoom.scale > 1 ? 'touch-none overflow-x-hidden snap-none' : 'touch-pan-x'}`} onScroll={(event) => { const width=event.currentTarget.clientWidth;if(width){const next=Math.round(event.currentTarget.scrollLeft/width);indexRef.current=next;setIndex(next);setZoom((current)=>current.imageIndex===next?current:{imageIndex:next,scale:1,originX:50,originY:50,offsetX:0,offsetY:0}); } }}>
      {imageUrls.map((url, imageIndex) => <div key={url} className="grid h-full min-h-0 min-w-full snap-center place-items-center overflow-hidden px-2 py-16"><img data-viewer-image-index={imageIndex} src={url} alt={`${t('图片')} ${imageIndex + 1}/${imageUrls.length}`} draggable={false} className={`max-h-[calc(100dvh-8rem)] max-w-[calc(100vw-1rem)] select-none object-contain transition-transform duration-200 ease-out ${zoom.imageIndex === imageIndex && zoom.scale > 1 ? 'cursor-grab touch-none active:cursor-grabbing' : '[touch-action:pan-x]'}`} style={zoom.imageIndex === imageIndex && zoom.scale > 1 ? { transform: `translate3d(${zoom.offsetX}px, ${zoom.offsetY}px, 0) scale(${zoom.scale})`, transformOrigin: `${zoom.originX}% ${zoom.originY}%` } : undefined} onLoad={handleImageLoad} onError={handleImageError} onPointerDown={(event) => { if (event.pointerType === 'touch' || zoomRef.current.imageIndex !== imageIndex || zoomRef.current.scale <= 1) return; event.preventDefault(); event.currentTarget.setPointerCapture(event.pointerId); pointerPan.current = { pointerId: event.pointerId, imageIndex, startX: event.clientX, startY: event.clientY, offsetX: zoomRef.current.offsetX, offsetY: zoomRef.current.offsetY }; event.currentTarget.style.transition = 'none'; }} onPointerMove={(event) => { const pan = pointerPan.current; if (!pan || pan.pointerId !== event.pointerId) return; event.preventDefault(); moveZoomedImage(imageIndex, event.currentTarget, pan.offsetX + event.clientX - pan.startX, pan.offsetY + event.clientY - pan.startY); }} onPointerUp={(event) => { if (pointerPan.current?.pointerId !== event.pointerId) return; pointerPan.current = null; event.currentTarget.style.transition = ''; event.currentTarget.releasePointerCapture(event.pointerId); }} onPointerCancel={(event) => { if (pointerPan.current?.pointerId !== event.pointerId) return; pointerPan.current = null; event.currentTarget.style.transition = ''; }} onDoubleClick={(event) => { event.preventDefault(); event.stopPropagation(); if (performance.now() - lastTouchZoomAt.current > 500) toggleZoom(imageIndex, event.clientX, event.clientY, event.currentTarget); }} /></div>)}
    </div>
    {index > 0 && <button type="button" className="absolute left-3 top-1/2 hidden size-11 -translate-y-1/2 place-items-center rounded-full bg-black/55 hover:bg-white/15 md:grid" onClick={(event) => { event.stopPropagation(); scrollToIndex(index - 1); }} aria-label={t('上一张图片')}><ChevronLeft className="size-7" /></button>}
    {index < imageUrls.length - 1 && <button type="button" className="absolute right-3 top-1/2 hidden size-11 -translate-y-1/2 place-items-center rounded-full bg-black/55 hover:bg-white/15 md:grid" onClick={(event) => { event.stopPropagation(); scrollToIndex(index + 1); }} aria-label={t('下一张图片')}><ChevronRight className="size-7" /></button>}
  </div>;
}

function YouTubeLinkCard({ link, videoId, post, detail, shortLayout, durationSeconds, onOpen }: { link: PostLink; post: Post; videoId: string; detail: boolean; shortLayout?: Post['shortLayout']; durationSeconds?: number; onOpen?: (link: PostLink) => void }) {
  const title = link.title || t('YouTube 视频');
  return <div data-short-layout={shortLayout} className="overflow-hidden rounded-2xl border border-border bg-muted/45" onClick={(event) => event.stopPropagation()}>
    <YouTubePlayback videoId={videoId} post={post} title={title} url={link.url} detail={detail} shortLayout={shortLayout} posterUrl={link.imageUrl} durationSeconds={durationSeconds} />
    {onOpen && <a href={link.url} target="_blank" rel="noopener noreferrer" onClick={(event) => handleArticleLinkClick(event, link, () => onOpen(link))} className="flex min-w-0 items-center gap-2 bg-card px-3 py-2.5 text-left transition hover:bg-muted focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring">
      <span className="grid size-5 shrink-0 place-items-center rounded bg-red-600 text-[10px] font-bold text-white">▶</span>
      <span className="min-w-0 flex-1"><span className="block truncate font-medium text-foreground">{title}</span><span className="block truncate text-xs text-muted-foreground">YouTube</span></span>
      <ExternalLink className="size-4 shrink-0 text-muted-foreground" />
    </a>}
  </div>;
}

function XArticleLinkCard({ link, onOpen }: { link: PostLink; onOpen: (link: PostLink) => void }) {
  return <a href={link.url} target="_blank" rel="noopener noreferrer" onClick={(event) => handleArticleLinkClick(event, link, () => onOpen(link))} className="block min-w-0 overflow-hidden rounded-2xl border border-border bg-muted/45 text-left transition hover:bg-muted focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring">
    {link.imageUrl && <img src={link.imageUrl} alt="" loading="lazy" decoding="async" className="aspect-[5/2] w-full border-b border-border object-cover" onLoad={handleImageLoad} onError={handleImageError} />}
    <span className="block min-w-0 px-3 py-2.5">
      {link.title && <span className="block overflow-hidden text-base font-semibold leading-6 text-foreground [display:-webkit-box] [-webkit-box-orient:vertical] [-webkit-line-clamp:2]">{link.title}</span>}
      {link.description && <span className="mt-1 block overflow-hidden text-sm leading-5 text-muted-foreground [display:-webkit-box] [-webkit-box-orient:vertical] [-webkit-line-clamp:3]">{link.description}</span>}
      <span className="mt-1.5 flex min-w-0 items-center gap-1 text-xs text-muted-foreground"><ExternalLink className="size-3 shrink-0" /><span className="truncate">{link.displayUrl || link.domain}</span></span>
    </span>
  </a>;
}

function XBroadcastCard({ post }: { post: Post }) {
  const [broadcastUrl, setBroadcastUrl] = useState<string | null>(null);
  const embedRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const controller = new AbortController();
    fetch(`/api/posts/${post.id}/broadcast`, { signal: controller.signal })
      .then((response) => response.ok ? response.json() : null)
      .then((result: { broadcastUrl?: unknown } | null) => {
        if (typeof result?.broadcastUrl === 'string' && /^https:\/\/x\.com\/i\/broadcasts\/[A-Za-z0-9]+$/.test(result.broadcastUrl)) setBroadcastUrl(result.broadcastUrl);
      })
      .catch(() => {});
    return () => controller.abort();
  }, [post.id]);

  useEffect(() => {
    if (!broadcastUrl || !embedRef.current) return;
    const host = embedRef.current;
    const load = () => (window as Window & { twttr?: { widgets?: { load: (element: HTMLElement) => void } } }).twttr?.widgets?.load(host);
    let script = document.querySelector<HTMLScriptElement>('script[data-x-widgets]');
    if (!script) {
      script = document.createElement('script');
      script.src = 'https://platform.twitter.com/widgets.js';
      script.async = true;
      script.dataset.xWidgets = 'true';
      document.head.appendChild(script);
    }
    script.addEventListener('load', load);
    load();
    return () => script?.removeEventListener('load', load);
  }, [broadcastUrl]);

  if (!broadcastUrl || !post.sourceUrl) return null;
  return <div className="relative z-10 mt-3 max-w-2xl overflow-hidden rounded-2xl border border-border bg-muted/45" onClick={(event) => event.stopPropagation()}>
    <div ref={embedRef} className="px-2"><blockquote className="twitter-video" data-dnt="true"><a href={post.sourceUrl}>{t('X 视频回放')}</a></blockquote></div>
    <a href={broadcastUrl} target="_blank" rel="noopener noreferrer" className="flex items-center gap-1 border-t border-border px-3 py-2 text-xs text-muted-foreground hover:text-foreground"><ExternalLink className="size-3" />{t('在 X 打开回放')}</a>
  </div>;
}

export function PostLinks({ post, detail = false, alignWithAvatarOnMobile = false, expanded = false, onToggle, onOpenArticle }: { post: Post; detail?: boolean; alignWithAvatarOnMobile?: boolean; expanded?: boolean; onToggle?: () => void; onOpenArticle: (link: PostLink) => void }) {
  if (post.podcast) return <PodcastPlayback post={post}/>;
  if (isYouTubePost(post.xPostId)) {
    const videoId = post.xPostId.slice(youtubePostPrefix.length);
    const link: PostLink = {
      url: `https://www.youtube.com/watch?v=${videoId}`,
      domain: 'youtube.com',
      title: post.text.trim(),
      imageUrl: post.youtubePreview?.thumbnailUrl,
    };
    return <div className={`relative z-10 mt-3 ${detail ? 'max-w-2xl' : alignWithAvatarOnMobile ? 'reader-list-video-player' : ''}`}>
      <YouTubeLinkCard post={post} key={videoId} link={link} videoId={videoId} detail={detail} shortLayout={post.shortLayout} durationSeconds={post.youtubePreview?.durationSeconds} />
    </div>;
  }
  if (post.links.length === 0) return post.media.length === 0 && /https:\/\/t\.co\/[A-Za-z0-9]+/.test(post.text) ? <XBroadcastCard post={post} /> : null;
  const shown = detail || expanded ? post.links : post.links.slice(0, 2);
  return <div className={`relative z-10 mt-3 space-y-2 ${detail ? 'max-w-2xl' : ''}`}>
    {shown.map((link) => {
      const videoId = youtubeVideoId(link.url);
      return videoId ? <YouTubeLinkCard post={post} key={link.url} link={link} videoId={videoId} detail={detail} onOpen={onOpenArticle} /> : link.cardType === 'x_article' ? <XArticleLinkCard key={link.url} link={link} onOpen={onOpenArticle} /> : <a key={link.url} href={link.url} target="_blank" rel="noopener noreferrer" className="flex min-w-0 overflow-hidden rounded-2xl border border-border bg-muted/45 text-left transition hover:bg-muted focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring" onClick={(event) => handleArticleLinkClick(event, link, () => onOpenArticle(link))}>
        {link.imageUrl && <img src={link.imageUrl} alt="" loading="lazy" decoding="async" className="h-24 w-28 shrink-0 border-r border-border object-cover max-sm:h-20 max-sm:w-24" onLoad={handleImageLoad} onError={handleImageError} />}
        <span className="flex min-w-0 flex-1 flex-col justify-center px-3 py-2.5">
          {link.title && <span className="overflow-hidden font-medium leading-5 text-foreground [display:-webkit-box] [-webkit-box-orient:vertical] [-webkit-line-clamp:2]">{link.title}</span>}
          {link.description && <span className="mt-0.5 overflow-hidden text-xs leading-5 text-muted-foreground [display:-webkit-box] [-webkit-box-orient:vertical] [-webkit-line-clamp:2] max-sm:hidden">{link.description}</span>}
          <span className={`${link.title ? 'mt-1' : ''} flex min-w-0 items-center gap-1 text-xs text-muted-foreground`}><ExternalLink className="size-3 shrink-0" /><span className="truncate">{link.displayUrl || link.domain}</span></span>
        </span>
      </a>;
    })}
    {!detail && post.links.length > 2 && <button type="button" className="text-sm font-medium text-primary hover:underline" onClick={(event) => { event.stopPropagation(); onToggle?.(); }}>{expanded ? t('收起链接') : `${t('显示另外')} ${post.links.length - 2} ${t('个链接')}`}</button>}
  </div>;
}

export function QuotePostCard({ post, detail = false, density, showTranslations = false, translationReplacesOriginal = false, onOpenReference }: { post: Post; detail?: boolean; density: PostDensity; showTranslations?: boolean; translationReplacesOriginal?: boolean; onOpenReference?: (quote: QuotePost, parent: Post) => void }) {
  const quote=post.quote;if(!quote)return null;
  const densityClasses=postDensityClasses[density];
  const content=<>
    <span className="flex min-w-0 items-center gap-2">
      <span className="relative grid size-8 shrink-0 place-items-center overflow-hidden rounded-full bg-avatar text-[10px] font-semibold text-avatar-foreground">{quote.author.slice(0,2).toUpperCase()}{quote.avatarUrl&&<img src={quote.avatarUrl} alt="" loading="lazy" decoding="async" className="absolute inset-0 size-full object-cover" onLoad={handleImageLoad} onError={handleImageError}/>}</span>
      <span className="min-w-0 truncate font-semibold">{quote.author}</span>
      {quote.handle&&<span dir="ltr" className="min-w-0 truncate text-muted-foreground">{quote.handle}</span>}
      {quote.time&&<span className="ms-auto shrink-0 text-xs text-muted-foreground">{quote.time}</span>}
    </span>
    {translatedBody(quote.text, quote.translation, translationReplacesOriginal, showTranslations)&&<DensityText text={translatedBody(quote.text, quote.translation, translationReplacesOriginal, showTranslations)} density={density} className={translatedBodyClassName(quote.translation, translationReplacesOriginal, showTranslations, `${densityClasses.quoteBody} text-post-foreground`, densityClasses.translation)} clampClass={detail?'':'overflow-hidden [display:-webkit-box] [-webkit-box-orient:vertical] [-webkit-line-clamp:5]'} />}
    {quote.translation&&showTranslations&&!translationReplacesOriginal&&<div className={`${translationCardClasses} ${densityClasses.translation}`}><span className="font-medium">{t('{language}翻译：', { language: languageLabel(quote.translationTarget || 'zh') })}</span><DensityText text={quote.translation} density={density} className="" clampClass={detail?'':'overflow-hidden [display:-webkit-box] [-webkit-box-orient:vertical] [-webkit-line-clamp:5]'} /></div>}
    {quote.contentTruncated&&<span className="mt-1 text-xs text-muted-foreground">{t('原推正文已达到本地保存上限')}</span>}
    {quote.mediaUrls.length>0&&<span className={`mt-3 grid overflow-hidden rounded-xl border border-border bg-muted ${quote.mediaUrls.length===1?'grid-cols-1':'grid-cols-2'}`}>{quote.mediaUrls.map((url,index)=><img key={url} src={url} alt="" loading="lazy" decoding="async" className={`${quote.mediaUrls.length===1?'max-h-72 w-full object-contain':'aspect-square w-full object-cover'} ${index>1?'border-t border-border':''} ${index%2===1?'border-l border-border':''}`} onLoad={handleImageLoad} onError={handleImageError}/>)}</span>}
    {quote.links.length>0&&<span className="mt-2 flex flex-col gap-1 text-xs text-muted-foreground">{quote.links.map(link=><span key={link.url} className="break-all"><InlinePostText text={link.url} target={link}/></span>)}</span>}
  </>;
  const className=`relative z-10 mt-3 flex min-w-0 flex-col rounded-2xl border border-border bg-muted/30 p-3 text-sm transition ${quote.sourceUrl||onOpenReference?'hover:bg-muted':''} ${detail?'max-w-2xl':''}`;
  return <div className={className} onClick={onOpenReference?(event)=>{event.stopPropagation();onOpenReference(quote,post);}:undefined}>
    {content}
    {onOpenReference?<button type="button" className="mt-2 self-start text-xs text-primary hover:underline" onClick={event=>{event.stopPropagation();onOpenReference(quote,post);}} aria-label={quote.xPostId?t('在 Silk Reader 打开原推'):t('补齐并打开原推')}>{t('打开原推')}</button>:quote.sourceUrl?<a href={quote.sourceUrl} target="_blank" rel="noopener noreferrer" className="mt-2 self-start text-xs text-primary hover:underline" onClick={event=>event.stopPropagation()} aria-label={t('打开被引用的原推')}>{t('打开原推')}</a>:null}
  </div>;
}

function MissingRepostAction({ post, onOpenReference }: { post: Post; onOpenReference: (kind: 'repost', parent: Post) => void }) {
  // Keep the wrapper's text, links and media until the collector returns its original.
  if (!post.isRepost || post.repost || !/^\d{1,30}$/.test(post.xPostId)) return null;
  return <button type="button" data-post-swipe-ignore className="relative z-10 mt-2 block text-xs text-primary hover:underline"
    onClick={event => { event.stopPropagation(); onOpenReference('repost', post); }}>{t('补齐并打开原推')}</button>;
}

function RepostPostCard({continuation,post,density,translationReplacesOriginal=false,showTranslations=true,detail=false,bodyPreview,onOpenReference,onOpenArticle}:{continuation?:ReactNode;post:Post;density:PostDensity;translationReplacesOriginal?:boolean;showTranslations?:boolean;detail?:boolean;bodyPreview?:{expanded:boolean;onToggle:()=>void};onOpenReference:(original:QuotePost,parent:Post)=>void;onOpenArticle:(link:PostLink)=>void}) {
  const original=post.repost;if(!original)return null;
  const openOriginal=(event:React.MouseEvent)=>{
    event.stopPropagation();
    onOpenReference(original,post);
  };
  return <div data-repost-original onClick={event=>{
    event.stopPropagation();
    const control=(event.target as Element).closest('button,a,[role="button"],[data-post-swipe-ignore]');
    if((control&&event.currentTarget.contains(control))||window.getSelection()?.isCollapsed===false)return;
    onOpenReference(original,post);
  }} className={`relative z-10 mt-3 cursor-pointer rounded-2xl border border-border bg-muted/30 p-3 hover:bg-muted ${detail?'max-w-2xl':''}`}>
    <div className="mb-2 flex items-center gap-1.5 text-xs text-muted-foreground"><Repeat2 className="size-3.5" />{post.author} {t('已转帖 · 原帖')}</div>
    <button type="button" className="flex w-full min-w-0 items-center gap-2 text-left hover:underline" onClick={openOriginal} aria-label={t('在 Silk Reader 打开转帖原帖')}>
      <span className="relative grid size-8 shrink-0 place-items-center overflow-hidden rounded-full bg-avatar text-[10px] font-semibold text-avatar-foreground">{original.author.slice(0,2).toUpperCase()}{original.avatarUrl&&<img src={original.avatarUrl} alt="" loading="lazy" decoding="async" className="absolute inset-0 size-full object-cover" onLoad={handleImageLoad} onError={handleImageError}/>}</span>
      <span className="min-w-0 truncate font-semibold">{original.author}</span><span dir="ltr" className="min-w-0 truncate text-muted-foreground">{original.handle}</span>{original.time&&<span className="ms-auto shrink-0 text-xs text-muted-foreground">{original.time}</span>}
    </button>
    {!detail&&bodyPreview?<CollapsiblePostBody text={translatedBody(original.text, post.translation, translationReplacesOriginal, showTranslations)} continuation={continuation} density={density} className={translatedBodyClassName(post.translation, translationReplacesOriginal, showTranslations, `${postDensityClasses[density].body} text-post-foreground`, postDensityClasses[density].translation)} expanded={bodyPreview.expanded} onToggle={bodyPreview.onToggle}/>:<DensityText text={translatedBody(original.text, post.translation, translationReplacesOriginal, showTranslations)} density={density} className={translatedBodyClassName(post.translation, translationReplacesOriginal, showTranslations, `${postDensityClasses[density].body} text-post-foreground`, postDensityClasses[density].translation)} />}
    {original.contentTruncated&&<p className="mt-1 text-xs text-muted-foreground">{t('原帖正文已达到本地保存上限')}</p>}
    {original.mediaUrls.length>0&&<div className={`mt-3 grid overflow-hidden rounded-xl border border-border bg-muted ${original.mediaUrls.length===1?'grid-cols-1':'grid-cols-2'}`}>{original.mediaUrls.map((url,index)=><img key={url} src={url} alt="" loading="lazy" decoding="async" className={original.mediaUrls.length===1?'max-h-72 w-full object-contain':'aspect-square w-full object-cover'} onLoad={handleImageLoad} onError={handleImageError}/>)}</div>}
    <PostLinks post={{...post,links:original.links}} detail={detail} onOpenArticle={onOpenArticle}/>
    <button type="button" className="mt-2 block text-xs text-primary hover:underline" onClick={openOriginal} aria-label={original.xPostId?t('在 Silk Reader 打开原推'):t('补齐并打开原推')}>{t('打开原推')}</button>
  </div>;
}

function isCommentedRepost(post:Post) {
  return Boolean(post.repost?.xPostId&&post.replyToXPostId===post.repost.xPostId);
}

function sharePostData(post: Post): SharePostData {
  const repost = post.repost && !isCommentedRepost(post) ? post.repost : null;
  const xPostId = repost?.xPostId || post.xPostId;
  return {
    text: repost?.text || post.text,
    sourceUrl: repost?.sourceUrl || post.sourceUrl || (/^[0-9]+$/.test(xPostId) ? `https://x.com/i/web/status/${xPostId}` : undefined),
    serverUrl: (/^[0-9]+$/.test(post.xPostId)||podcastIdFromKey(post.xPostId)) ? `${window.location.origin}/posts/${post.xPostId}` : window.location.origin,
    imageUrls: repost ? repost.mediaUrls : post.media.filter((item) => item.type === 'image').map((item) => item.url),
  };
}

function ReplyParentCard({ continuationFor, post, density, showTranslations = false, translationReplacesOriginal = false, onOpen, onOpenImage, onOpenArticle }: { continuationFor?:(post:Post)=>ReactNode; post: Post; density: PostDensity; showTranslations?: boolean; translationReplacesOriginal?: boolean; onOpen: (post:Post)=>void; onOpenImage:(post:Post,index:number)=>void; onOpenArticle:(link:PostLink)=>void }) {
  const parent=post.replyParent;
  if(!post.replyToXPostId)return null;
  if(!parent&&isCommentedRepost(post)&&post.repost)return <section className="relative z-10 mt-3 border-s-2 border-border ps-3" aria-label={t('回复的原帖')}><div className="min-w-0 rounded-xl bg-muted/30 p-3"><div className="flex min-w-0 items-center gap-2 text-sm"><span className="truncate font-semibold">{post.repost.author}</span><span className="truncate text-muted-foreground">{post.repost.handle}</span><span className="ms-auto shrink-0 text-xs text-muted-foreground">{post.repost.time}</span></div><DensityText text={post.repost.text} density={density} className={`${postDensityClasses[density].quoteBody} text-post-foreground`} clampClass="overflow-hidden [display:-webkit-box] [-webkit-box-orient:vertical] [-webkit-line-clamp:6]" /></div></section>;
  if(!parent)return <div className="relative z-10 mt-3 rounded-xl border border-dashed border-border px-3 py-2 text-xs text-muted-foreground">{t('原帖尚未获取')}</div>;
  const densityClasses=postDensityClasses[density];
  return <section className="relative z-10 mt-3 border-s-2 border-border ps-3" aria-label={t('回复的原帖')}>
    <div className="block w-full rounded-xl text-left transition hover:bg-muted/55 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring" onClick={(event)=>{event.stopPropagation();onOpen(parent);}}>
      <button type="button" className="flex w-full min-w-0 items-center gap-2 text-left" aria-label={t('打开回复的原帖')} onClick={event=>{event.stopPropagation();onOpen(parent);}}><Avatar post={parent}/><span className="min-w-0 truncate font-semibold">{parent.author}</span><span dir="ltr" className="min-w-0 truncate text-sm text-muted-foreground">{parent.handle}</span><span className="ms-auto shrink-0 text-xs text-muted-foreground">{parent.time}</span></button>
      <DensityText text={translatedBody(parent.text, parent.translation, translationReplacesOriginal, showTranslations)} density={density} className={translatedBodyClassName(parent.translation, translationReplacesOriginal, showTranslations, `${densityClasses.quoteBody} text-post-foreground`, densityClasses.translation)} clampClass="overflow-hidden [display:-webkit-box] [-webkit-box-orient:vertical] [-webkit-line-clamp:6]" />
      {parent.translation?.trim() && showTranslations && !translationReplacesOriginal && <div className={`${translationCardClasses} ${densityClasses.translation}`}><span className="font-medium">{t('{language}翻译：', { language: languageLabel(parent.translationTarget || 'zh') })}</span><DensityText text={parent.translation} density={density} className="" clampClass="overflow-hidden [display:-webkit-box] [-webkit-box-orient:vertical] [-webkit-line-clamp:6]" /></div>}
      {continuationFor?.(parent)}
    </div>
    <PostLinks post={parent} onOpenArticle={onOpenArticle}/>
    <PostMedia post={parent} onOpen={(index)=>onOpenImage(parent,index)}/>
  </section>;
}

function PostSourceLink({href}:{href?:string}) {
  if(!href||!isHttpUrl(href))return null;
  const youtube=/^https:\/\/www\.youtube\.com\/watch\?v=[\w-]{11}$/.test(href);
  const podcast=/^https:\/\/www\.xiaoyuzhoufm\.com\/episode\/[a-f0-9]{24}$/.test(href);
  if(!youtube&&!podcast&&!isXSourceUrl(href))return null;
  return <a href={href} target="_blank" rel="noopener noreferrer" aria-label={podcast?t('在小宇宙打开'):youtube?t('在 YouTube 观看'):t('跳转到 X 原帖')} title={podcast?t('在小宇宙打开'):youtube?t('在 YouTube 观看'):t('在 X 打开')} className="inline-flex size-9 shrink-0 items-center justify-center rounded-full text-muted-foreground transition hover:bg-muted hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring">
    <ExternalLink className="size-4" aria-hidden="true" />
  </a>;
}

function ListPostDetailButton({onOpen,compact=false}:{onOpen:()=>void;compact?:boolean}) {
  return <button type="button" data-post-swipe-ignore data-list-post-detail aria-label={t('查看详情')} title={t('查看详情')} className={`relative z-10 inline-flex shrink-0 items-center justify-center rounded-full text-muted-foreground transition hover:bg-muted hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring ${compact?'p-[0.35rem]':'p-2'}`} onClick={(event)=>{event.stopPropagation();onOpen();}}>
    <PanelTopOpen className="size-4" aria-hidden="true" />
  </button>;
}

function PostThread({ continuationFor, posts, density, showTranslations, translationReplacesOriginal, onOpenImage, onOpenReference, onOpenArticle }: { continuationFor:(post:Post)=>ReactNode; posts: Post[]; density: PostDensity; showTranslations: boolean; translationReplacesOriginal: boolean; onOpenImage: (post:Post,index:number)=>void; onOpenReference:(quote:QuotePost|'repost',parent:Post)=>void; onOpenArticle:(link:PostLink)=>void }) {
  if(posts.length===0)return null;const densityClasses=postDensityClasses[density];
  return <section className="mt-6 border-t border-border" aria-label={`${t('作者后续')} ${posts.length} ${t('条')}`}>
    {posts.map((post,index)=><article key={post.id} className="relative flex gap-3.5 py-5">
      <div className="relative shrink-0">{index<posts.length-1&&<span className="absolute left-1/2 top-10 -bottom-5 w-px -translate-x-1/2 bg-border"/>}<Avatar post={post}/></div>
      <div className="min-w-0 flex-1">
        <div className="flex min-w-0 items-center gap-2 text-sm"><span className="truncate font-semibold">{post.author}</span><span dir="ltr" className="truncate text-muted-foreground">{post.handle}</span><span className="ms-auto shrink-0 text-muted-foreground">{post.time}</span></div>
        {post.isRecommended === true && <div className="mt-2"><RecommendationBadge isRecommended={post.isRecommended} /></div>}
        <DensityText text={translatedBody(post.text, post.translation, translationReplacesOriginal, showTranslations)} density={density} className={translatedBodyClassName(post.translation, translationReplacesOriginal, showTranslations, `${densityClasses.body} text-post-foreground`, postDensityClasses[density].translation)} />
        {translationReplacesOriginal&&post.translationCursor&&continuationFor(post)}
        {post.contentTruncated&&<p className="mt-2 text-xs text-muted-foreground">{t('本段正文在保存时超出本地上限，已保留可用部分')}</p>}
        <MissingRepostAction post={post} onOpenReference={onOpenReference} />
        <PostLinks post={post} detail onOpenArticle={onOpenArticle}/>
        <QuotePostCard showTranslations={showTranslations} translationReplacesOriginal={translationReplacesOriginal} post={post} detail density={density} onOpenReference={onOpenReference}/>
        <PostMedia post={post} detail onOpen={(mediaIndex)=>onOpenImage(post,mediaIndex)}/>
        {post.translation&&showTranslations&&!translationReplacesOriginal&&<div className={`${translationCardClasses} ${densityClasses.translation}`}><span className="font-medium">{t('{language}翻译：', { language: languageLabel(post.translationTarget || 'zh') })}</span><InlinePostText text={post.translation} />{post.translationCursor&&<div>{continuationFor(post)}</div>}</div>}
        <PostSourceLink href={post.sourceUrl} />
      </div>
    </article>)}
  </section>;
}

function positionPostSwipeLabel(shell: HTMLElement) {
  const bounds = shell.getBoundingClientRect();
  const document = shell.ownerDocument;
  const viewport = document.defaultView?.visualViewport;
  const viewportTop = viewport?.offsetTop ?? 0;
  const viewportBottom = viewportTop + (viewport?.height ?? document.documentElement.clientHeight);
  const toolbar = document.querySelector('[data-timeline-toolbar]')?.getBoundingClientRect();
  const navigation = document.querySelector('[data-reader-mobile-nav]')?.getBoundingClientRect();
  const top = Math.max(bounds.top, viewportTop, toolbar?.bottom ?? 0);
  const bottom = Math.min(bounds.bottom, viewportBottom, navigation?.height ? navigation.top : viewportBottom);
  const center = bottom > top ? (top + bottom) / 2 - bounds.top : bounds.height / 2;
  shell.style.setProperty('--post-swipe-label-y', `${center}px`);
}

function SwipeablePost({ post, removeOnRead, pending = false, swipeDisabled = false, progressRow = false, className, onAction, onSelect, children }: { post: Post; removeOnRead: boolean; pending?: boolean; swipeDisabled?: boolean; progressRow?: boolean; className: string; onAction: (post: Post, action: PostSwipeAction) => Promise<boolean>; onSelect: (post: Post, event: ReactMouseEvent<HTMLElement>) => void; children: ReactNode }) {
  const shellRef = useRef<HTMLDivElement>(null);
  const surfaceRef = useRef<HTMLElement>(null);
  const actionRef = useRef(onAction);
  actionRef.current = onAction;
  const postRef = useRef(post);
  const removeOnReadRef = useRef(removeOnRead);
  postRef.current = post;
  removeOnReadRef.current = removeOnRead;

  useEffect(() => {
    const shell = shellRef.current;
    const surface = surfaceRef.current;
    if (!shell || !surface || swipeDisabled) return;
    let startX = 0; let startY = 0; let currentX = 0; let startedAt = 0; let swipePost = postRef.current;
    let axis: 'pending' | 'horizontal' | 'vertical' = 'pending';
    let tracking = false; let busy = false; let disposed = false; let suppressClicksUntil = 0;
    const timers = new Set<number>();
    const later = (callback: () => void, delay: number) => { const timer=window.setTimeout(()=>{timers.delete(timer);callback();},delay);timers.add(timer);return timer; };
    const clearDirection = () => { delete shell.dataset.swipeDirection; delete shell.dataset.swipeArmed; shell.style.removeProperty('--post-swipe-label-y'); };
    const resetSurface = (animated = true) => {
      surface.style.transition = animated ? 'transform 260ms cubic-bezier(.2,.8,.2,1)' : 'none';
      surface.style.transform = 'translate3d(0,0,0)';
      if (animated) later(() => { surface.style.transition=''; surface.style.willChange=''; clearDirection(); busy=false; }, 270);
      else { surface.style.transition='';surface.style.willChange='';clearDirection();busy=false; }
    };
    const onTouchStart = (event: TouchEvent) => {
      if (busy || event.touches.length !== 1 || (event.target instanceof Element && event.target.closest('[data-post-swipe-ignore]'))) return;
      const touch=event.touches[0];startX=touch.clientX;startY=touch.clientY;currentX=0;startedAt=performance.now();axis='pending';tracking=true;swipePost=postRef.current;
      surface.style.transition='none';surface.style.willChange='transform';
    };
    const onTouchMove = (event: TouchEvent) => {
      if (!tracking || event.touches.length !== 1) return;
      const deltaX=event.touches[0].clientX-startX;const deltaY=event.touches[0].clientY-startY;
      if(axis==='pending'&&Math.max(Math.abs(deltaX),Math.abs(deltaY))>=9)axis=Math.abs(deltaX)>Math.abs(deltaY)*1.15?'horizontal':'vertical';
      if(axis!=='horizontal')return;
      event.preventDefault();
      const limit=Math.max(96,shell.clientWidth*.62);currentX=Math.max(-limit,Math.min(0,deltaX));
      const threshold=Math.min(88,shell.clientWidth*.24);
      if(currentX<0) {
        if(!shell.dataset.swipeDirection) positionPostSwipeLabel(shell);
        shell.dataset.swipeDirection='left';
      } else delete shell.dataset.swipeDirection;
      shell.dataset.swipeArmed=String(-currentX>=threshold);
      surface.style.transform=`translate3d(${currentX}px,0,0)`;
    };
    const finish = (cancelled = false) => {
      if(!tracking)return;tracking=false;
      if(axis!=='horizontal'){resetSurface(false);return;}
      const elapsed=Math.max(1,performance.now()-startedAt);const velocity=Math.abs(currentX)/elapsed;const threshold=Math.min(88,shell.clientWidth*.24);
      const committed=!cancelled&&currentX<0&&(-currentX>=threshold||(-currentX>=42&&velocity>=.55));
      if(!committed){resetSurface();return;}
      busy=true;suppressClicksUntil=performance.now()+700;
      const action:PostSwipeAction='toggle-read';
      const reveal=-Math.min(116,shell.clientWidth*.3);
      surface.style.transition='transform 130ms cubic-bezier(.2,.8,.2,1)';surface.style.transform=`translate3d(${reveal}px,0,0)`;
      void actionRef.current(swipePost,action);
      later(()=>{if(!disposed)resetSurface();},150);
    };
    const onClickCapture = (event: MouseEvent) => { if(performance.now()<suppressClicksUntil){event.preventDefault();event.stopPropagation();} };
    shell.addEventListener('touchstart',onTouchStart,{passive:true});
    shell.addEventListener('touchmove',onTouchMove,{passive:false});
    const onTouchEnd = () => finish(false);
    const onTouchCancel = () => finish(true);
    shell.addEventListener('touchend',onTouchEnd,{passive:true});
    shell.addEventListener('touchcancel',onTouchCancel,{passive:true});
    shell.addEventListener('click',onClickCapture,true);
    return()=>{
      disposed=true;timers.forEach((timer)=>window.clearTimeout(timer));
      surface.style.transition='';surface.style.transform='';surface.style.opacity='';surface.style.willChange='';
      shell.style.transition='';shell.style.height='';shell.style.opacity='';shell.style.overflow='';shell.style.borderColor='';clearDirection();
      shell.removeEventListener('touchstart',onTouchStart);shell.removeEventListener('touchmove',onTouchMove);shell.removeEventListener('touchend',onTouchEnd);shell.removeEventListener('touchcancel',onTouchCancel);shell.removeEventListener('click',onClickCapture,true);
    };
  }, [post.id, swipeDisabled]);

  return <div ref={shellRef} data-post-swipe={swipeDisabled ? undefined : ''} data-post-swipe-disabled={swipeDisabled ? 'true' : undefined} className="relative overflow-hidden border-b border-border [touch-action:pan-y]">
    {!swipeDisabled&&<div className="pointer-events-none absolute inset-0" aria-hidden="true">
      <div className="post-swipe-action post-swipe-action-read absolute inset-0 bg-primary"><div className="post-swipe-label absolute right-0 flex items-center gap-2 whitespace-nowrap px-6 font-medium text-primary-foreground"><span>{post.unread?t('已读'):t('未读')}</span>{pending?<LoaderCircle className="size-5 animate-spin"/>:post.unread?<Check className="size-5"/>:<RotateCcw className="size-5"/>}</div></div>
    </div>}
    <article ref={surfaceRef} data-timeline-key={post.xPostId} data-post-id={post.id} data-topic-progress-post={progressRow ? post.id : undefined} data-unread={post.unread ? 'true' : 'false'} className={`${className} relative z-[1] bg-card`} onClick={(event) => onSelect(post,event)}>
      {children}
    </article>
  </div>;
}

function SwipeableGroup({ unread, removeOnRead, pending = false, swipeDisabled = false, className = 'border-b border-border', surfaceClassName = '', onAction, children }: { unread: boolean; removeOnRead: boolean; pending?: boolean; swipeDisabled?: boolean; className?: string; surfaceClassName?: string; onAction: (isRead: boolean, contextPostId?: string) => Promise<boolean>; children: ReactNode }) {
  const shellRef = useRef<HTMLDivElement>(null);
  const surfaceRef = useRef<HTMLDivElement>(null);
  const unreadRef = useRef(unread);
  unreadRef.current = unread;
  const removeOnReadRef = useRef(removeOnRead);
  const onActionRef = useRef(onAction);
  removeOnReadRef.current = removeOnRead;
  onActionRef.current = onAction;

  useEffect(() => {
    const shell = shellRef.current;
    const surface = surfaceRef.current;
    if (!shell || !surface || swipeDisabled) return;
    let startX = 0; let startY = 0; let currentX = 0; let startedAt = 0; let swipeIsRead = unreadRef.current; let contextPostId: string | undefined;
    let axis: 'pending' | 'horizontal' | 'vertical' = 'pending';
    let tracking = false; let busy = false; let disposed = false; let suppressClicksUntil = 0;
    const timers = new Set<number>();
    const later = (callback: () => void, delay: number) => { const timer=window.setTimeout(()=>{timers.delete(timer);callback();},delay);timers.add(timer);return timer; };
    const clearDirection = () => { delete shell.dataset.swipeDirection; delete shell.dataset.swipeArmed; shell.style.removeProperty('--post-swipe-label-y'); };
    const resetSurface = (animated = true) => {
      surface.style.transition = animated ? 'transform 260ms cubic-bezier(.2,.8,.2,1)' : 'none';
      surface.style.transform = 'translate3d(0,0,0)';
      if (animated) later(() => { surface.style.transition=''; surface.style.willChange=''; clearDirection(); busy=false; }, 270);
      else { surface.style.transition='';surface.style.willChange='';clearDirection();busy=false; }
    };
    const onTouchStart = (event: TouchEvent) => {
      const target=event.target instanceof Element?event.target:null;
      if (busy || event.touches.length !== 1 || target?.closest('[data-post-swipe-ignore]')) return;
      const contextPost=target?.closest<HTMLElement>('[data-swipe-context-post]');
      if(contextPost?.dataset.unread==='false')return;
      const touch=event.touches[0];startX=touch.clientX;startY=touch.clientY;currentX=0;startedAt=performance.now();axis='pending';tracking=true;
      contextPostId=contextPost?.dataset.swipeContextPost;
      swipeIsRead=Boolean(contextPostId)||unreadRef.current;
      surface.style.transition='none';surface.style.willChange='transform';
    };
    const onTouchMove = (event: TouchEvent) => {
      if (!tracking || event.touches.length !== 1) return;
      const deltaX=event.touches[0].clientX-startX;const deltaY=event.touches[0].clientY-startY;
      if(axis==='pending'&&Math.max(Math.abs(deltaX),Math.abs(deltaY))>=9)axis=Math.abs(deltaX)>Math.abs(deltaY)*1.15?'horizontal':'vertical';
      if(axis!=='horizontal')return;
      event.preventDefault();
      const limit=Math.max(96,shell.clientWidth*.62);currentX=Math.max(-limit,Math.min(0,deltaX));
      const threshold=Math.min(88,shell.clientWidth*.24);
      if(currentX<0) {
        if(!shell.dataset.swipeDirection) positionPostSwipeLabel(shell);
        shell.dataset.swipeDirection='left';
      } else delete shell.dataset.swipeDirection;
      shell.dataset.swipeArmed=String(-currentX>=threshold);
      surface.style.transform=`translate3d(${currentX}px,0,0)`;
    };
    const finish = (cancelled = false) => {
      if(!tracking)return;tracking=false;
      if(axis!=='horizontal'){resetSurface(false);return;}
      const elapsed=Math.max(1,performance.now()-startedAt);const velocity=Math.abs(currentX)/elapsed;const threshold=Math.min(88,shell.clientWidth*.24);
      const committed=!cancelled&&currentX<0&&(-currentX>=threshold||(-currentX>=42&&velocity>=.55));
      if(!committed){resetSurface();return;}
      busy=true;suppressClicksUntil=performance.now()+700;
      const reveal=-Math.min(116,shell.clientWidth*.3);
      surface.style.transition='transform 130ms cubic-bezier(.2,.8,.2,1)';surface.style.transform=`translate3d(${reveal}px,0,0)`;
      void onActionRef.current(swipeIsRead,contextPostId);
      later(()=>{if(!disposed)resetSurface();},150);
    };
    const onClickCapture = (event: MouseEvent) => { if(performance.now()<suppressClicksUntil){event.preventDefault();event.stopPropagation();} };
    shell.addEventListener('touchstart',onTouchStart,{passive:true});
    shell.addEventListener('touchmove',onTouchMove,{passive:false});
    const onTouchEnd = () => finish(false);
    const onTouchCancel = () => finish(true);
    shell.addEventListener('touchend',onTouchEnd,{passive:true});
    shell.addEventListener('touchcancel',onTouchCancel,{passive:true});
    shell.addEventListener('click',onClickCapture,true);
    return()=>{
      disposed=true;timers.forEach((timer)=>window.clearTimeout(timer));
      surface.style.transition='';surface.style.transform='';surface.style.opacity='';surface.style.willChange='';
      shell.style.transition='';shell.style.height='';shell.style.opacity='';shell.style.overflow='';shell.style.borderColor='';clearDirection();
      shell.removeEventListener('touchstart',onTouchStart);shell.removeEventListener('touchmove',onTouchMove);shell.removeEventListener('touchend',onTouchEnd);shell.removeEventListener('touchcancel',onTouchCancel);shell.removeEventListener('click',onClickCapture,true);
    };
  }, [swipeDisabled]);

  return <div ref={shellRef} data-post-swipe={swipeDisabled ? undefined : ''} data-post-swipe-disabled={swipeDisabled ? 'true' : undefined} data-aggregate-group="" className={`relative overflow-hidden [touch-action:pan-y] ${className}`}>
    {!swipeDisabled&&<div className="pointer-events-none absolute inset-0" aria-hidden="true">
      <div className="post-swipe-action post-swipe-action-read absolute inset-0 bg-primary"><div className="post-swipe-label absolute right-0 flex items-center gap-2 whitespace-nowrap px-6 font-medium text-primary-foreground"><span>{unread?t('已读'):t('未读')}</span>{pending?<LoaderCircle className="size-5 animate-spin"/>:unread?<Check className="size-5"/>:<RotateCcw className="size-5"/>}</div></div>
    </div>}
    <div ref={surfaceRef} className={`relative z-[1] bg-card ${surfaceClassName}`}>
      {children}
    </div>
  </div>;
}

function QualityRangeSlider({ value, accent, onChange }: { value: [number,number]; accent:string; onChange: (value:[number,number])=>void }) {
  const [minimum,maximum]=value;
  const variables={ '--quality-start':`${minimum*10}%`, '--quality-end':`${maximum*10}%`, '--quality-accent':accent, '--quality-track':`color-mix(in srgb, ${accent} 15%, transparent)` } as CSSProperties;
  return <div>
    <div className="mb-2 flex items-center justify-between gap-3"><span className="text-sm font-semibold" style={{color:accent}}>{t('质量区间')}</span><span className="rounded-full px-2.5 py-0.5 text-sm font-bold shadow-sm" style={{color:accent,backgroundColor:`color-mix(in srgb, ${accent} 10%, var(--card))`}}>{minimum}–{maximum}</span></div>
    <div className="quality-range quality-range--glow" style={variables}>
      <div className="quality-range-track"><div className="quality-range-active" /></div>
      <input className="quality-range-input" type="range" min="0" max="10" step="1" value={minimum} aria-label={t('质量最低分')} onChange={(event)=>onChange([Math.min(Number(event.target.value),maximum),maximum])} />
      <input className="quality-range-input" type="range" min="0" max="10" step="1" value={maximum} aria-label={t('质量最高分')} onChange={(event)=>onChange([minimum,Math.max(Number(event.target.value),minimum)])} />
    </div>
    <div className="quality-scale mt-1.5 text-[10px]" style={{color:accent}}><div className="relative h-4">{[0,5,10].map((score)=><span key={score} className="absolute -translate-x-1/2" style={{left:`${score*10}%`}}>{score}</span>)}</div></div>
  </div>;
}

function QualityHistogram({ counts, range, accent, loading, unscored }: { counts:number[]; range:[number,number]; accent:string; loading:boolean; unscored:number }) {
  const maximumCount=Math.max(0,...counts);
  const scaleMaximum=Math.max(1,maximumCount);
  const active=(score:number)=>score>=range[0]&&score<=range[1];
  const tone=(score:number,strong=true)=>active(score)?accent:`color-mix(in srgb, ${accent} ${strong?22:12}%, transparent)`;
  const height=(count:number)=>Math.max(count?3:2,count/scaleMaximum*46);
  return <div className="mb-4" aria-label={t('每个质量分值的帖子数量')}>
    <div className="mb-1.5 flex items-center justify-between gap-2 text-xs text-muted-foreground"><span>{t('分值分布 · 峰值')} {maximumCount.toLocaleString(locale())}</span><span>{loading?t('正在刷新…'):`${t('未评分')} ${unscored}`}</span></div>
    <div className="quality-scale" aria-busy={loading}>
      <div className="relative h-14 border-b border-border/70">{counts.map((count,score)=><div key={score} className="quality-histogram-bar rounded-t-sm transition-[height,opacity]" title={`${score} ${t('分：')}${count} ${t('条')}`} style={{left:`${score*10}%`,height:`${height(count)}px`,backgroundColor:tone(score),opacity:loading?.55:1}}/>)}</div>
      <div className="relative mt-1 h-3 text-[9px] leading-none text-muted-foreground">{counts.map((_,score)=><span key={score} className="absolute -translate-x-1/2" style={{left:`${score*10}%`}}>{score}</span>)}</div>
    </div>
  </div>;
}

function viewFromPath(pathname: string): View {
  if (pathname === '/runs') return 'runs';
  if (pathname === '/settings') return 'settings';
  return 'timeline';
}

const viewPath: Record<View, string> = { timeline: '/', runs: '/runs', settings: '/settings' };
const detailPageIdFromLocation = () => {
  const id=window.location.pathname.match(/^\/posts\/(\d{1,30}|yt:[\w-]{11}|xyz:[a-f0-9]{24})\/?$/)?.[1];
  return id??null;
};
const postIdFromLocation = () => { const pageId=detailPageIdFromLocation();if(pageId)return pageId;const value=new URLSearchParams(window.location.search).get('post');return value&&(/^\d{1,30}$/.test(value)||isYouTubePost(value)||podcastIdFromKey(value))?value:null; };
const authorIdFromLocation = () => {
  const id=new URLSearchParams(window.location.search).get('userId');
  return id && /^[1-9]\d{0,24}$/.test(id) ? id : undefined;
};
const authorHandleFromLocation = () => { const value=new URLSearchParams(window.location.search).get('author')?.trim()||'';return podcastIdFromKey(value)||youtubeAuthorRef(value)||/^@?[A-Za-z0-9_]{1,32}$/.test(value)?value:null; };

export default function Home() {
  const [initialTimelineMode] = useState(readTimelineModeFilters);
  const [initialFavoriteMode] = useState(readFavoriteModeFilters);
  const initialTimelineFilters = listFiltersFor(initialTimelineMode, initialTimelineMode.category);
  const [posts, setPosts] = useState(initialPosts);
  const [aggregates, setAggregates] = useState<AggregatePost[]>([]);
  const [entryOrder,setEntryOrder]=useState<TimelineEntryRef[]>([]);
  const [membersByKey, setMembersByKey] = useState<Record<string, AggregateMembersState>>({});
  const [searchScope,setSearchScope] = useState<SearchScope>('local');
  const [searchDraft, setSearchDraft] = useState('');
  const [searchQuery, setSearchQuery] = useState('');
  const [searchAuthor, setSearchAuthor] = useState<SearchAuthor | null>(null);
  // Only a submitted keyword or a selected author suspends the list filters.
  // Keep the saved preferences intact until both search criteria are cleared.
  const searchingPosts = searchScope === 'local' && Boolean(searchAuthor || searchQuery.trim());
  const [listOnlyUnread, setOnlyUnread] = useState(initialTimelineFilters.onlyUnread);
  const onlyUnread = !searchingPosts && listOnlyUnread;
  const onlyUnreadRef = useRef(onlyUnread);
  const [listFavoriteFilter, setFavoriteFilter] = useState<FavoriteFilter>('all');
  const favoriteFilter = searchingPosts ? 'all' : listFavoriteFilter;
  const [onlyFavorites, setOnlyFavorites] = useState(false);

  const [aggregateSort, setAggregateSort] = useState<AggregateSort>(readAggregateSort);
  const [collapsedAggregateKeys, setCollapsedAggregateKeys] = useState<Set<string>>(() => new Set());
  const [accordionOpenKey, setAccordionOpenKey] = useState<string | null>(null);
  const [aggregateReadConfirmation, setAggregateReadConfirmation] = useState<AggregateReadConfirmation | null>(null);
  const [listCategory, setCategory] = useState(initialTimelineMode.category);
  const category = searchingPosts ? '全部' : listCategory;
  const [qualityRange, setQualityRange] = useState<[number,number]>([initialTimelineFilters.qualityMin,initialTimelineFilters.qualityMax]);
  const [timelineContentFilters,setTimelineContentFilters]=useState<ReaderContentFilter>(()=>initialTimelineMode.contentFilters??{});
  const [favoriteContentFilters,setFavoriteContentFilters]=useState<ReaderContentFilter>({});
  const contentFilters=onlyFavorites?favoriteContentFilters:timelineContentFilters;
  const contentQuery=contentFilterParams(contentFilters).toString();
  const [dateRange, setDateRange] = useState<DateRange>(initialTimelineFilters.dateRange);
  const [qualityPanelOpen, setQualityPanelOpen] = useState(false);
  const [qualityPanelTop, setQualityPanelTop] = useState(56);
  const [qualityCounts, setQualityCounts] = useState<number[]>(()=>Array(11).fill(0));
  const [qualityUnscored, setQualityUnscored] = useState(0);
  const [qualityStatsLoading, setQualityStatsLoading] = useState(false);
  const [authorFilter, setAuthorFilter] = useState<string | null>(() => authorHandleFromLocation());
  const [authorId,setAuthorId]=useState(authorIdFromLocation);
  const authorIdRef=useRef(authorId);
  function rememberAuthorId(userId?:string) {
    authorIdRef.current=userId;
    setAuthorId(userId);
  }
  const podcastAuthorId=podcastIdFromKey(authorFilter);
  const authorChannelId = podcastAuthorId || youtubeAuthorRef(authorFilter);
  const manualYouTube = youtubeManualSourceId(authorChannelId);
  const channelEndpoint=podcastAuthorId?'/api/podcast-sources':'/api/youtube-sources';
  const [authorChannelInfo, setAuthorChannel] = useState<{ key: string; id: number; collectorInstanceId?: number; name: string; category: string; manageable: boolean; handle?: string } | null>(null);
  const [subscriptionRevision,setSubscriptionRevision]=useState(0)
  const authorChannel = authorChannelInfo?.key === authorFilter ? authorChannelInfo : null;
  const manualChannelUrl = manualYouTube ? parseYouTubeChannel(authorChannel?.handle)?.url : undefined;
  const authorCategorySave = useRef<Promise<void> | null>(null);
  const [authorCategorySaving, setAuthorCategorySaving] = useState(false);
  const [authorJob, setAuthorJob] = useState<(AuthorFetchState & { key: string | null }) | null>(null);
  const authorFetch: AuthorFetchState = authorJob?.key === authorFilter ? authorJob : {status:'idle'};
  function setAuthorFetch(result: AuthorFetchState, key = authorFilter) {
    setAuthorJob({...result, key});
  }
  const [authorProfile,setAuthorProfile]=useState<{userId:string;handle:string}>();
  const currentAuthorHandle = authorId && authorProfile?.userId === authorId ? authorProfile.handle : authorFilter;
  const [authorBlocked, setAuthorBlocked] = useState(false);
  const [authorBlockSaving, setAuthorBlockSaving] = useState(false);
  const [searchOpen, setSearchOpen] = useState(false);
  const {choose:chooseCollector,menu:collectorMenu}=useSelectCollector()
  const {rows:collectors,setup:collectorSetup}=useCollectors()
  const configuredX=collectors.filter(c=>matchesPlatform(c,'x'))
  const searchInstances=collectors.filter(c=>c.enabled&&(c.kind!=='x-api'||c.accountId)&&c.capabilities.includes('keyword_search'))
  const xUnavailable=configuredX.length===1?configuredX[0].reason:''
  const [searchInstance,setSearchInstance]=useState<number>()
  const [selected, setSelected] = useState<Post | null>(null);
  const visibleReader = useRef<ReturnType<typeof observeVisibleReads> | null>(null);
  function scrollReaderWindow(options:ScrollToOptions){window.scrollTo(options);}
  const [groupDetail,setGroupDetail]=useState<AggregateDetailState|null>(null);
  const groupDetailRef=useRef(groupDetail);groupDetailRef.current=groupDetail;
  const [detailPage, setDetailPage] = useState(()=>Boolean(detailPageIdFromLocation()));
  const [detailPresentation, setDetailPresentation] = useState<DetailPresentation>('bottom');
  const [aiPost, setAiPost] = useState<AiExplainPost | null>(null);
  function openAiPost(post: Post) {
    setAiPost({ id: post.id, context: formatAiPostContext(post) });
  }
  const [aggregateFetches, setAggregateFetches] = useState<Record<string, AggregateFetchState>>({});
  const [detailRefetch, setDetailRefetch] = useState<{xPostId:string;status:'fetching'|'failed'|'success';error?:string}|null>(null);
  const [referenceResolution, setReferenceResolution] = useState<ReferenceResolutionState | null>(null);
  const [referenceDetailFetch, setReferenceDetailFetch] = useState<({xPostId:string} & AggregateFetchState) | null>(null);
  const referencePostLoader = useRef(createReferencePostLoader({select:()=>chooseCollector('fetch_post')}));
  const detailNavigationGeneration = useRef(0);
  const [videoSession,setVideoSession] = useState<VideoPlayback|null>(null);
  const videoQueueRef = useRef<VideoPlayback|null>(null);
  type VideoReturn = { playback: VideoPlayback; translations: Map<string,Post>; selected: Post|null;
    group: AggregateDetailState|null; fromList: boolean };
  const videoReturns = useRef(new Map<number, VideoReturn>());
  const videoVisit = useRef(0);
  const [videoBody, setVideoBody] = useState(false);
  const detailFromList = useRef(false);
  const [videoTranslations,setVideoTranslations] = useState(new Map<string,Post>());
  const [imageViewer, setImageViewer] = useState<{ post: Post; index: number } | null>(null);
  const pendingChannels=useYouTubePending();
  const [view, setView] = useState<View>(() => viewFromPath(window.location.pathname));
  const settingsNavigation = useSettingsNavigation(view === 'settings');
  function openSettings(){
    navigate('settings');
    settingsNavigation.open(!!pendingChannels, !!collectorSetup?.firstSetup);
  }
  const [rawOpen, setRawOpen] = useState(false);
  const [rawData, setRawData] = useState<unknown>(null);
  const [rawLoading, setRawLoading] = useState(false);
  const [expandedPostBodies, setExpandedPostBodies] = useState<Set<string>>(() => new Set());
  const [showTranslations, setShowTranslations] = useState(false);
  const [translationRequestError, setTranslationRequestError] = useState('');
  const [expandedLinkLists, setExpandedLinkLists] = useState<Set<string>>(() => new Set());
  const [postTotal, setPostTotal] = useState(0);
  const feedProgressState=useRef(createFeedProgress());
  const [timelineSummaryStatus,setTimelineSummaryStatus]=useState<'loading'|'ready'|'stale'>('ready');
  const [timelineUpdatesIdentity,setTimelineUpdatesIdentity]=useState('');
  const [timelineSummaryRetry,setTimelineSummaryRetry]=useState(0);
  const [timelineSummaryRequest,setTimelineSummaryRequest]=useState<{identity:string;token:string}|null>(null);
  const [loadedListIdentity, setLoadedListIdentity] = useState('');
  const [unreadTotal, setUnreadTotal] = useState(0);
  const [tailCursor,setTailCursor]=useState<string|null>(null)
  const [nextCursor, setNextCursor] = useState<string | null>(null);
  const [loadingPosts, setLoadingPosts] = useState(false);
  const [postsError, setPostsError] = useState('');
  const [postsRefreshRequired,setPostsRefreshRequired]=useState(false);
  const [linkRoutingError, setLinkRoutingError] = useState('');
  const [linkRoutingSource, setLinkRoutingSource] = useState('');
  const linkRouteGeneration = useRef(0);
  const [listReadBusy,setListReadBusy]=useState(false);
  const [listReadError,setListReadError]=useState('');
  const listReadPending=useRef(false);
  const [refreshVersion, setRefreshVersion] = useState(0);
  const [listStatsRefreshVersion,setListStatsRefreshVersion]=useState(0);
  const pendingListStatsRefresh=useRef(false);
  const pendingAggregateStatsRefresh=useRef(new Set<string>());
  const previousListFetch = useRef<{identity:string;version:number;categoryScope:string}|null>(null);
  const [pullRefreshing, setPullRefreshing] = useState(false);
  const [refreshNotice, setRefreshNotice] = useState<{ unreadTotal: number; time: string } | null>(null);
  const [toolbarHidden, setToolbarHidden] = useState(false);
  const [fixedToolbar, setFixedToolbar] = useState(false);
  const [sourceBrowserTarget, setSourceBrowserTarget] = useState<SourceBrowserTarget | null>(null);
  const [postDensity, setPostDensity] = useState<PostDensity>('medium');
  const [translationReplacesOriginal, setTranslationReplacesOriginal] = useState(false);
  const [autoReadEnabled, setAutoReadEnabled] = useState(false);
  const [actionRetryCount, setActionRetryCount] = useState(3);
  const actionRetryCountRef = useRef(actionRetryCount);
  actionRetryCountRef.current=actionRetryCount;
  const [pendingActions, setPendingActions] = useState<Set<string>>(()=>new Set());
  const actionLocks = useRef(new Set<string>());
  const readPendingCounts = useRef(new Map<string,number>());
  const autoReadInFlight = useRef(new Set<string>());
  const readerMutationRevision = useRef(0);
  const confirmedReaderFields = useRef(new Map<string,{revision:number;unread?:boolean;favorite?:boolean;favoriteKind?:FavoriteKind;favoriteTime?:string}>());
  const [readerActionError, setReaderActionError] = useState('');
  const autoReadFailed = useRef(new Set<string>());
  const [autoReadFailures,setAutoReadFailures] = useState<Set<string>>(()=>new Set());
  const topicProgressState=useRef(createFeedProgress());
  const [topicCompletedIds,setTopicCompletedIds]=useState(new Set<string>());
  const readWrites=useRef(createReadWrites());
  const topicReadingCache = useRef(new Map<string,TopicReadingSnapshot>());
  const topicNavigationGeneration = useRef(0);
  const topicReadingReady = useRef(false);
  const beforeTopicNavigate = useRef<()=>void>(()=>undefined);
  const topicRestorePending = useRef(false);
  const readContext = useRef<ReaderReadContext>({identity:'',onlyUnread:false,inTopic:false,author:false,aggregates:false,favorites:false,topicScope:null as {base:string;viewToken:string}|null});
  const [xVideoQuality, setXVideoQuality] = useState<XVideoQuality | null>(null);
  const [miniPlayerSide, setMiniPlayerSide] = useState<ReaderSide>('right');
  const [mobileCategoryFilterSide, setMobileCategoryFilterSide] = useState<ReaderSide>('left');
  const [autoReadRetained, setAutoReadRetained] = useState<Set<string>>(() => new Set());
  const [categoryStats, setCategoryStats] = useState<CategoryStat[] | null>(null);
  const [configuredCategories,setConfiguredCategories]=useState<string[]|null>(null);
  // Keep the loaded rows and their ordering intact. The same post can appear
  // in two cards, the detail sheet and the list saved behind an author page.
  const [categoryEdits,setCategoryEdits]=useState(new Map<string,{label:string;revision:number}>());
  // Topic jobs are retired. Strip stale bookmarks and back/forward
  // history entries without dropping ordinary filters or scroll state.
  useEffect(()=>{
    const clearTopic=()=>{
      const url=new URL(window.location.href);
      if(!url.searchParams.has('compact')&&!url.searchParams.has('topic'))return;
      for(const key of ['compact','topic','viewMode'])url.searchParams.delete(key);
      window.history.replaceState(window.history.state,'',url);
    };
    clearTopic();
    window.addEventListener('popstate',clearTopic);
    return ()=>window.removeEventListener('popstate',clearTopic);
  },[]);
  const unreadNoticeEnabled=view==='timeline'&&!onlyFavorites&&!authorFilter&&onlyUnread;
  const compact=useTopicCompaction(false,'',false,0,actionRetryCount,{beginRead:()=>{
    const scope=readContext.current.topicScope;
    const write=scope&&readWrites.current.begin([scope.base],true);
    if(!write)return null;
    const release=beginReaderAction(['topic-read']);
    if(!release){write.finish();return null;}
    return ()=>{release();write.finish();};
  },beforeNavigate:()=>{beforeTopicNavigate.current();topicNavigationGeneration.current++;topicReadingReady.current=false;},onConfirmed:()=>{topicReadingCache.current.clear();readerMutationRevision.current++;timelineSnapshot.current=null;skipNextTimelineFetch.current=false;}});
  const readerNoticeError=readerActionError||listReadError||compact.readFailure;
  const dismissReaderNotice=()=>{setReaderActionError('');setListReadError('');compact.dismissReadFailure();};
  const topicView=(compact.inTopic||compact.mode==='directory'||compact.recommendationPending);
  const compactProgressView=compact.mode==='preparing'||compact.mode==='progress';
  const compactListIdentity=useRef('');

  useEffect(() => {
    document.documentElement.style.setProperty('--favorite', categoryAccent(category));
    return () => { document.documentElement.style.removeProperty('--favorite'); };
  }, [category]);
  const accordionCollapsedRef = useRef(false);
  const loadMoreMarker = useRef<HTMLDivElement>(null);
  const pullSurface = useRef<HTMLDivElement>(null);
  const authorSwipeSurface = useRef<HTMLDivElement>(null);
  const pullLabel = useRef<HTMLSpanElement>(null);
  const pullIcon = useRef<SVGSVGElement>(null);
  const activeSearchScope = onlyFavorites ? 'favorites' : searchScope;
  const externalSearchEnabled = searchOpen && activeSearchScope === 'external' && view === 'timeline';
  const xSearchVisible = externalSearchEnabled && !authorFilter && !compact.blocked;
  const keywordSearch = useXKeywordSearch(externalSearchEnabled);
  const searchInput = useRef<HTMLInputElement>(null);
  const pullDistanceRef = useRef(0);
  const pullRefreshingRef = useRef(false);
  const pullRefreshGeneration = useRef(0);
  const pullResetTimer = useRef<number | null>(null);
  const filterRefreshStartedAt = useRef<number | null>(null);
  const filterRefreshTimer = useRef<number | null>(null);
  const lastNotifiedListLoad = useRef('');
  const detailHistoryPushed = useRef(false);
  const detailSurface = useRef<HTMLDivElement>(null);
  // SheetContent mounts through a portal after the opening render. Its ref must
  // trigger the reading/focus effects when the actual scroll surface arrives.
  const [detailSurfaceElement,setDetailSurfaceElement]=useState<HTMLDivElement|null>(null);
  const setDetailSurface=useCallback((element:HTMLDivElement|null)=>{detailSurface.current=element;setDetailSurfaceElement(element);},[]);
  const authorSwipeTimer = useRef<number | null>(null);
  const pendingScrollRestore = useRef<number | null>(null);
  const pendingListPosition = useRef<ListPosition|null>(null);
  const listPositionCleanup = useRef<(()=>void)|null>(null);
  const restoringListPosition = useRef(false);
  const pendingListScrollReset = useRef(false);
  const authorFilterRef = useRef(authorFilter);
  const timelineSnapshot = useRef<TimelineSnapshot | null>(null);
  const skipNextTimelineFetch = useRef(false);
  const readerPreferenceRevision = useRef(0);
  const categoryOrderRevision = useRef(0);
  const selectedRef = useRef(selected);selectedRef.current=selected;
  const postsRef = useRef<Post[]>(posts);
  const aggregatesRef = useRef<AggregatePost[]>(aggregates);
  const membersByKeyRef = useRef<Record<string, AggregateMembersState>>({});
  const aggregateQueryRef = useRef('');
  const memberLoadQueue = useRef<string[]>([]);
  const memberLoadBusy = useRef(false);
  const listRequestGeneration = useRef(0);

  const autoReadRetainedRef = useRef(autoReadRetained);
  const pendingAggregateSwipePosition = useRef<AggregateSwipePosition | null>(null);
  const adjustingAggregateSwipeScroll = useRef(false);
  const mobileNavTap = useRef<{ key: string; at: number } | null>(null);
  const qualityPanel = useRef<HTMLElement>(null);
  const qualityButton = useRef<HTMLButtonElement>(null);
  const toolbarFilters = useRef<HTMLDivElement>(null);
  const qualityTouch = useRef<{x:number;y:number}|null>(null);
  const qualityTouchHandledAt = useRef(0);
  const timelineModeFilters = useRef<ModeFilterState>(initialTimelineMode);
  const favoriteModeFilters = useRef<ModeFilterState>(initialFavoriteMode);
  const categories = useMemo(() => categoryFilterOptions(configuredCategories, categoryStats, category),
    [configuredCategories, categoryStats, category]);
  const categoryPercentages = useMemo(()=>{
    const stats=categoryStats??[];
    const total=stats.reduce((sum,item)=>sum+item.count,0);
    const formatter=new Intl.NumberFormat(locale(),{maximumFractionDigits:1});
    return Object.fromEntries(stats.map(({category,count})=>{
      const percent=count/total*100;
      return [category,percent<0.1?'<0.1%':formatter.format(percent)+'%'];
    }));
  },[categoryStats]);
  const visiblePosts = useMemo(() => authorFilter || xSearchVisible ? posts : posts.filter((post) => compact.inTopic ? post.unread || autoReadRetained.has(post.id) : (!onlyUnread || post.unread || autoReadRetained.has(post.id)) && (!onlyFavorites || matchesFavorite(post,favoriteFilter)) && (category === '全部' || post.category === category || categoryEdits.has(post.id))), [posts, onlyUnread, onlyFavorites, favoriteFilter, category, categoryEdits, autoReadRetained, authorFilter,xSearchVisible,compact.inTopic]);
  const visibleAggregates = useMemo(() => aggregates.filter((group) => !(onlyUnread||compact.inTopic) || group.entryUnread || autoReadRetained.has(`agg:${group.xPostId}`)), [aggregates, onlyUnread, autoReadRetained, compact.inTopic]);
  const showingAggregates = compact.inTopic || (!xSearchVisible && !searchingPosts && !onlyFavorites && !authorFilter && !compact.blocked);
  const retainedCategoryCount = !showingAggregates && !authorFilter && !xSearchVisible && category !== '全部' && categoryEdits.size
    ? visiblePosts.filter(post => categoryEdits.has(post.id) && categoryEdits.get(post.id)?.label !== category).length : 0;
  const visibleTimelineEntries=useMemo<TimelineDisplayEntry[]>(()=>{
    const singles=new Map(visiblePosts.map(post=>[post.id,post])),groups=new Map(visibleAggregates.map(group=>[group.xPostId,group]));
    return entryOrder.flatMap((entry):TimelineDisplayEntry[]=>entry.kind==='single'?(singles.has(entry.postId!)?[{kind:'single',post:singles.get(entry.postId!)!}]:[]):(groups.has(entry.key)?[{kind:'group',group:groups.get(entry.key)!}]:[]));
  },[entryOrder,visiblePosts,visibleAggregates]);
  useLayoutEffect(() => {
    const scrollArea=toolbarFilters.current;
    if(scrollArea)scrollArea.scrollLeft=showingAggregates?scrollArea.scrollWidth:0;
  }, [showingAggregates,view]);
  const densityClasses = postDensityClasses[postDensity];
  const selectedTranslationError = selected ? translationRequestError || storedTranslationFailureSummary(selected) : '';
  const openSourceBrowser = useCallback((url: string) => setSourceBrowserTarget({ url }), []);
  const [externalArticle, setExternalArticle] = useState<ArticleTarget | null>(() => articleHistoryTarget(window.history.state));
  const [articleFullscreen, setArticleFullscreen] = useState(() => window.history.state?.silkExternalArticle?.fullscreen === true);
  const articleNavigation = useRef<ReturnType<typeof createArticleNavigation> | null>(null);
  const articleDetailReturn = useRef<{top:number;href:string;postId:string|null}|null>(null);
  const [visibleExternalArticle,setVisibleExternalArticle] = useState<ArticleTarget|null>(null);
  const [detailHeldForArticle,setDetailHeldForArticle] = useState(false);
  const waitingForDetailClose=useRef(false);
  const articleHandoffGeneration=useRef(0);
  const articleHandoffTimers=useRef<Set<number>>(new Set());
  if (!articleNavigation.current) articleNavigation.current = createArticleNavigation(window, (target, fullscreen = false) => {
    setArticleFullscreen(fullscreen);
    // Replacing the destination within one pending close uses its existing
    // completion timer; cancellation or a new phase invalidates old timers.
    if(!target||!waitingForDetailClose.current)articleHandoffGeneration.current+=1;
    if(!target)waitingForDetailClose.current=false;
    // Click and browser Forward share exactly the same modal handoff.
    if(target && detailSurface.current && !waitingForDetailClose.current){
      articleDetailReturn.current={top:detailSurface.current.scrollTop,href:target.url,postId:selectedRef.current?.xPostId??null};
      waitingForDetailClose.current=true;
      setDetailHeldForArticle(true);
    }
    setExternalArticle(target);
  });
  const afterModalCleanup=useCallback((callback:()=>void)=>{
    const timer=window.setTimeout(()=>{articleHandoffTimers.current.delete(timer);callback();},0);
    articleHandoffTimers.current.add(timer);
  },[]);
  useEffect(()=>()=>{for(const timer of articleHandoffTimers.current)window.clearTimeout(timer);articleHandoffTimers.current.clear();},[]);
  function routePostLinkCard(article: PostLink) { void routeInlineTarget(article); }
  useEffect(()=>{
    if(externalArticle){if(!waitingForDetailClose.current)setVisibleExternalArticle(externalArticle);return;}
    setVisibleExternalArticle(null);
    // Unmount the custom modal and restore its exact styles before BaseUI locks again.
    const generation=articleHandoffGeneration.current;
    afterModalCleanup(()=>{if(generation===articleHandoffGeneration.current&&!articleNavigation.current?.value)setDetailHeldForArticle(false);});
  },[externalArticle,afterModalCleanup]);
  const completeDetailArticleHandoff=(open:boolean)=>{
    if(!open&&waitingForDetailClose.current){
      // BaseUI restores its body/html lock after its closing animation in a timer.
      const generation=articleHandoffGeneration.current;
      afterModalCleanup(()=>{if(generation!==articleHandoffGeneration.current)return;waitingForDetailClose.current=false;setVisibleExternalArticle(articleNavigation.current?.value??null);});
    }
    if(open&&!articleNavigation.current?.value)waitingForDetailClose.current=false;
    if(open&&!articleNavigation.current?.value&&articleDetailReturn.current){
      const saved=articleDetailReturn.current;const surface=detailSurface.current;
      if(surface&&saved.postId===(selectedRef.current?.xPostId??null)){surface.scrollTop=saved.top;Array.from(surface.querySelectorAll<HTMLAnchorElement>('a[href]')).find(a=>a.href===saved.href)?.focus({preventScroll:true});}
      articleDetailReturn.current=null;
    }
  };
  const closeExternalArticle = useCallback(() => articleNavigation.current?.close(), []);

  useEffect(() => {
    const media = window.matchMedia(`(max-width: ${mobileSourceBreakpoint - 1}px)`);
    const closeOnDesktop = () => { if (!media.matches) setSourceBrowserTarget(null); };
    media.addEventListener('change', closeOnDesktop);
    return () => media.removeEventListener('change', closeOnDesktop);
  }, []);
  useEffect(() => { postsRef.current = posts; }, [posts]);
  useEffect(() => { aggregatesRef.current = aggregates; }, [aggregates]);
  useEffect(() => { membersByKeyRef.current = membersByKey; }, [membersByKey]);
  useEffect(() => { onlyUnreadRef.current = onlyUnread; }, [onlyUnread]);
  // Keep a single history entry so Back still returns to channel settings.
  function adoptResolvedAuthor(id: string | null | undefined) {
    if (!manualYouTube || !id || !youtubeChannelId.test(id) || authorFilterRef.current !== authorFilter ||
        authorHandleFromLocation() !== authorFilter) return false;
    const key = youtubePostPrefix + id;
    const url = new URL(window.location.href);
    url.searchParams.set('author', key);
    window.history.replaceState(window.history.state, '', url);
    authorFilterRef.current = key;
    rememberAuthorId();setAuthorFilter(key);
    return true;
  }

  useEffect(() => { authorFilterRef.current = authorFilter; }, [authorFilter]);
  useLayoutEffect(()=>{if(authorFilter)scrollReaderWindow({top:0,behavior:'auto'});},[authorFilter,authorId]);
  useEffect(() => {
    setAuthorJob(current => authorChannelId && current?.key === authorFilter ? current : null);
    setAuthorBlocked(false);
    setAuthorBlockSaving(false);
    setAuthorChannel(null);
    if (!authorFilter) return;
    const controller = new AbortController();
    const endpoint = authorChannelId
      ? `${channelEndpoint}/channel/${encodeURIComponent(authorChannelId)}`
      : `/api/authors/${encodeURIComponent(authorFilter.replace(/^@/, ''))}` + (authorId?'?userId='+authorId:'');
    async function loadAuthor() {
      // If navigation returned during a save, read the category after it settles.
      if (authorChannelId) await authorCategorySave.current;
      if (controller.signal.aborted) return;
      try {
        const response = await fetch(endpoint, { signal: controller.signal, cache: 'no-store' });
        if (!response.ok) return;
        const data = await response.json() as { blocked?: boolean; authorHandle?: string; id?: number; collectorInstanceId?: number; name?: string; category?: string; manageable?: boolean; channelId?: string; handle?: string; refresh?: AuthorFetchState };
        if (controller.signal.aborted || adoptResolvedAuthor(data.channelId)) return;
        if (!authorChannelId && authorId && data.authorHandle) setAuthorProfile({userId:authorId,handle:data.authorHandle});
        setAuthorBlocked(data.blocked === true);
        if (authorFilter && authorChannelId && typeof data.id === 'number' && typeof data.name === 'string') {
          setAuthorChannel({ key: authorFilter, id: data.id, collectorInstanceId: data.collectorInstanceId, name: data.name, handle: data.handle, category: data.category ?? '', manageable: data.manageable === true });
          // The channel response includes the last completed job, even on a
          // later visit. Only a live completion should announce added posts.
          if (data.refresh && data.refresh.status !== 'success') setAuthorFetch(data.refresh);
        }
      } catch {}
    }
    void loadAuthor();
    return () => controller.abort();
  }, [authorFilter, authorId, authorChannelId, channelEndpoint, subscriptionRevision]);

  useEffect(() => {
    if (!authorChannelId || authorFetch.status !== 'success') return;
    const timer = window.setTimeout(() => {
      setAuthorJob(current => current === authorJob ? null : current);
    }, 3000);
    return () => window.clearTimeout(timer);
  }, [authorChannelId, authorFetch.status, authorJob]);

  const listEmpty = (showingAggregates ? visibleTimelineEntries.length : visiblePosts.length) === 0 && !loadingPosts && !postsError;
  const emptyChannelError = listEmpty && manualYouTube && !authorBlocked && authorFetch.status === 'failed'
    ? authorFetch.error || t('频道补抓失败') : null;
  const authorRefreshPending = ['queued','fetching','classifying','waiting_collector'].includes(authorFetch.status);
  useEffect(() => {
    if (!authorChannelId || !authorRefreshPending) return;
    const controller = new AbortController();
    let timer: ReturnType<typeof setTimeout>;
    const poll = async () => {
      try {
        const response = await fetch(`${channelEndpoint}/channel/${encodeURIComponent(authorChannelId)}/refresh`, {
          signal: controller.signal, cache: 'no-store',
        });
        if (controller.signal.aborted) return;
        if (response.status === 404) {
          setAuthorFetch({ status: 'failed', error: t('频道已移除') });
          return;
        }
        if (!response.ok) throw new Error();
        const result = await response.json() as AuthorFetchState & { channelId?: string };
        if (controller.signal.aborted || authorFilterRef.current !== authorFilter) return;
        // A manual YouTube channel may acquire its canonical ID on this poll.
        const resolved = adoptResolvedAuthor(result.channelId);
        setAuthorFetch(result, authorFilterRef.current);
        if (resolved) return;
        if (result.status === 'success') setRefreshVersion(value => value + 1);
        if (result.status === 'success' || result.status === 'failed' || result.status === 'idle') return;
      } catch {
        if (controller.signal.aborted) return;
      }
      timer = setTimeout(poll, 2000);
    };
    timer = setTimeout(poll, 1000);
    return () => { controller.abort(); clearTimeout(timer); };
  }, [authorFilter, authorChannelId, channelEndpoint, authorRefreshPending]);
  useEffect(() => { setTranslationRequestError(''); }, [selected?.id]);
  useEffect(() => { autoReadRetainedRef.current = autoReadRetained; }, [autoReadRetained]);
  useEffect(() => {
    if (!refreshNotice) return;
    const timer=window.setTimeout(()=>setRefreshNotice(null),3000);
    return()=>window.clearTimeout(timer);
  },[refreshNotice]);
  useEffect(() => () => { if(filterRefreshTimer.current!==null)window.clearTimeout(filterRefreshTimer.current); }, []);
  useEffect(()=>{if(!unreadNoticeEnabled)setRefreshNotice(null);},[unreadNoticeEnabled]);
  useEffect(()=>{
    if(!qualityPanelOpen)return;
    const closeOnOutsidePointer=(event:PointerEvent)=>{const target=event.target as Node|null;if(target&&!qualityPanel.current?.contains(target)&&!qualityButton.current?.contains(target))setQualityPanelOpen(false);};
    document.addEventListener('pointerdown',closeOnOutsidePointer,true);
    return()=>document.removeEventListener('pointerdown',closeOnOutsidePointer,true);
  },[qualityPanelOpen]);
  useEffect(() => {
    persistModeFilters(onlyFavorites,rememberListFilters(onlyFavorites?favoriteModeFilters.current:timelineModeFilters.current, listCategory, currentListSnapshot()));
  }, [listOnlyUnread, onlyFavorites, listCategory, qualityRange, dateRange]);
  useEffect(() => {
    try { window.localStorage.setItem(aggregateSortStorageKey, aggregateSort); } catch {}
  }, [aggregateSort]);
  useEffect(() => {
    if (!aggregateAccordionStyles.has(aggregateStyle)) {
      accordionCollapsedRef.current = false;
      return;
    }
    if (visibleAggregates.length === 0) return;
    setAccordionOpenKey((current) => {
      if (current && visibleAggregates.some((group) => group.xPostId === current)) return current;
      if (accordionCollapsedRef.current) return null;
      return visibleAggregates[0].xPostId;
    });
  }, [aggregateStyle, visibleAggregates]);

  const handleAutoReadChange = useCallback((enabled: boolean) => {
    readerPreferenceRevision.current+=1;
    setAutoReadEnabled(enabled);
  },[]);

  const loadReaderPreferences = useCallback(async () => {
    const requestRevision=readerPreferenceRevision.current;
    const categoryRevision=categoryOrderRevision.current;
    try {
      const response=await fetch('/api/settings');if(!response.ok)return;
      const data=await response.json() as {categories?:string[];reader?:{postDensity?:PostDensity;autoReadEnabled?:boolean;translationReplacesOriginal?:boolean;mobileCategoryFilterSide?:ReaderSide;miniPlayerSide?:ReaderSide;xVideoQuality?:XVideoQuality;fixedToolbar?:boolean;actionRetryCount?:number}};
      if(categoryRevision===categoryOrderRevision.current&&Array.isArray(data.categories))
        setConfiguredCategories(data.categories);
      if(requestRevision===readerPreferenceRevision.current)setActionRetryCount(normalizeActionRetryCount(data.reader?.actionRetryCount));
      if(requestRevision===readerPreferenceRevision.current&&data.reader?.postDensity)setPostDensity(normalizePostDensity(data.reader.postDensity));
      if(requestRevision===readerPreferenceRevision.current){setTranslationReplacesOriginal(data.reader?.translationReplacesOriginal===true);if(data.reader?.translationReplacesOriginal===true)setShowTranslations(true);}
      if(requestRevision===readerPreferenceRevision.current){
        setAutoReadEnabled(data.reader?.autoReadEnabled===true);
        setMiniPlayerSide(data.reader?.miniPlayerSide==='left'?'left':'right');
        setMobileCategoryFilterSide(data.reader?.mobileCategoryFilterSide==='right'?'right':'left');
        setXVideoQuality(isXVideoQuality(data.reader?.xVideoQuality) ? data.reader.xVideoQuality : 'default');
      }
      setFixedToolbar(data.reader?.fixedToolbar===true);
    } catch {}
  }, []);

  useEffect(() => {
    const update = () => {
      if (window.scrollY > 2) setRefreshNotice(null);
    };
    update();
    window.addEventListener('scroll', update, { passive: true });
    return () => window.removeEventListener('scroll', update);
  }, []);

  useEffect(() => {
    setToolbarHidden(false);
    if (fixedToolbar || view !== 'timeline' || selected || imageViewer) return;
    let lastY=window.scrollY;let direction:1|-1|0=0;let travel=0;let animationFrame:number|null=null;
    const inspect=()=>{
      animationFrame=null;
      if(document.querySelector('[data-ai-sheet]'))return;
      const current=Math.max(0,window.scrollY);const delta=current-lastY;lastY=current;
      if(adjustingAggregateSwipeScroll.current||restoringListPosition.current)return;
      if(current<=4){direction=0;travel=0;setToolbarHidden(false);return;}
      if(Math.abs(delta)<1)return;
      const nextDirection=delta>0?1:-1;
      if(nextDirection!==direction){direction=nextDirection;travel=0;}
      travel+=Math.abs(delta);
      if(direction===1&&travel>=12){travel=0;setToolbarHidden(true);}
      else if(direction===-1&&travel>=8){travel=0;setToolbarHidden(false);}
    };
    const onScroll=()=>{if(animationFrame===null)animationFrame=window.requestAnimationFrame(inspect);};
    window.addEventListener('scroll',onScroll,{passive:true});
    return()=>{window.removeEventListener('scroll',onScroll);if(animationFrame!==null)window.cancelAnimationFrame(animationFrame);};
  },[authorFilter,imageViewer,selected,view,fixedToolbar]);

  useEffect(()=>{
    if(!compactProgressView)return;
    setToolbarHidden(false);
    scrollReaderWindow({top:0,behavior:'auto'});
  },[compactProgressView]);

  function mergeConfirmedPost(item: Post, requestRevision: number): Post {
    const confirmed=confirmedReaderFields.current.get(item.id);
    const thread=item.thread?.map(post=>mergeConfirmedPost(post,requestRevision));
    if(!confirmed||confirmed.revision<=requestRevision)return {...item,thread};
    const {revision:_,...fields}=confirmed;
    return {...item,...fields,thread};
  }
  function mergeConfirmedGroup(group:AggregatePost, requestRevision:number):AggregatePost {
    const fields=confirmedReaderFields.current.get(String(group.localPostId));
    if(!fields||fields.revision<=requestRevision||fields.favorite===undefined)return group;
    return {...group,favorite:fields.favorite,favoriteKind:fields.favoriteKind};
  }
  function parseReaderPostBundle(data: Parameters<typeof parsePostBundle>[0], requestRevision: number) {
    const post=parsePostBundle(data);
    return post?mergeConfirmedPost(post,requestRevision):post;
  }
  function publishPendingActions() {
    setPendingActions(new Set([...actionLocks.current,...readPendingCounts.current.keys()]));
  }
  function trackReadPending(keys: string[]) {
    for(const key of keys)readPendingCounts.current.set(key,(readPendingCounts.current.get(key)??0)+1);
    publishPendingActions();setReaderActionError('');
    return ()=>{
      for(const key of keys){const count=(readPendingCounts.current.get(key)??1)-1;if(count)readPendingCounts.current.set(key,count);else readPendingCounts.current.delete(key);}
      publishPendingActions();
    };
  }
  function beginReaderAction(keys: string[]) {
    const release=acquireReaderAction(actionLocks.current,keys);
    if(!release)return null;
    publishPendingActions();setReaderActionError('');
    return ()=>{release();publishPendingActions();};
  }
  function requestListStatsRefresh() {pendingListStatsRefresh.current=true;setListStatsRefreshVersion(version=>version+1);}

  function applyConfirmedRead(ids: string[], isRead: boolean, retain: boolean, context: typeof readContext.current, aggregateResult?: ConfirmedAggregateRead) {
    ids.forEach(id=>autoReadFailed.current.delete(id));setAutoReadFailures(new Set(autoReadFailed.current));
    readerMutationRevision.current++;
    if(context.inTopic)topicReadingCache.current.clear();
    if(!context.inTopic&&(timelineSnapshot.current||context.author||groupDetailRef.current)){
      const origin=timelineSnapshot.current;
      const groups=origin?.aggregates??(!readContext.current.author?aggregatesRef.current:[]);
      const members=origin?.membersByKey??(!readContext.current.author?membersByKeyRef.current:{});
      const known=new Set(Object.values(members).flatMap(state=>state.posts.map(post=>post.id)));
      if(ids.some(id=>!known.has(id)))for(const group of groups)pendingAggregateStatsRefresh.current.add(group.xPostId);
    }
    if(!context.inTopic&&(timelineSnapshot.current||context.author||pendingListStatsRefresh.current))requestListStatsRefresh();
    timelineSnapshot.current=aggregateResult?null:reconcileListSnapshot(timelineSnapshot.current,ids,{unread:!isRead});
    if(!timelineSnapshot.current)skipNextTimelineFetch.current=false;
    for(const id of ids)confirmedReaderFields.current.set(id,{...confirmedReaderFields.current.get(id),revision:readerMutationRevision.current,unread:!isRead});
    if(context.inTopic&&context.identity!==readContext.current.identity)return;
    const idSet=new Set(ids);
    const all=new Map([...(groupDetailRef.current?.posts??[]),...(groupDetailRef.current?[groupDetailRef.current.root]:[]),...postsRef.current,...aggregatesRef.current.filter(group=>group.localPostId).map(headerPostFromAggregate),...Object.values(membersByKeyRef.current).flatMap(state=>state.posts)].map(post=>[post.id,post]));
    const changed=ids.filter(id=>all.get(id)?.unread===isRead);
    const delta=changed.length*(isRead?-1:1);
    const groupChanges=new Map(aggregatesRef.current.map(group=>{
      const changedMembers=(membersByKeyRef.current[group.xPostId]?.posts??[]).filter(post=>idSet.has(post.id)&&post.unread===isRead);
      const matched=changedMembers.filter(post=>post.treeReadable!==false).length;
      const countedContext=changedMembers.filter(post=>post.treeReadable===false&&(post.treeCountsAsMember??post.treeContextReadable)).length;
      const direction=isRead?-1:1;
      return [group.xPostId,{matched:matched*direction,total:(matched+countedContext)*direction}];
    }));
    const summaries=new Map((aggregateResult?.groups??[]).map(group=>[group.xPostId,group]));
    const membershipChange=(group:AggregatePost)=>{
      const revision=summaries.get(group.xPostId)?.memberRevision;
      return !context.inTopic&&revision!==undefined&&group.memberRevision!==undefined?revision-group.memberRevision:0;
    };
    const olderMemberships=new Set(aggregatesRef.current.filter(group=>membershipChange(group)<0).map(group=>group.xPostId));
    const memberships=new Map((aggregateResult?.memberships??[]).filter(item=>!item.xPostId||!olderMemberships.has(item.xPostId)).map(item=>[String(item.id),item.xPostId]));
    const update=(post:Post)=>idSet.has(post.id)?{...post,unread:!isRead}:post;
    const updateGroup=(group:AggregatePost)=>{
      const summary=summaries.get(group.xPostId);
      if(summary){
        if(olderMemberships.has(group.xPostId))return group;
        if(!isRead||membershipChange(group)>0)return {...group,...summary};
        // Within the same membership, successful reads only reduce unread
        // state. A new timeline membership may include new unread posts.
        const groupWithSummary=context.inTopic?group:{...group,...summary};
        const rootUnread=group.rootUnread&&summary.rootUnread;
        const matchedUnreadCount=Math.min(group.matchedUnreadCount,summary.matchedUnreadCount);
        return {...groupWithSummary,rootUnread,matchedUnreadCount,
          entryUnread:matchedUnreadCount>0||(groupWithSummary.rootMatches===true&&rootUnread),
          unreadCount:Math.min(group.unreadCount,summary.unreadCount),
          matchedCount:context.onlyUnread?Math.min(group.matchedCount,summary.matchedCount):groupWithSummary.matchedCount};
      }
      const change=groupChanges.get(group.xPostId);
      const rootUnread=group.localPostId&&idSet.has(String(group.localPostId))?!isRead:group.rootUnread;
      const matchedUnreadCount=Math.max(0,group.matchedUnreadCount+(change?.matched??0));
      return {...group,rootUnread,entryUnread:matchedUnreadCount>0||(group.rootMatches===true&&rootUnread),unreadCount:Math.max(0,group.unreadCount+(change?.total??0)),matchedCount:context.onlyUnread?Math.max(0,group.matchedCount+(change?.matched??0)):group.matchedCount,matchedUnreadCount};
    };
    const exhaustedTopicMembers=new Set(context.inTopic?aggregatesRef.current
      .filter(group=>summaries.has(group.xPostId)&&updateGroup(group).matchedUnreadCount===0)
      .map(group=>group.xPostId):[]);
    const updateMembers=(current:Record<string,AggregateMembersState>)=>Object.fromEntries(Object.entries(current).map(([key,state])=>[key,{...state,...(exhaustedTopicMembers.has(key)?{nextCursor:null,loading:false,error:'',refreshRequired:false}:{}),posts:state.posts.filter(post=>olderMemberships.has(key)||!memberships.has(post.id)||memberships.get(post.id)===key).map(update)}]));
    const outsideView=(group:AggregatePost)=>{const summary=summaries.get(group.xPostId);return !context.inTopic&&summary!==undefined&&summary.memberCount===0;};
    const removedGroups=aggregatesRef.current.filter(outsideView).length;
    const updateGroups=(groups:AggregatePost[])=>groups.map(updateGroup).filter(group=>!outsideView(group));
    const restored=aggregatesRef.current.filter(group=>!group.entryUnread&&updateGroup(group).entryUnread).length;
    const emptied=aggregatesRef.current.filter(group=>group.entryUnread&&!updateGroup(group).entryUnread).map(group=>`agg:${group.xPostId}`);
    const groupedIds=new Set([...aggregatesRef.current.flatMap(group=>group.localPostId?[String(group.localPostId)]:[]),...Object.values(membersByKeyRef.current).flatMap(state=>state.posts.map(post=>post.id))]);
    const singleDelta=postsRef.current.filter(post=>!groupedIds.has(post.id)&&idSet.has(post.id)&&post.unread===isRead).length*(isRead?-1:1);
    const outerDelta=singleDelta+restored-emptied.length;
    // Publish the confirmed local snapshot synchronously. Another independent
    // response can settle before React renders, and must see this transition.
    // React updaters remain pure and may safely be replayed in Strict Mode.
    postsRef.current=postsRef.current.map(update);
    membersByKeyRef.current=updateMembers(membersByKeyRef.current);
    aggregatesRef.current=updateGroups(aggregatesRef.current);
    setPosts(items=>items.map(update));
    setMembersByKey(updateMembers);
    setSelected(item=>item?update(item):item);
    setGroupDetail(state=>state?{...state,root:update(state.root),posts:state.posts.map(update)}:state);
    setAggregates(updateGroups);
    if(context.identity!==readContext.current.identity){
      if(!context.author||readContext.current.author)return;
      context={...readContext.current};
    }
    if(context.inTopic){
      const mergeTotal=(value:number,confirmed?:number)=>confirmed===undefined||!Number.isInteger(confirmed)
        ?Math.max(0,value+delta):isRead?Math.min(value,confirmed):confirmed;
      setPostTotal(value=>mergeTotal(value,aggregateResult?.total));
      setUnreadTotal(value=>mergeTotal(value,aggregateResult?.unreadTotal));
      setTopicCompletedIds(current=>{const next=new Set(current);for(const id of ids){if(isRead)next.add(id);else next.delete(id);}return next;});
    }else{
      setUnreadTotal(value=>Math.max(0,value+(context.aggregates?outerDelta:delta)));
      if(context.aggregates)requestListStatsRefresh();
      if(context.aggregates&&!context.onlyUnread&&!context.author&&removedGroups)setPostTotal(value=>Math.max(0,value-removedGroups));
      if(context.onlyUnread&&!context.author)setPostTotal(value=>Math.max(0,value+(context.aggregates?outerDelta:delta)));
    }
    setAutoReadRetained(current=>{const next=new Set(current);for(const id of ids){if(retain&&isRead)next.add(id);else next.delete(id);}for(const key of emptied){if(retain)next.add(key);else next.delete(key);}return next;});
  }
  async function confirmRead(ids: string[], isRead: boolean, retain=false, automatic=false): Promise<boolean> {
    ids=[...new Set(ids)].filter(id=>/^\d+$/.test(id));
    if(automatic)ids=ids.filter(id=>!autoReadInFlight.current.has(id)&&!readWrites.current.isRestoringUnread(id));
    if(!ids.length)return false;
    const context={...readContext.current};
    const write=readWrites.current.begin(context.topicScope?[context.topicScope.base]:ids,isRead);
    if(!write)return false;
    const diagnostic=automatic?context.diagnostics?.request(ids):undefined;
    if(automatic)ids.forEach(id=>autoReadInFlight.current.add(id));
    const release=trackReadPending(ids.map(id=>`read:${id}`));
    const requestRevision=readerMutationRevision.current;
    try {
      if(write.wait)await write.wait;
      const response=await requestReaderAction(context.topicScope?`${context.topicScope.base}/posts/read`:'/api/posts',{ids:ids.map(Number),isRead,...(context.topicScope?{viewToken:context.topicScope.viewToken}:{})},actionRetryCountRef.current,{onAttempt:diagnostic?.attempt});
      const result=context.topicScope?await response.json() as ConfirmedAggregateRead&{ids:number[]}:undefined;
      const confirmed=result?result.ids.filter(id=>ids.includes(String(id))).map(String):ids;
      applyConfirmedRead(confirmed,isRead,retain,context,result);
      diagnostic?.done(confirmed);
      return true;
    } catch (error) {
      diagnostic?.failed(error);
      if(automatic){
        if(context.identity===readContext.current.identity){ids.filter(id=>(confirmedReaderFields.current.get(id)?.revision??0)<=requestRevision).forEach(id=>autoReadFailed.current.add(id));setAutoReadFailures(new Set(autoReadFailed.current));}
      }else setReaderActionError(t('已读状态保存失败，请重试'));
      return false;
    } finally {if(automatic)ids.forEach(id=>autoReadInFlight.current.delete(id));release();write.finish();if(!isRead)visibleReader.current?.refresh();}
  }

  function navigate(next: View) {
    if(searchScope==='external')closeKeywordSearch();
    if (window.location.pathname !== viewPath[next]) window.history.pushState({}, '', viewPath[next]);
    setView(next);
  }

  function handleMobileNav(key: string, action: () => void) {
    const now=performance.now();const previous=mobileNavTap.current;const doubleTap=previous?.key===key&&now-previous.at<=360;
    mobileNavTap.current=doubleTap?null:{key,at:now};action();
    if(doubleTap)window.requestAnimationFrame(()=>scrollReaderWindow({top:0,behavior:'smooth'}));
  }

  function toggleQualityPanel() {
    if(!qualityPanelOpen){const rect=qualityButton.current?.getBoundingClientRect();setQualityPanelTop(Math.max(8,(rect?.bottom??48)+8));}
    setQualityPanelOpen((open)=>!open);
  }

  function currentListSnapshot(): ListFilterSnapshot {
    return {onlyUnread:listOnlyUnread,qualityMin:qualityRange[0],qualityMax:qualityRange[1],dateRange};
  }

  function persistModeFilters(nextOnlyFavorites: boolean, state: ModeFilterState) {
    if(nextOnlyFavorites)favoriteModeFilters.current=state;else timelineModeFilters.current=state;
    try { window.localStorage.setItem(nextOnlyFavorites?favoriteFiltersStorageKey:timelineFiltersStorageKey, JSON.stringify(state)); } catch {}
  }

  function applyListFilters(nextOnlyFavorites: boolean, nextCategory: string, snapshot: ListFilterSnapshot) {
    setOnlyUnread(snapshot.onlyUnread);setOnlyFavorites(nextOnlyFavorites);setCategory(nextCategory);
    setQualityRange((current) => current[0] === snapshot.qualityMin && current[1] === snapshot.qualityMax
      ? current : [snapshot.qualityMin, snapshot.qualityMax]);
    setDateRange(snapshot.dateRange);
  }

  function invalidateListRequests() {
    listPositionCleanup.current?.();listPositionCleanup.current=null;
    listRequestGeneration.current++;
    memberLoadQueue.current=[];memberLoadBusy.current=false;
  }

  function openList(nextOnlyFavorites: boolean, nextCategory: string, categorySwitch=false) {
    if(searchScope==='external' || nextOnlyFavorites!==onlyFavorites)closeKeywordSearch();
    const keepProgress=compactProgressView&&!nextOnlyFavorites;
    if(!keepProgress){if(categorySwitch)compact.normal();else compact.reset();}
    const currentState=onlyFavorites?favoriteModeFilters.current:timelineModeFilters.current;
    const nextState=nextOnlyFavorites?(onlyFavorites?currentState:favoriteModeFilters.current):(!onlyFavorites?currentState:timelineModeFilters.current);
    const switched=switchModeList(currentState, listCategory, currentListSnapshot(), nextState, nextCategory);
    persistModeFilters(onlyFavorites, switched.currentState);
    persistModeFilters(nextOnlyFavorites, switched.nextState);
    applyListFilters(nextOnlyFavorites, switched.nextState.category, switched.filters);
    if(authorFilterRef.current)invalidateListRequests();
    timelineSnapshot.current=null;skipNextTimelineFetch.current=false;authorFilterRef.current=null;
    rememberAuthorId();setAuthorFilter(null);setSelected(null);setQualityPanelOpen(false);
    if(!keepProgress&&(window.location.pathname!=='/'||window.location.search))window.history.pushState({},'', '/');
    setView('timeline');
  }

  function closeKeywordSearch() {
    keywordSearch.reset();setSearchInstance(undefined);setSearchScope('local');setSearchOpen(false);setSearchDraft('');setSearchQuery('');setSearchAuthor(null);
  }

  function showAll() {
    closeKeywordSearch();
    openList(false, '全部');
  }

  function showFavorites() {
    openList(true, favoriteModeFilters.current.category);
  }

  function showTimeline() {
    openList(false, timelineModeFilters.current.category);
  }

  function scrollToListTop() {
    scrollReaderWindow({top:0,behavior:'smooth'});
  }

  function handleTimelineTab() {
    mobileNavTap.current=null;
    if(view!=='timeline'||onlyFavorites||authorFilter||detailPage||selected){showTimeline();return;}
    if(window.scrollY>0){scrollToListTop();return;}
    refreshCurrentList('tab');
  }

  function showCategory(next: string) {
    openList(onlyFavorites, next, true);
  }

  function showMobileCategory(next: string) {
    showCategory(next);
  }




  useEffect(() => {
    const context = (document as Document & { modelContext?: { registerTool: (tool: object, options?: { signal?: AbortSignal }) => void | Promise<void> } }).modelContext;
    if (!context?.registerTool) return;
    const lifecycle = new AbortController();
    const register = (tool: object) => void Promise.resolve(context.registerTool(tool, { signal: lifecycle.signal })).catch(() => undefined);
    register({ name: 'mark_post_read', title: t('标记帖子已读'), description: t('按页面中的帖子 ID 将一条帖子标记为已读。'), inputSchema: { type: 'object', properties: { id: { type: 'string' } }, required: ['id'], additionalProperties: false }, annotations: { readOnlyHint: false, untrustedContentHint: false }, execute: (input: unknown) => { const id = String((input as { id?: string }).id ?? ''); return confirmRead([id],true,true).then(ok=>({id,isRead:ok})); } });
    register({ name: 'set_post_favorite', title: t('设置帖子收藏'), description: t('按页面中的帖子 ID 收藏或取消收藏。'), inputSchema: { type: 'object', properties: { id: { type: 'string' }, favorite: { type: 'boolean' } }, required: ['id', 'favorite'], additionalProperties: false }, annotations: { readOnlyHint: false, untrustedContentHint: false }, execute: (input: unknown) => { const value = input as { id?: string; favorite?: boolean }; const id = String(value.id ?? ''); const favorite = value.favorite === true; return toggleFavorite(id,favorite).then(ok=>({id,favorite,ok})); } });
    return () => lifecycle.abort();
  }, []);

  useEffect(() => {
    let requestVersion=0;
    const syncLocation = (resume?: VideoReturn) => {
      detailFromList.current=resume?.fromList ?? false;
      const version=++requestVersion;
      const navigationGeneration=++detailNavigationGeneration.current;
      setReferenceDetailFetch(null);
      const readerRevision=readerMutationRevision.current;
      detailHistoryPushed.current = window.history.state?.silkReaderDetail === true;
      setRawOpen(false);
      setDetailPage(Boolean(detailPageIdFromLocation()));
      setView(viewFromPath(window.location.pathname));
      const previousAuthor=authorFilterRef.current;const nextAuthor=authorHandleFromLocation();
      if (window.location.pathname === '/settings') settingsNavigation.restore();
      const nextId=nextAuthor?authorIdFromLocation():undefined;
      if(previousAuthor!==nextAuthor || nextId!==authorIdRef.current)invalidateListRequests();
      rememberAuthorId(nextId);
      authorFilterRef.current=nextAuthor;setAuthorFilter(nextAuthor);
      const xPostId=postIdFromLocation();
      setGroupDetail(state=>state&&state.focusXId===xPostId&&(state.discussion||window.history.state?.silkAggregateDetail===state.key)?state:null);
      if(previousAuthor&&!nextAuthor&&timelineSnapshot.current){
        const snapshot=timelineSnapshot.current;skipNextTimelineFetch.current=true;
        pendingListPosition.current=snapshot.position;
        applyTimelineSnapshot(snapshot);
      }
      const savedScroll=Number(window.history.state?.silkReaderScrollY);
      if(!nextAuthor&&!xPostId&&Number.isFinite(savedScroll)&&savedScroll>=0)pendingScrollRestore.current=previousAuthor&&!timelineSnapshot.current?0:savedScroll;
      if (resume?.selected) {
        setSelected(mergeConfirmedPost(resume.selected,-1));
        setGroupDetail(resume.group);
        return;
      }
      if(!xPostId){setSelected(null);return;}
      fetch(podcastIdFromKey(xPostId)?`/api/posts/podcast/${xPostId.slice(4)}`:isYouTubePost(xPostId)?`/api/posts/youtube/${encodeURIComponent(xPostId.slice(3))}`:`/api/posts/x/${encodeURIComponent(xPostId)}`).then(async(response)=>{
        if(response.status===404&&podcastIdFromKey(xPostId))throw new Error(t('该单集已不可用。'));
        if(response.status===404&&isYouTubePost(xPostId))throw new Error(t('这个 YouTube 视频已不可用。'));
        if(response.status===404)return null;
        if(!response.ok)throw new Error(`${t('读取帖子失败（')}${response.status}${t('），请重试。')}`);
        return await response.json() as {post?:Record<string,unknown>;threadPosts?:Array<Record<string,unknown>>};
      }).then((data)=>{
        if(version!==requestVersion||navigationGeneration!==detailNavigationGeneration.current||postIdFromLocation()!==xPostId)return;
        if(data===null){setSelected(previewPostForQuote(xPostId));return;}
        const post=parseReaderPostBundle(data,readerRevision);if(!post)throw new Error(t('帖子数据无效，请重试。'));setSelected(post);
        const detail=groupDetailRef.current;
        if(post.unread&&(!detail||detail.focusXId!==xPostId||detail.key!==xPostId||detail.rootReadable))void confirmRead([post.id],true,true);
      }).catch((error)=>{if(version===requestVersion&&navigationGeneration===detailNavigationGeneration.current&&postIdFromLocation()===xPostId){
        if(isYouTubePost(xPostId)||podcastIdFromKey(xPostId)){
          setSelected(null);setLinkRoutingError(error instanceof Error?error.message:t('读取视频失败，请重试。'));
        }else{
          setSelected(previewPostForQuote(xPostId));
          setReferenceDetailFetch({xPostId,status:'failed',error:error instanceof Error?error.message:t('读取帖子失败，请检查网络后重试。')});
        }
      }});
    };
    syncLocation();
    const onPopState = () => {
      const visit = window.history.state?.silkVideoReturn;
      const resume = videoReturns.current.get(visit);
      if (resume) {
        videoReturns.current.delete(visit);
        videoQueueRef.current = resume.playback;
        setVideoSession(resume.playback);
        setVideoBody(Boolean(window.history.state?.silkVideoBody));
        setVideoTranslations(resume.translations);
        syncLocation(resume);
        return;
      }
      if (videoQueueRef.current) {
        setVideoBody(Boolean(window.history.state?.silkVideoBody));
        if (window.history.state?.silkVideo) return;
        collapseVideo(videoQueueRef.current);
        videoQueueRef.current=null;
        setVideoSession(null);
        setVideoTranslations(new Map());
        return;
      }
      if (articleNavigation.current?.onPopState()) return; syncLocation(); };
    window.addEventListener('popstate', onPopState);
    return () => {requestVersion+=1;window.removeEventListener('popstate', onPopState);};
  }, []);

  useEffect(()=>{
    if(!selected?.id||!selected.xPostId||postsPendingTranslation(selected).length===0)return;
    const xPostId=selected.xPostId;let cancelled=false;let timer:number|undefined;
    const poll=async()=>{
      try{
        const response=await fetch(`/api/posts/x/${encodeURIComponent(xPostId)}`);
        if(response.ok){const bundle=await response.json() as {post?:Record<string,unknown>;threadPosts?:Array<Record<string,unknown>>};const current=parsePostBundle(bundle);if(current&&!cancelled){updateTranslatedPost(current);if(current.translation||(current.thread||[]).some((item)=>item.translation))setShowTranslations(true);if(postsPendingTranslation(current).length===0)return;}}
      }catch{}
      if(!cancelled)timer=window.setTimeout(()=>void poll(),1000);
    };
    timer=window.setTimeout(()=>void poll(),500);
    return()=>{cancelled=true;if(timer!==undefined)window.clearTimeout(timer);};
  },[selected?.id,selected?.xPostId,selected?postsPendingTranslation(selected).map((item)=>`${item.id}:${item.translationStatus}`).join(','):'']);

  const startPullRefresh = useCallback(() => {
    const generation=++pullRefreshGeneration.current;
    if(filterRefreshTimer.current!==null)window.clearTimeout(filterRefreshTimer.current);
    filterRefreshTimer.current=null;filterRefreshStartedAt.current=performance.now();
    if(pullResetTimer.current!==null){window.clearTimeout(pullResetTimer.current);pullResetTimer.current=null;}
    pullRefreshingRef.current=true;pullDistanceRef.current=48;
    setRefreshNotice(null);
    if(pullSurface.current){pullSurface.current.style.transition='transform 180ms cubic-bezier(.2,.8,.2,1)';pullSurface.current.style.transform='translate3d(0, 48px, 0)';}
    if(pullIcon.current)pullIcon.current.style.transform='';
    if(pullLabel.current)pullLabel.current.textContent=t('正在刷新…');
    setPullRefreshing(true);
    return generation;
  },[]);

  const finishPullRefresh = useCallback((generation=pullRefreshGeneration.current) => {
    if(generation!==pullRefreshGeneration.current)return;
    if(filterRefreshTimer.current!==null)window.clearTimeout(filterRefreshTimer.current);
    filterRefreshStartedAt.current=null;filterRefreshTimer.current=null;
    pullRefreshingRef.current=false;pullDistanceRef.current=0;setPullRefreshing(false);
    if(pullLabel.current)pullLabel.current.textContent=t('下拉刷新');
    const surface=pullSurface.current;
    if(surface){surface.style.transition='transform 180ms cubic-bezier(.2,.8,.2,1)';surface.style.transform='translate3d(0, 0, 0)';}
    if(pullResetTimer.current!==null)window.clearTimeout(pullResetTimer.current);
    pullResetTimer.current=window.setTimeout(()=>{
      const current=pullSurface.current;
      if(current&&!pullRefreshingRef.current){current.style.transition='';current.style.transform='';current.style.willChange='';}
      pullResetTimer.current=null;
    },200);
  },[]);

  const refreshCurrentList = useCallback((reason: 'pull' | 'tab' = 'pull') => {
    if(videoQueueRef.current||view!=='timeline'||detailPage||(compact.blocked&&compact.mode!=='directory')||selected||imageViewer||pullRefreshingRef.current||loadingPosts||(xSearchVisible&&keywordSearch.state.count===0))return false;
    traceReaderEvent('refresh_request', {reason, scroll: Math.round(window.scrollY)});
    const generation=startPullRefresh();
    void loadReaderPreferences();
    if(compact.mode==='directory')void compact.refreshDirectory().finally(()=>finishPullRefresh(generation));
    else if(compact.inTopic)compact.refreshTopic();
    else setRefreshVersion(value=>value+1);
    return true;
  },[view,detailPage,compact.blocked,compact.mode,compact.inTopic,compact.refreshDirectory,compact.refreshTopic,selected,imageViewer,loadingPosts,loadReaderPreferences,startPullRefresh,finishPullRefresh,xSearchVisible,keywordSearch.state.count]);

  useEffect(() => {
    let startX = 0;
    let startY = 0;
    let tracking = false;
    let axis: 'pending' | 'horizontal' | 'vertical' = 'pending';
    let activeTouchId: number | null = null;
    let animationFrame: number | null = null;
    let pendingDistance = 0;
    const previousHtmlOverscroll=document.documentElement.style.overscrollBehaviorY;
    const previousBodyOverscroll=document.body.style.overscrollBehaviorY;
    document.documentElement.style.overscrollBehaviorY='none';
    document.body.style.overscrollBehaviorY='none';
    const paintPull = (distance: number) => {
      animationFrame = null;
      const surface = pullSurface.current;
      if (!surface) return;
      surface.style.transform = `translate3d(0, ${distance}px, 0)`;
      surface.style.willChange = 'transform';
      if (pullIcon.current) pullIcon.current.style.transform = `rotate(${Math.min(180, distance * 2.8)}deg)`;
      if (pullLabel.current) pullLabel.current.textContent = distance >= pullRefreshThreshold ? t('松开刷新') : t('下拉刷新');
    };
    const queuePull = (distance: number) => {
      pendingDistance = distance;
      if (animationFrame === null) animationFrame = window.requestAnimationFrame(() => paintPull(pendingDistance));
    };
    const resetPull = () => {
      pullDistanceRef.current = 0;
      if (animationFrame !== null) { window.cancelAnimationFrame(animationFrame); animationFrame = null; }
      const surface = pullSurface.current;
      if (surface) { surface.style.transition = 'transform 180ms cubic-bezier(.2,.8,.2,1)'; surface.style.transform = 'translate3d(0, 0, 0)'; }
      if (pullLabel.current) pullLabel.current.textContent = t('下拉刷新');
      if (pullResetTimer.current !== null) window.clearTimeout(pullResetTimer.current);
      pullResetTimer.current = window.setTimeout(() => {
        const current = pullSurface.current;
        if (current && !pullRefreshingRef.current) { current.style.transition = ''; current.style.transform = ''; current.style.willChange = ''; }
        pullResetTimer.current = null;
      }, 200);
    };
    const cancelPull = () => {
      if (!tracking) return;
      tracking = false;
      axis = 'pending';
      activeTouchId = null;
      if (animationFrame !== null) { window.cancelAnimationFrame(animationFrame); animationFrame = null; }
      if (!pullRefreshingRef.current) resetPull();
    };
    const onTouchStart = (event: TouchEvent) => {
      // Gesture ownership is decided at its origin, before child pointer handlers.
      // The filter manages its own vertical drag and horizontal dismiss gesture.
      cancelPull();
      if (event.target instanceof Element && event.target.closest('[data-mobile-category-filter]')) return;
      if (!pullSurface.current?.contains(event.target as Node)) return;
      if (videoQueueRef.current || view !== 'timeline' || detailPage || (compact.blocked && compact.mode !== 'directory') || selected || imageViewer || pullRefreshingRef.current || loadingPosts || (xSearchVisible && keywordSearch.state.count===0) || window.scrollY > 0 || event.touches.length !== 1) return;
      const touch = event.touches[0];
      if (pullResetTimer.current !== null) { window.clearTimeout(pullResetTimer.current); pullResetTimer.current = null; }
      if (pullSurface.current) pullSurface.current.style.transition = 'none';
      startX = touch.clientX; startY = touch.clientY; activeTouchId = touch.identifier; axis = 'pending'; tracking = true;
    };
    const onTouchMove = (event: TouchEvent) => {
      if (!tracking) return;
      if (event.touches.length !== 1 || event.touches[0].identifier !== activeTouchId || window.scrollY > 0 || pullRefreshingRef.current) { cancelPull(); return; }
      const touch = event.touches[0];
      const deltaX = touch.clientX - startX;
      const deltaY = touch.clientY - startY;
      if (axis === 'pending') {
        // Match SwipeablePost/SwipeableGroup's first decisive movement. Once a
        // gesture belongs to a horizontal swipe it can never become a pull.
        if (Math.max(Math.abs(deltaX), Math.abs(deltaY)) < 9) {
          if (deltaY > 0 && Math.abs(deltaY) > Math.abs(deltaX) * 1.2 && event.cancelable) event.preventDefault();
          return;
        }
        axis = Math.abs(deltaX) > Math.abs(deltaY) * 1.15 ? 'horizontal' : 'vertical';
        traceReaderEvent('pull_axis', {reason: axis, dx: Math.round(deltaX), dy: Math.round(deltaY), scroll: Math.round(window.scrollY)});
        if (axis === 'horizontal') { cancelPull(); return; }
      }
      if (deltaY <= 0) { cancelPull(); return; }
      if(pullDistanceRef.current===0)setRefreshNotice(null);
      if (event.cancelable) event.preventDefault();
      const distance = Math.min(88, deltaY * 0.72);
      pullDistanceRef.current = distance; queuePull(distance);
    };
    const onTouchEnd = (event: TouchEvent) => {
      if (!tracking) return;
      if (pullRefreshingRef.current || event.touches.length !== 0 || !Array.from(event.changedTouches).some((touch) => touch.identifier === activeTouchId)) { cancelPull(); return; }
      const finishedTouch=Array.from(event.changedTouches).find((touch)=>touch.identifier===activeTouchId);
      tracking = false;
      axis = 'pending';
      activeTouchId = null;
      if (pullDistanceRef.current >= pullRefreshThreshold) {
        traceReaderEvent('pull_commit', {dx: finishedTouch ? Math.round(finishedTouch.clientX-startX) : undefined, dy: finishedTouch ? Math.round(finishedTouch.clientY-startY) : undefined, scroll: Math.round(window.scrollY)});
        if (animationFrame !== null) { window.cancelAnimationFrame(animationFrame); animationFrame = null; }
        if(!refreshCurrentList())resetPull();
      } else resetPull();
    };
    const onTouchCancel = () => cancelPull();
    document.addEventListener('touchstart', onTouchStart, { capture:true,passive: true });
    document.addEventListener('touchmove', onTouchMove, { capture:true,passive: false });
    document.addEventListener('touchend', onTouchEnd, { capture:true,passive: true });
    document.addEventListener('touchcancel', onTouchCancel, { capture:true,passive: true });
    return () => {
      cancelPull();
      if (animationFrame !== null) window.cancelAnimationFrame(animationFrame);
      document.removeEventListener('touchstart', onTouchStart, true);
      document.removeEventListener('touchmove', onTouchMove, true);
      document.removeEventListener('touchend', onTouchEnd, true);
      document.removeEventListener('touchcancel', onTouchCancel, true);
      document.documentElement.style.overscrollBehaviorY=previousHtmlOverscroll;
      document.body.style.overscrollBehaviorY=previousBodyOverscroll;
    };
  }, [detailPage,imageViewer,loadingPosts,selected,view,compact.blocked,compact.mode,refreshCurrentList,xSearchVisible,keywordSearch.state.count]);

  useEffect(() => {
    if (videoSession || !authorFilter || selected || rawOpen || imageViewer || externalArticle || visibleExternalArticle || view !== 'timeline') return;
    let startX = 0;
    let startY = 0;
    let startedAt = 0;
    let currentX = 0;
    let tracking = false;
    let animationFrame: number | null = null;
    let pendingX = 0;
    let axis: 'pending' | 'horizontal' | 'vertical' = 'pending';
    const paint = (offset: number) => {
      animationFrame = null;
      const surface = authorSwipeSurface.current;
      if (!surface) return;
      surface.style.transform = `translate3d(${offset}px, 0, 0)`;
      surface.style.borderRadius = `${Math.min(26, Math.abs(offset) * 0.1)}px`;
      surface.style.boxShadow = '0 0 36px rgb(0 0 0 / 18%)';
      surface.style.willChange = 'transform, border-radius';
    };
    const queuePaint = (offset: number) => {
      pendingX = offset;
      if (animationFrame === null) animationFrame = window.requestAnimationFrame(() => paint(pendingX));
    };
    const clearStyles = () => {
      const surface = authorSwipeSurface.current;
      if (!surface) return;
      surface.style.transition = '';
      surface.style.transform = '';
      surface.style.borderRadius = '';
      surface.style.boxShadow = '';
      surface.style.willChange = '';
    };
    const settle = (complete: boolean) => {
      tracking = false;
      if (animationFrame !== null) { window.cancelAnimationFrame(animationFrame);animationFrame = null; }
      const surface = authorSwipeSurface.current;
      if (!surface) return;
      surface.style.transition = 'transform 220ms cubic-bezier(.22,1,.36,1), border-radius 220ms ease-out';
      if (complete) {
        const direction = currentX < 0 ? -1 : 1;
        surface.style.transform = `translate3d(${direction * (surface.getBoundingClientRect().width + 32)}px, 0, 0)`;
        surface.style.borderRadius = '28px';
        authorSwipeTimer.current = window.setTimeout(() => { authorSwipeTimer.current = null;closeAuthor(); }, 220);
      } else {
        surface.style.transform = 'translate3d(0, 0, 0)';
        surface.style.borderRadius = '0';
        authorSwipeTimer.current = window.setTimeout(() => { authorSwipeTimer.current = null;clearStyles(); }, 220);
      }
    };
    const onTouchStart = (event: TouchEvent) => {
      if (event.touches.length !== 1) { tracking = false;return; }
      if (authorSwipeTimer.current !== null) { window.clearTimeout(authorSwipeTimer.current);authorSwipeTimer.current = null; }
      startX = event.touches[0].clientX;
      startY = event.touches[0].clientY;
      startedAt = performance.now();
      currentX = 0;
      axis = 'pending';
      tracking = true;
      if (authorSwipeSurface.current) authorSwipeSurface.current.style.transition = 'none';
    };
    const onTouchMove = (event: TouchEvent) => {
      if (!tracking || event.touches.length !== 1) return;
      const deltaX = event.touches[0].clientX - startX;
      const deltaY = event.touches[0].clientY - startY;
      const horizontal = Math.abs(deltaX);
      const vertical = Math.abs(deltaY);
      if (axis === 'pending' && Math.max(horizontal, vertical) >= 10) axis = horizontal > vertical * 1.15 ? 'horizontal' : 'vertical';
      if (axis === 'vertical') { tracking = false;return; }
      if (axis !== 'horizontal') return;
      event.preventDefault();
      currentX = Math.max(-window.innerWidth, Math.min(window.innerWidth, deltaX));
      queuePaint(currentX);
    };
    const onTouchEnd = () => {
      if (!tracking) return;
      if (axis !== 'horizontal') { tracking = false;return; }
      const elapsed = Math.max(1, performance.now() - startedAt);
      const velocity = Math.abs(currentX) / elapsed;
      settle(axis === 'horizontal' && (Math.abs(currentX) >= detailSwipeThreshold || (Math.abs(currentX) >= 36 && velocity >= 0.5)));
    };
    const onTouchCancel = () => { if (tracking && axis === 'horizontal') settle(false);else tracking = false; };
    document.addEventListener('touchstart', onTouchStart, { capture: true, passive: true });
    document.addEventListener('touchmove', onTouchMove, { capture: true, passive: false });
    document.addEventListener('touchend', onTouchEnd, { capture: true, passive: true });
    document.addEventListener('touchcancel', onTouchCancel, { capture: true, passive: true });
    return () => {
      if (animationFrame !== null) window.cancelAnimationFrame(animationFrame);
      document.removeEventListener('touchstart', onTouchStart, true);
      document.removeEventListener('touchmove', onTouchMove, true);
      document.removeEventListener('touchend', onTouchEnd, true);
      document.removeEventListener('touchcancel', onTouchCancel, true);
      if (authorSwipeTimer.current !== null) { window.clearTimeout(authorSwipeTimer.current);authorSwipeTimer.current = null; }
      clearStyles();
    };
  }, [videoSession, authorFilter, imageViewer, rawOpen, selected, view, externalArticle, visibleExternalArticle]);

  useEffect(() => {
    if (videoSession || !selected || detailPage || rawOpen || imageViewer || aiPost || sourceBrowserTarget || externalArticle || detailHeldForArticle) return;
    return bindReaderSheetDrag({
      getSurface: () => detailSurface.current,
      getOverlay: () => document.querySelector<HTMLElement>('[data-slot="sheet-overlay"]'),
      bottom: detailPresentation === 'bottom', onClose: closePost,
    });
  }, [videoSession, aiPost, detailPage, detailPresentation, imageViewer, rawOpen, selected, sourceBrowserTarget, externalArticle, detailHeldForArticle]);

  useEffect(() => {
    // Let the initial preference arrive before warming the original MP4.
    // A failed or stalled settings request must not prevent playback.
    const useDefault = () => setXVideoQuality(value => value ?? 'default');
    const timer = window.setTimeout(useDefault, 2000);
    void loadReaderPreferences().finally(() => { window.clearTimeout(timer); useDefault(); });
    return () => window.clearTimeout(timer);
  }, [loadReaderPreferences]);

  const previousView = useRef(view);
  useEffect(() => {
    const from = previousView.current;
    previousView.current = view;
    if (from === 'settings' && view === 'timeline') void loadReaderPreferences();
  }, [view, loadReaderPreferences]);

  const timelineQuery = useMemo(() => {
    const query = new URLSearchParams(searchingPosts ? '' : contentQuery);
    query.set('limit', String(pageSize));
    if (onlyFavorites) query.set('favorite', '1');
    if (searchingPosts) {
      if (searchAuthor) query.set('subscriptionId', String(searchAuthor.id));
      if (searchQuery) query.set('q', searchQuery);
    } else {
      if (onlyUnread) query.set('unread', '1');
      if (onlyFavorites && favoriteFilter !== 'all') query.set('favoriteKind', favoriteFilter);
      if (dateRange !== 'all') query.set('dateRange', dateRange);
      if (qualityRange[0] !== 0 || qualityRange[1] !== 10) {
        query.set('qualityMin', String(qualityRange[0]));
        query.set('qualityMax', String(qualityRange[1]));
      }
      if (category !== '全部') query.set('category', category);
    }
    return query.toString();
  }, [contentQuery, onlyUnread, onlyFavorites, favoriteFilter, dateRange, qualityRange, category, searchingPosts, searchQuery, searchAuthor]);
  const aggregateQuery = useMemo(() => { const query=new URLSearchParams(onlyFavorites?'':contentQuery);query.set('limit',String(pageSize));query.set('sort',aggregateSort);if(onlyUnread)query.set('unread','1');if(dateRange!=='all')query.set('dateRange',dateRange);if(qualityRange[0]!==0||qualityRange[1]!==10){query.set('qualityMin',String(qualityRange[0]));query.set('qualityMax',String(qualityRange[1]));}if(category!=='全部')query.set('category',category);if(searchQuery)query.set('q',searchQuery);return query.toString(); }, [contentQuery,onlyFavorites,aggregateSort,onlyUnread,dateRange,qualityRange,category,searchQuery]);
  aggregateQueryRef.current=aggregateQuery;
  const postQuery = useMemo(() => authorFilter ? new URLSearchParams({limit:String(pageSize),author:authorFilter,...(authorId ? {userId:authorId} : {})}).toString() : timelineQuery, [authorFilter,authorId,timelineQuery]);
  const xRun=xSearchVisible && keywordSearch.state.count>0 ? keywordSearch.state.id : undefined;
  const listQuery = xRun ? 'phase='+keywordSearch.state.status : compact.listQuery ?? (showingAggregates ? aggregateQuery : postQuery);
  const listPath = xRun ? '/api/reader-search/'+encodeURIComponent(xRun)+'/posts' : compact.listPath ?? (showingAggregates ? '/api/timeline-entries' : '/api/posts');
  // Settings and the list are separate views. Re-read the local preference when returning.
  const diagnostics = useMemo(() => view === 'timeline' && readDebugMode().enabled
    ? new ReadDiagnostics() : undefined, [view, loadedListIdentity]);
  const currentListIdentity=`${listPath}?${listQuery}#${refreshVersion}`;
  // Keep cards during refresh, but never show another query's results while loading.
  const authorListReady = (!authorFilter && !searchingPosts) || loadedListIdentity.startsWith(`${listPath}?${listQuery}#`);
  const toolbarTaps = useMemo(() => toolbarTopGesture(scrollToListTop), [currentListIdentity, view]);
  // The phase triggers a new request, but the loaded cards belong to the same search job.
  const xResultPageReady=Boolean(xRun&&loadedListIdentity.startsWith(`${listPath}?`));
  useLayoutEffect(() => {
    const position=pendingAggregateSwipePosition.current;
    if(!position)return;
    pendingAggregateSwipePosition.current=null;
    if(view!=='timeline'||!showingAggregates||!onlyUnread||currentListIdentity!==position.identity)return;
    const nodes=[...document.querySelectorAll<HTMLElement>('[data-timeline-key]')];
    if(nodes.some(node=>node.dataset.timelineKey===position.groupKey))return;
    const next=position.followingKeys.map(key=>nodes.find(node=>node.dataset.timelineKey===key)).find((node):node is HTMLElement=>Boolean(node));
    if(!next)return;
    const align=()=>{
      if(!next.isConnected||readContext.current.identity!==position.identity)return;
      const toolbarBottom=document.querySelector<HTMLElement>('[data-timeline-toolbar]')?.getBoundingClientRect().bottom??0;
      const targetTop=Math.max(position.groupTop,toolbarBottom);
      const delta=next.getBoundingClientRect().top-targetTop;
      if(Math.abs(delta)>1){adjustingAggregateSwipeScroll.current=true;window.scrollBy({top:delta,behavior:'auto'});}
    };
    // Browser scroll anchoring differs between clients. Measure the surviving
    // card after React removes the group, rather than subtracting its height.
    align();
    let releaseFrame:number|null=null;
    const frame=window.requestAnimationFrame(()=>{
      align();
      releaseFrame=window.requestAnimationFrame(()=>{adjustingAggregateSwipeScroll.current=false;visibleReader.current?.refresh();});
    });
    return()=>{window.cancelAnimationFrame(frame);if(releaseFrame!==null)window.cancelAnimationFrame(releaseFrame);adjustingAggregateSwipeScroll.current=false;};
  },[currentListIdentity,onlyUnread,showingAggregates,view,visibleAggregates]);
  const previousFilterIdentity=useRef<string|null>(null);
  useLayoutEffect(()=>{
    const identity=`${listPath}?${listQuery}`;
    const previous=previousFilterIdentity.current;
    previousFilterIdentity.current=identity;
    if (authorFilter && previous !== identity) {
      setRefreshNotice(null);
      if (pullRefreshingRef.current) finishPullRefresh();
      setLoadingPosts(true);
      setPostsError('');
    }
    if(compact.blocked&&filterRefreshStartedAt.current!==null){
      if(filterRefreshTimer.current!==null){window.clearTimeout(filterRefreshTimer.current);filterRefreshTimer.current=null;}
      filterRefreshStartedAt.current=null;pullRefreshingRef.current=false;pullDistanceRef.current=0;setPullRefreshing(false);
      if(pullSurface.current)pullSurface.current.style.transform='translate3d(0, 0, 0)';
    }
    if(previous===null||previous===identity||view!=='timeline'||authorFilter||compact.blocked||xSearchVisible||skipNextTimelineFetch.current)return;
    startPullRefresh();
  },[listPath,listQuery,view,authorFilter,compact.blocked,xSearchVisible,startPullRefresh,finishPullRefresh]);
  const keywordResults = !authorFilter && searchingPosts && Boolean(searchQuery.trim());
  const feedProgressData=useMemo(()=>{
    const ready=loadedListIdentity===currentListIdentity;
    const keys=showingAggregates?entryOrder.map(entry=>entry.key):posts.map(post=>post.xPostId);
    // These posts entered this unread/favorite window before being removed by
    // confirmed actions. Add them back only while capturing the first count.
    const completedKeys=authorFilter?[]:[...posts.filter(post=>onlyUnread&&!post.unread||onlyFavorites&&!matchesFavorite(post,favoriteFilter)).map(post=>post.xPostId),
      ...(showingAggregates&&onlyUnread?aggregates.filter(group=>!group.entryUnread).map(group=>group.xPostId):[])];
    return {identity:currentListIdentity,keys,completedKeys,total:ready&&(!showingAggregates||timelineSummaryStatus==='ready')
      ? (keywordResults ? (nextCursor ? null : posts.length) : postTotal) : null,
      ready,hasMore:!!nextCursor,loading:loadingPosts,error:!!postsError};
  },[currentListIdentity,loadedListIdentity,showingAggregates,entryOrder,posts,aggregates,authorFilter,onlyUnread,onlyFavorites,favoriteFilter,timelineSummaryStatus,postTotal,nextCursor,loadingPosts,postsError,keywordResults]);
  beforeTopicNavigate.current=()=>{
    if(!compact.inTopic||loadedListIdentity!==currentListIdentity||postsError||(!postsRef.current.length&&!aggregatesRef.current.length))return;
    const toolbarBottom=document.querySelector<HTMLElement>('[data-timeline-toolbar]')?.getBoundingClientRect().bottom??0;
    const article=[...document.querySelectorAll<HTMLElement>('article[data-post-id]')].find(element=>element.getBoundingClientRect().bottom>toolbarBottom);
    const anchor=article?.dataset.postId?{id:article.dataset.postId,offset:article.getBoundingClientRect().top-toolbarBottom}:null;
    const key=`${listPath}?${listQuery}`;
    topicReadingCache.current.delete(key);
    topicReadingCache.current.set(key,{aggregates:[...aggregatesRef.current],members:{...membersByKeyRef.current},order:[...entryOrder],collapsed:new Set(collapsedAggregateKeys),accordion:accordionOpenKey,progress:copyFeedProgress(topicProgressState.current),completed:new Set(topicCompletedIds),posts:[...postsRef.current],retained:new Set(autoReadRetainedRef.current),nextCursor,total:postTotal,unreadTotal,anchor,savedAt:Date.now()});
    while(topicReadingCache.current.size>12)topicReadingCache.current.delete(topicReadingCache.current.keys().next().value!);
  };
  topicReadingReady.current=compact.inTopic&&loadedListIdentity===currentListIdentity;
  compactListIdentity.current=compact.blocked?'blocked':`${listPath}?${listQuery}`;
  readContext.current={diagnostics,identity:currentListIdentity,onlyUnread:onlyUnread||compact.inTopic,inTopic:compact.inTopic,author:Boolean(authorFilter)||xSearchVisible,aggregates:showingAggregates,favorites:onlyFavorites,favoriteFilter,topicScope:compact.inTopic?{base:listPath.replace(/\/entries$/,''),viewToken:new URLSearchParams(listQuery).get('viewToken')!}:null};

  function eligibleForAutoRead(id: string) {
    return /^\d+$/.test(id) && !autoReadFailed.current.has(id) &&
      !autoReadInFlight.current.has(id) && !readWrites.current.isRestoringUnread(id);
  }

  useEffect(() => {
    if (videoSession || !autoReadEnabled || view !== 'timeline' || selected || aiPost || imageViewer ||
        externalArticle || visibleExternalArticle || sourceBrowserTarget || compact.blocked ||
        loadedListIdentity !== currentListIdentity || !pullSurface.current) return;
    const navigation = topicNavigationGeneration.current;
    const listReader = observeVisibleReads({
      surface: pullSurface.current,
      header: document.querySelector<HTMLElement>('[data-timeline-toolbar]'),
      footer: document.querySelector<HTMLElement>('[data-reader-mobile-nav]'),
      diagnostics,
      ready: () => readContext.current.identity === loadedListIdentity &&
        !adjustingAggregateSwipeScroll.current && !restoringListPosition.current &&
        (!compact.inTopic || (navigation === topicNavigationGeneration.current && topicReadingReady.current &&
          !topicRestorePending.current && !readWrites.current.isRestoringUnread(readContext.current.topicScope?.base ?? ''))),
      eligible: eligibleForAutoRead,
      onVisible: ids => { void confirmRead(ids, true, true, true); },
    });
    visibleReader.current = listReader;
    return () => { listReader.dispose(); visibleReader.current = null; };
  }, [videoSession, autoReadEnabled, view, selected, aiPost, imageViewer, externalArticle, visibleExternalArticle,
    sourceBrowserTarget, compact.blocked, compact.inTopic, loadedListIdentity, currentListIdentity, diagnostics]);

  function aggregateMembersOpen(key:string) {
    return aggregateTheme(aggregateStyle,densityClasses).accordion?accordionOpenKey===key:!collapsedAggregateKeys.has(key);
  }
  function ordinaryListReadIds() {
    const loaded=showingAggregates?[...visiblePosts,...visibleAggregates.filter(group=>group.rootMatches&&group.localPostId).map(group=>({id:String(group.localPostId),unread:group.rootUnread})),...visibleAggregates.filter(group=>aggregateMembersOpen(group.xPostId)).flatMap(group=>(membersByKey[group.xPostId]?.posts??[]).filter(post=>post.treeReadable!==false))]:visiblePosts;
    return [...new Set(loaded.filter(post=>post.unread).map(post=>Number(post.id)))];
  }
  async function readOrdinaryList() {
    if(listReadPending.current||nextCursor||loadingPosts||postsError||compact.blocked||compact.inTopic||authorFilter||onlyFavorites)return;
    const ids=ordinaryListReadIds();if(!ids.length)return;
    const identity=compactListIdentity.current;listReadPending.current=true;setListReadBusy(true);setListReadError('');
    try {
      if(!await confirmRead(ids.map(String),true))throw new Error();
      if(compactListIdentity.current===identity){setAutoReadRetained(new Set());setRefreshVersion(value=>value+1);}
    } catch {setListReadError(t('列表一键已读提交失败，请重试。'));}
    finally {listReadPending.current=false;setListReadBusy(false);}
  }
  const qualityStatsQuery = useMemo(()=>{const query=new URLSearchParams(showingAggregates?aggregateQuery:timelineQuery);query.delete('qualityMin');query.delete('qualityMax');query.set('qualityStats','1');query.set('limit','1');return query.toString();},[aggregateQuery,showingAggregates,timelineQuery]);

  useEffect(()=>{
    if(!compact.inTopic&&compact.mode!=='directory'&&!compactProgressView)return;
    // Topic membership responses omit global category stats; keep the ordinary sidebar usable.
    const controller=new AbortController(),query=new URLSearchParams(searchingPosts?timelineQuery:aggregateQuery);query.set('limit','1');
    fetch(`${searchingPosts?'/api/posts':'/api/timeline-entries'}?${query}`,{signal:controller.signal}).then(async response=>{if(!response.ok)throw new Error();return await response.json() as {categoryStats?:unknown};}).then(data=>{if(!controller.signal.aborted&&Array.isArray(data.categoryStats))setCategoryStats(parseCategoryStats(data.categoryStats));}).catch(()=>undefined);
    return()=>controller.abort();
  },[compact.inTopic,compact.mode,compactProgressView,searchingPosts,aggregateQuery,timelineQuery]);

  useEffect(()=>{
    if(!qualityPanelOpen||authorFilter)return;
    const controller=new AbortController();setQualityStatsLoading(true);
    fetch(`${showingAggregates?'/api/timeline-entries':'/api/posts'}?${qualityStatsQuery}`,{signal:controller.signal}).then(async(response)=>{if(!response.ok)throw new Error();return await response.json() as {qualityStats?:Array<{score?:unknown;count?:unknown}>;unscoredCount?:unknown};}).then((data)=>{const next=Array(11).fill(0) as number[];for(const item of data.qualityStats??[]){const score=Number(item.score);const count=Number(item.count);if(Number.isInteger(score)&&score>=0&&score<=10&&Number.isInteger(count)&&count>=0)next[score]=count;}setQualityCounts(next);setQualityUnscored(Math.max(0,Number(data.unscoredCount)||0));}).catch((error)=>{if((error as Error).name!=='AbortError'){setQualityCounts(Array(11).fill(0));setQualityUnscored(0);}}).finally(()=>{if(!controller.signal.aborted)setQualityStatsLoading(false);});
    return()=>controller.abort();
  },[qualityPanelOpen,authorFilter,qualityStatsQuery,showingAggregates]);

  useEffect(()=>{
    if(view==='settings'||authorFilter||pendingScrollRestore.current!==null)return;
    pendingListScrollReset.current=true;
    scrollReaderWindow({top:0,behavior:'auto'});
  },[authorFilter,listQuery]);
  useEffect(()=>{
    if(!authorFilter&&skipNextTimelineFetch.current&&loadedListIdentity===currentListIdentity)return;
    setAutoReadRetained(new Set());autoReadFailed.current.clear();setAutoReadFailures(new Set());
  },[listQuery,refreshVersion]);

  useEffect(() => {
    invalidateListRequests();
    const requestGeneration=listRequestGeneration.current;
    if(compact.blocked){setPosts([]);setAggregates([]);setMembersByKey({});setNextCursor(null);setLoadingPosts(false);return;}
    if(xSearchVisible&&!xRun){
      setLoadingPosts(false);
      if(pullRefreshingRef.current)finishPullRefresh();
      return;
    }
    const topicCacheKey=`${listPath}?${listQuery}`;
    const cachedTopic=compact.inTopic?topicReadingCache.current.get(topicCacheKey):undefined;
    if(cachedTopic&&Date.now()-cachedTopic.savedAt<23*60*60*1000){
      const restored=cachedTopic.posts.map(post=>mergeConfirmedPost(post,-1));
      const retained=new Set([...cachedTopic.retained,...restored.filter(post=>!post.unread).map(post=>post.id)]);
      postsRef.current=restored;autoReadRetainedRef.current=retained;
      setPosts(restored);setAggregates(cachedTopic.aggregates.map(group=>mergeConfirmedGroup(group,-1)));
      setMembersByKey(Object.fromEntries(Object.entries(cachedTopic.members).map(([key,state])=>[key,{...state,posts:state.posts.map(post=>mergeConfirmedPost(post,-1))}])));setEntryOrder(cachedTopic.order);setCollapsedAggregateKeys(new Set(cachedTopic.collapsed));setAccordionOpenKey(cachedTopic.accordion);topicProgressState.current=copyFeedProgress(cachedTopic.progress);topicProgressState.current.identity=currentListIdentity;setTopicCompletedIds(new Set(cachedTopic.completed));setAutoReadRetained(retained);
      setNextCursor(cachedTopic.nextCursor);setPostTotal(cachedTopic.total);setUnreadTotal(compact.selectedTopic?.unreadCount??cachedTopic.unreadTotal);setLoadedListIdentity(currentListIdentity);setPostsError('');setLoadingPosts(false);
      pendingScrollRestore.current=null;pendingListScrollReset.current=false;compact.takeScrollRestore();
      topicRestorePending.current=true;finishPullRefresh();
      const href=window.location.href,navigationGeneration=topicNavigationGeneration.current;let cancelled=false;
      window.requestAnimationFrame(()=>window.requestAnimationFrame(()=>{
        if(cancelled||requestGeneration!==listRequestGeneration.current||navigationGeneration!==topicNavigationGeneration.current||window.location.href!==href||authorFilterRef.current||postIdFromLocation())return;
        const anchor=cachedTopic.anchor;
        const article=anchor?[...document.querySelectorAll<HTMLElement>('article[data-post-id]')].find(element=>element.dataset.postId===anchor.id):undefined;
        const toolbarBottom=document.querySelector<HTMLElement>('[data-timeline-toolbar]')?.getBoundingClientRect().bottom??0;
        const top=article&&anchor?Math.max(0,window.scrollY+article.getBoundingClientRect().top-toolbarBottom-anchor.offset):0;
        scrollReaderWindow({top,behavior:'auto'});
        window.requestAnimationFrame(()=>{if(!cancelled&&navigationGeneration===topicNavigationGeneration.current){topicRestorePending.current=false;visibleReader.current?.refresh();}});
      }));
      return()=>{cancelled=true;topicRestorePending.current=false;};
    }
    if(compact.inTopic){topicReadingCache.current.delete(topicCacheKey);topicProgressState.current=createFeedProgress();setTopicCompletedIds(new Set());}
    const restoreCached=!authorFilter&&skipNextTimelineFetch.current&&loadedListIdentity===currentListIdentity;
    skipNextTimelineFetch.current=false;
    if(restoreCached){
      if(timelineSnapshot.current){applyTimelineSnapshot(timelineSnapshot.current);timelineSnapshot.current=null;}
      setLoadingPosts(false);setTimelineSummaryStatus('ready');finishPullRefresh();
      if(pendingScrollRestore.current===null)return;
      const top=pendingScrollRestore.current,href=window.location.href;
      pendingScrollRestore.current=null;pendingListScrollReset.current=false;
      let cancelled=false;
      const position=pendingListPosition.current;pendingListPosition.current=null;
      if(position){
        restoringListPosition.current=true;
        const cleanup=restoreListPosition(position,()=>!cancelled&&requestGeneration===listRequestGeneration.current&&window.location.href===href&&!authorFilterRef.current&&!postIdFromLocation(),document,window,()=>{restoringListPosition.current=false;visibleReader.current?.refresh();});
        listPositionCleanup.current=cleanup;
        return()=>{cancelled=true;cleanup();};
      }
      // The cached list is already rendered; restore without requesting a new first page.
      window.requestAnimationFrame(()=>{
        if(cancelled)return;
        window.requestAnimationFrame(()=>{
          if(!cancelled&&requestGeneration===listRequestGeneration.current&&window.location.href===href&&!authorFilterRef.current&&!postIdFromLocation())scrollReaderWindow({top,behavior:'auto'});
        });
      });
      return()=>{cancelled=true;};
    }
    if(!authorFilter&&pendingScrollRestore.current!==null&&timelineSnapshot.current){pendingScrollRestore.current=0;pendingListPosition.current=null;timelineSnapshot.current=null;}
    const identity=`${listPath}?${listQuery}`;
    const previous=previousListFetch.current;
    const reason=previous===null?'mount':previous.identity!==identity?'filter':previous.version!==refreshVersion?'refresh':'repeat';
    // Changing just the selected category does not invalidate the other counts.
    // Keep pinned options stable until the fresh summary arrives.
    const categoryScope = listPath+'?'+listQuery.split('&').filter(part=>!part.startsWith('category=')).join('&');
    previousListFetch.current={identity,version:refreshVersion,categoryScope};
    traceReaderEvent('list_fetch', {reason, version:refreshVersion, scroll:Math.round(window.scrollY)});
    const controller=new AbortController();setLoadingPosts(true);setPostsError('');setNextCursor(null);setTailCursor(null);setPostsRefreshRequired(false);
    if(showingAggregates&&!compact.inTopic){
      setTimelineSummaryStatus('loading');
      if(previous?.categoryScope!==categoryScope)setCategoryStats(null);
    }
    const requestRevision=readerMutationRevision.current;
    const refreshGeneration=view==='timeline'&&!detailPage&&!xSearchVisible&&(!authorFilter||authorListReady)?startPullRefresh():pullRefreshGeneration.current;
    readerJson<{posts?:Array<Record<string,unknown>>;entries?:Array<Record<string,unknown>>;total?:number;unreadTotal?:number;nextCursor?:string|null;tailCursor?:string|null;categoryStats?:unknown;summaryContext?:string}>(`${listPath}?${listQuery}${(showingAggregates&&!compact.inTopic)?'&includeSummary=0':''}`,controller.signal).then((data)=>{
      if(controller.signal.aborted||requestGeneration!==listRequestGeneration.current)return;
      const nextUnreadTotal=Number(data.unreadTotal)||0;
      if(showingAggregates){
        if(!Array.isArray(data.entries))throw new Error();
        const parsed=parseAggregatePage(data.entries);
        // Set the default only for a fresh reading window. Read/statistics
        // updates must not collapse retained members or undo an explicit toggle.
        setCollapsedAggregateKeys(new Set(parsed.aggregates.filter(group=>group.matchedCount===0).map(group=>group.xPostId)));
        setAggregates(groups=>parsed.aggregates.map(incoming=>{
          if(requestRevision===readerMutationRevision.current)return incoming;
          const group=mergeConfirmedGroup(incoming,requestRevision);
          const current=groups.find(item=>item.xPostId===group.xPostId);
          return current?{...group,rootUnread:current.rootUnread,entryUnread:current.entryUnread,unreadCount:current.unreadCount,matchedUnreadCount:current.matchedUnreadCount}:group;
        }));
        setPosts(parsed.posts.map(post=>mergeConfirmedPost(post,requestRevision)));setEntryOrder(parsed.entryOrder);
        setMembersByKey(Object.fromEntries(Object.entries(parsed.membersByKey).map(([key,state])=>[key,{...state,posts:state.posts.map(post=>mergeConfirmedPost(post,requestRevision))}])));
      }else{
        if(!Array.isArray(data.posts))throw new Error();
        setPosts(data.posts.map(item=>mergeConfirmedPost(parsePost(item),requestRevision)));
        setAggregates([]);
        setMembersByKey({});
      }
      if((authorFilter||requestRevision===readerMutationRevision.current)&&(!showingAggregates||compact.inTopic)){
        setPostTotal(Number(data.total)||0);
        if(requestRevision===readerMutationRevision.current)setUnreadTotal(nextUnreadTotal);
      }
      setLoadedListIdentity(currentListIdentity);if(!compact.inTopic&&!showingAggregates)setCategoryStats(parseCategoryStats(data.categoryStats));setNextCursor(typeof data.nextCursor==='string'?data.nextCursor:null);if(data.tailCursor)setTailCursor(data.tailCursor);
      // Only a fresh first page supersedes local edits. Pagination, statistics
      // and returning from an author must not discard a retained category.
      if(!authorFilter||!timelineSnapshot.current)setCategoryEdits(edits=>edits.size
        ?new Map([...edits].filter(([,edit])=>edit.revision>requestRevision)):edits);
      if((showingAggregates&&!compact.inTopic)&&typeof data.summaryContext==='string')setTimelineSummaryRequest({identity:currentListIdentity,token:data.summaryContext});
      const compactScrollTop=compact.inTopic?compact.takeScrollRestore():null;
      if(!authorFilter&&(pendingScrollRestore.current!==null||compactScrollTop!==null||pendingListScrollReset.current)){
        const top=pendingScrollRestore.current??compactScrollTop??0,href=window.location.href;
        pendingScrollRestore.current=null;pendingListScrollReset.current=false;
        window.requestAnimationFrame(()=>window.requestAnimationFrame(()=>{
          if(!controller.signal.aborted&&requestGeneration===listRequestGeneration.current&&window.location.href===href&&!authorFilterRef.current&&!postIdFromLocation()){scrollReaderWindow({top,behavior:'auto'});}
        }));
      }
      const loadIdentity=`${listPath}?${listQuery}#${refreshVersion}`;
      if(!xSearchVisible&&unreadNoticeEnabled&&compact.mode==='normal'&&lastNotifiedListLoad.current!==loadIdentity){
        lastNotifiedListLoad.current=loadIdentity;
        if(!showingAggregates&&Number.isInteger(data.unreadTotal))setRefreshNotice({unreadTotal:nextUnreadTotal,time:new Intl.DateTimeFormat(locale(),{hour:'2-digit',minute:'2-digit',hour12:false}).format(new Date())});
      }
    }).catch((error)=>{
      if(controller.signal.aborted||requestGeneration!==listRequestGeneration.current||(error as Error).name==='AbortError')return;
      if((!authorFilter||!authorListReady)&&(!xSearchVisible||!xResultPageReady)){setPosts([]);setAggregates([]);setMembersByKey({});setPostTotal(0);setNextCursor(null);}
      if(xSearchVisible&&xRun)setLoadedListIdentity(currentListIdentity);
      setPostsError((error as Error).name==='TimeoutError'?t('加载超时，请稍后重试。'):showingAggregates?t('聚合列表加载失败，请稍后重试。'):t('帖子加载失败，请稍后重试。'));
    }).finally(()=>{if(!controller.signal.aborted&&requestGeneration===listRequestGeneration.current){setLoadingPosts(false);if(pullRefreshingRef.current){const elapsed=filterRefreshStartedAt.current===null?400:performance.now()-filterRefreshStartedAt.current;const finish=()=>finishPullRefresh(refreshGeneration);if(elapsed<400)filterRefreshTimer.current=window.setTimeout(finish,400-elapsed);else finish();}}});
    return()=>controller.abort();
  },[listPath,listQuery,refreshVersion,showingAggregates,compact.blocked,xSearchVisible,xRun,startPullRefresh,finishPullRefresh]);

  useEffect(()=>{
    if(!(showingAggregates&&!compact.inTopic)||!timelineSummaryRequest||timelineSummaryRequest.identity!==currentListIdentity)return;
    const controller=new AbortController(),generation=listRequestGeneration.current;
    const query=new URLSearchParams(listQuery);query.set('summaryOnly','1');query.set('summaryContext',timelineSummaryRequest.token);
    const current=()=>!controller.signal.aborted&&generation===listRequestGeneration.current;
    let retryTimer:number|undefined,attempts=0;
    const run=()=>{
      const revision=readerMutationRevision.current;
      setTimelineSummaryStatus('loading');
      readerJson<{total:number;unreadTotal:number;categoryStats:unknown;updatesAvailable?:boolean}>(`/api/timeline-entries?${query}`,controller.signal).then(data=>{
        if(!current())return;
        if(revision!==readerMutationRevision.current||readPendingCounts.current.size||actionLocks.current.size){setTimelineSummaryStatus('stale');requestListStatsRefresh();return;}
        if(!Number.isInteger(data.total)||!Number.isInteger(data.unreadTotal))throw new Error();
        setPostTotal(data.total);setUnreadTotal(data.unreadTotal);setCategoryStats(parseCategoryStats(data.categoryStats));setTimelineSummaryStatus('ready');
        if(data.updatesAvailable)setTimelineUpdatesIdentity(currentListIdentity);
        if(unreadNoticeEnabled&&compact.mode==='normal')setRefreshNotice({unreadTotal:data.unreadTotal,time:new Intl.DateTimeFormat(locale(),{hour:'2-digit',minute:'2-digit',hour12:false}).format(new Date())});
      }).catch(()=>{if(current()){setTimelineSummaryStatus('stale');if(++attempts<2)retryTimer=window.setTimeout(run,1500);}});
    };
    run();
    return()=>{controller.abort();window.clearTimeout(retryTimer);};
  },[showingAggregates,timelineSummaryRequest,currentListIdentity,listQuery,timelineSummaryRetry]);

  useEffect(()=>{
    if(keywordResults||compact.inTopic||!pendingListStatsRefresh.current||pendingActions.size||authorFilter||view!=='timeline'||compact.blocked)return;
    const controller=new AbortController(),query=new URLSearchParams(listQuery);query.set('limit','1');query.delete('cursor');if(showingAggregates)query.set('summaryOnly','1');
    if(showingAggregates&&timelineSummaryRequest?.identity===currentListIdentity){query.set('summaryContext',timelineSummaryRequest.token);query.set('summaryRefresh','1');}
    const identity=currentListIdentity,href=window.location.href,generation=listRequestGeneration.current,revision=readerMutationRevision.current;
    const groupKeys=showingAggregates?aggregatesRef.current.filter(group=>pendingAggregateStatsRefresh.current.has(group.xPostId)).map(group=>group.xPostId):[];
    const current=()=>!controller.signal.aborted&&!readPendingCounts.current.size&&!actionLocks.current.size&&generation===listRequestGeneration.current&&revision===readerMutationRevision.current&&identity===readContext.current.identity&&window.location.href===href&&!authorFilterRef.current;
    // Refresh only the filtered statistics. Never replace the restored reading
    // window or its pagination cursor with this one-row response.
    fetch(`${listPath}?${query}`,{signal:controller.signal}).then(async response=>{if(!response.ok)throw new Error();return await response.json() as {total?:number;unreadTotal?:number;categoryStats?:unknown;updatesAvailable?:boolean};}).then(async data=>{
      if(!current())return;
      if(!Number.isInteger(data.total)||!Number.isInteger(data.unreadTotal))throw new Error();
      const summaries=new Map<string,{memberCount:number;unreadCount:number;matchedCount:number;matchedUnreadCount:number;rootUnread:boolean;entryUnread:boolean;rootMatches:boolean;rootParticipates:boolean;dateCutoff:string|null}>();
      // Unknown member IDs can belong to any saved group. Refresh summaries
      // sequentially; these one-row probes never replace loaded member pages.
      for(const key of groupKeys){
        if(!current())return;
        const memberQuery=new URLSearchParams(query);memberQuery.delete('summaryContext');memberQuery.delete('summaryRefresh');memberQuery.delete('dateRange');
        const cutoff=aggregatesRef.current.find(group=>group.xPostId===key)?.dateCutoff;
        if(cutoff)memberQuery.set('dateCutoff',cutoff);
        const response=await fetch(`/api/timeline-entries/${encodeURIComponent(key)}/members?${memberQuery}`,{signal:controller.signal});
        if(!response.ok)throw new Error();
        const result=await response.json() as {actualCount?:number;actualUnreadCount?:number;aggregate?:{memberCount?:number;unreadCount?:number;rootUnread?:boolean;entryUnread?:boolean;rootMatches?:boolean;rootParticipates?:boolean;dateCutoff?:string|null}|null};
        if(!current())return;
        const values=[result.aggregate?.memberCount,result.aggregate?.unreadCount,result.actualCount,result.actualUnreadCount];
        if(values.some(value=>!Number.isInteger(value)||Number(value)<0))throw new Error();
        summaries.set(key,{memberCount:Number(values[0]),unreadCount:Number(values[1]),matchedCount:Number(values[2]),matchedUnreadCount:Number(values[3]),rootUnread:result.aggregate?.rootUnread===true,entryUnread:result.aggregate?.entryUnread===true,rootMatches:result.aggregate?.rootMatches===true,rootParticipates:result.aggregate?.rootParticipates===true,dateCutoff:result.aggregate?.dateCutoff??null});
      }
      if(!current())return;
      if(summaries.size){
        const retained=new Set(autoReadRetainedRef.current);
        const updated=aggregatesRef.current.map(group=>{const summary=summaries.get(group.xPostId);if(!summary)return group;if(!summary.entryUnread)retained.add(`agg:${group.xPostId}`);else retained.delete(`agg:${group.xPostId}`);return {...group,...summary};});
        aggregatesRef.current=updated;autoReadRetainedRef.current=retained;setAggregates(updated);setAutoReadRetained(retained);
        for(const key of summaries.keys())pendingAggregateStatsRefresh.current.delete(key);
      }
      setPostTotal(Math.max(0,Number(data.total)));setUnreadTotal(Math.max(0,Number(data.unreadTotal)));
      if(showingAggregates&&data.updatesAvailable)setTimelineUpdatesIdentity(identity);
      if(!compact.inTopic&&Array.isArray(data.categoryStats))setCategoryStats(parseCategoryStats(data.categoryStats));
      pendingListStatsRefresh.current=false;if(showingAggregates)setTimelineSummaryStatus('ready');
    }).catch(()=>{if(current())setReaderActionError(t('列表统计刷新失败，请下拉刷新重试。'));});
    return()=>controller.abort();
  },[listStatsRefreshVersion,pendingActions,keywordResults,authorFilter,currentListIdentity,listPath,listQuery,view,compact.blocked,selected?.xPostId,detailPage,timelineSummaryRequest]);

  const loadMore=useCallback(async()=>{
    if(!nextCursor||loadingPosts||compact.blocked||postsRefreshRequired)return;const identity=`${listPath}?${listQuery}`;const requestIdentity=currentListIdentity;const requestGeneration=listRequestGeneration.current;const requestRevision=readerMutationRevision.current;setLoadingPosts(true);setPostsError('');
    try{
      const data=await readerJson<{posts?:Array<Record<string,unknown>>;entries?:Array<Record<string,unknown>>;total?:number;unreadTotal?:number;nextCursor?:string|null;tailCursor?:string|null;updatesAvailable?:boolean}>(`${listPath}?${listQuery}&cursor=${encodeURIComponent(nextCursor)}`);
      if(requestGeneration!==listRequestGeneration.current||compactListIdentity.current!==identity||readContext.current.identity!==requestIdentity)return;
      if(data.nextCursor===nextCursor)throw new Error(t('分页未前进，请重试'));
      if(showingAggregates){
        if(!Array.isArray(data.entries))throw new Error();
        if(data.updatesAvailable)setTimelineUpdatesIdentity(requestIdentity);
        // A backward move can repeat an entry, even with a different single/group
        // role. Do not replace its existing body, member cursor or folded state.
        const existingKeys=new Set([...entryOrder.map(entry=>entry.key),...postsRef.current.map(post=>post.xPostId),...aggregatesRef.current.map(group=>group.xPostId)]);
        const freshEntries=data.entries.filter(item=>{const key=String(item.key??item.xPostId);if(existingKeys.has(key))return false;existingKeys.add(key);return true;});
        const parsed=parseAggregatePage(freshEntries);const incoming=parsed.aggregates.map(group=>mergeConfirmedGroup(group,requestRevision));
        const emptyNewKeys=incoming.filter(group=>group.matchedCount===0).map(group=>group.xPostId);
        if(emptyNewKeys.length)setCollapsedAggregateKeys(current=>new Set([...current,...emptyNewKeys]));
        setEntryOrder(current=>{const keys=new Set(current.map(item=>item.key));return [...current,...parsed.entryOrder.filter(item=>!keys.has(item.key))];});
        setPosts(current=>{const ids=new Set(current.map(post=>post.id));return [...current,...parsed.posts.filter(post=>!ids.has(post.id)).map(post=>mergeConfirmedPost(post,requestRevision))];});
        setAggregates((current)=>{const ids=new Set(current.map((item)=>item.xPostId));return [...current,...incoming.filter((item)=>!ids.has(item.xPostId))];});
        setMembersByKey((current)=>({...current,...Object.fromEntries(Object.entries(parsed.membersByKey).filter(([key])=>!current[key]).map(([key,state])=>[key,{...state,posts:state.posts.map(post=>mergeConfirmedPost(post,requestRevision))}]))}));
      }else{
        if(!Array.isArray(data.posts))throw new Error();
        const incoming=data.posts.map(item=>mergeConfirmedPost(parsePost(item),requestRevision));
        setPosts((current)=>{const ids=new Set(current.map((post)=>post.id));return [...current,...incoming.filter((post)=>!ids.has(post.id))];});
      }
      if(requestRevision===readerMutationRevision.current){if(Number.isInteger(data.total))setPostTotal(Math.max(0,Number(data.total)));if(Number.isInteger(data.unreadTotal))setUnreadTotal(Math.max(0,Number(data.unreadTotal)));}setNextCursor(typeof data.nextCursor==='string'?data.nextCursor:null);if(data.tailCursor)setTailCursor(data.tailCursor);
    }catch(error){
      if(requestGeneration!==listRequestGeneration.current||compactListIdentity.current!==identity||readContext.current.identity!==requestIdentity)return;
      const issue=error as Error&{status?:number;code?:string};
      if(['INVALID_CURSOR','TIMELINE_REFRESH_REQUIRED','READER_VERSION_EXPIRED'].includes(issue.code??'')){setPostsRefreshRequired(true);setPostsError(issue.message||t('分页已失效，请刷新列表'));}
      else setPostsError(issue.name==='TimeoutError'?t('加载超时，请稍后重试。'):showingAggregates?t('更早的聚合组加载失败，请点击重试。'):t('更早的帖子加载失败，请点击重试。'));
    }finally{if(requestGeneration===listRequestGeneration.current&&compactListIdentity.current===identity&&readContext.current.identity===requestIdentity)setLoadingPosts(false);}
  },[nextCursor,loadingPosts,listPath,listQuery,currentListIdentity,showingAggregates,compact.blocked,postsRefreshRequired,entryOrder]);

  useEffect(()=>{const marker=loadMoreMarker.current;if(!marker||!nextCursor||postsError)return;const observer=new IntersectionObserver((entries)=>{if(entries[0]?.isIntersecting)void loadMore();},{rootMargin:'600px 0px'});observer.observe(marker);return()=>observer.disconnect();},[loadMore,nextCursor,postsError]);

  const loadAggregateMembers = useCallback(async (xPostId: string, cursor?: string | null, reload = false) => {
    const topicScope=readContext.current.topicScope;
    const requestedAggregateQuery=aggregateQuery;
    const requestIdentity=currentListIdentity;
    const requestGeneration=listRequestGeneration.current;
    const requestRevision=readerMutationRevision.current;
    const requestedRange: [number,number]=[qualityRange[0],qualityRange[1]];
    const requestedUnread=onlyUnread;
    const current=membersByKeyRef.current[xPostId];
    if(current?.loading) return;
    if(!cursor && current && !current.error && !reload) return;
    setMembersByKey((items)=>({...items,[xPostId]:{posts:current?.posts??[],nextCursor:current?.nextCursor??null,loading:true,error:''}}));
    try{
      const query=new URLSearchParams(topicScope?'':contentQuery);query.set('limit','50');
      if(requestedUnread)query.set('unread','1');
      if(requestedRange[0]!==0||requestedRange[1]!==10){query.set('qualityMin',String(requestedRange[0]));query.set('qualityMax',String(requestedRange[1]));}
      if(category!=='全部')query.set('category',category);
      if(searchQuery)query.set('q',searchQuery);
      const cutoff=aggregatesRef.current.find(group=>group.xPostId===xPostId)?.dateCutoff;
      if(cutoff)query.set('dateCutoff',cutoff);
      if(cursor)query.set('cursor',cursor);
      if(topicScope){for(const key of [...query.keys()])if(!['limit','cursor'].includes(key))query.delete(key);query.set('viewToken',topicScope.viewToken);}
      const path=topicScope?`${topicScope.base}/groups/${encodeURIComponent(xPostId)}/members`:`/api/timeline-entries/${encodeURIComponent(xPostId)}/members`;
      const data=await readerJson<{posts?:Array<Record<string,unknown>>;nextCursor?:string|null;updatesAvailable?:boolean;actualCount?:unknown;actualUnreadCount?:unknown;aggregate?:Record<string,unknown>|null}>(`${path}?${query}`);
      if(!Array.isArray(data.posts)||cursor&&data.nextCursor===cursor)throw new Error();
      if(requestGeneration!==listRequestGeneration.current||onlyUnreadRef.current!==requestedUnread||aggregateQueryRef.current!==requestedAggregateQuery||readContext.current.identity!==requestIdentity)return;
      if(data.updatesAvailable)setTimelineUpdatesIdentity(requestIdentity);
      const incoming=data.posts.map(item=>mergeConfirmedPost(parsePost(item),requestRevision));
      setMembersByKey((items)=>{
        const previous=items[xPostId];
        const existing=reload?[]:previous?.posts??[];
        const ids=new Set(existing.map((post)=>post.id));
        return {...items,[xPostId]:{posts:[...existing,...incoming.filter((post)=>!ids.has(post.id))],nextCursor:topicScope&&aggregatesRef.current.find(group=>group.xPostId===xPostId)?.matchedUnreadCount===0?null:typeof data.nextCursor==='string'?data.nextCursor:null,loading:false,error:''}};
      });
      if(data.aggregate&&requestRevision===readerMutationRevision.current){
        const parsed=parseAggregate(data.aggregate);
        if(parsed)setAggregates((groups)=>groups.map((group)=>group.xPostId===xPostId?{...parsed,matchedCount:Number.isInteger(data.actualCount)?Math.max(0,Number(data.actualCount)):group.matchedCount,matchedUnreadCount:Number.isInteger(data.actualUnreadCount)?Math.max(0,Number(data.actualUnreadCount)):group.matchedUnreadCount}:group));
      }
    }catch(error){
      const issue=error as Error&{code?:string};
      const refreshRequired=['INVALID_CURSOR','TIMELINE_REFRESH_REQUIRED','READER_VERSION_EXPIRED'].includes(issue.code??'');
      if(topicScope&&aggregatesRef.current.find(group=>group.xPostId===xPostId)?.matchedUnreadCount===0)return;
      if(requestGeneration===listRequestGeneration.current&&readContext.current.identity===requestIdentity)setMembersByKey((items)=>({...items,[xPostId]:{posts:items[xPostId]?.posts??[],nextCursor:items[xPostId]?.nextCursor??null,loading:false,refreshRequired,error:refreshRequired?t('跟帖分页已失效，请刷新列表'):t('跟帖加载失败，尚未加载完')}}));
    }
  },[contentQuery,aggregateQuery,currentListIdentity,onlyUnread,qualityRange,category,searchQuery]);

  const enqueueMemberLoad = useCallback((xPostId: string) => {
    if(!xPostId||memberLoadQueue.current.includes(xPostId))return;
    const current=membersByKeyRef.current[xPostId];
    if(current)return;
    memberLoadQueue.current.push(xPostId);
    const generation=listRequestGeneration.current;
    const pump=()=>{
      if(generation!==listRequestGeneration.current||memberLoadBusy.current)return;
      const next=memberLoadQueue.current.shift();
      if(!next)return;
      memberLoadBusy.current=true;
      void loadAggregateMembers(next).finally(()=>{if(generation!==listRequestGeneration.current)return;memberLoadBusy.current=false;pump();});
    };
    pump();
  },[loadAggregateMembers]);

  useEffect(()=>{
    if(!showingAggregates){memberLoadQueue.current=[];return;}
    const keys=visibleAggregates.map((group)=>group.xPostId);
    if(keys[0])enqueueMemberLoad(keys[0]);
    if(keys[1])enqueueMemberLoad(keys[1]);
  },[enqueueMemberLoad,showingAggregates,visibleAggregates]);

  useEffect(()=>{
    if(!showingAggregates)return;
    const nodes=[...document.querySelectorAll<HTMLElement>('[data-aggregate-key]')];
    if(nodes.length===0)return;
    const observer=new IntersectionObserver((entries)=>{
      const visible=entries.filter((entry)=>entry.isIntersecting).map((entry)=>(entry.target as HTMLElement).dataset.aggregateKey).filter((key):key is string=>Boolean(key));
      for(const key of visible){
        enqueueMemberLoad(key);
        const index=visibleAggregates.findIndex((group)=>group.xPostId===key);
        if(index>=0&&visibleAggregates[index+1])enqueueMemberLoad(visibleAggregates[index+1].xPostId);
      }
    },{rootMargin:'400px 0px'});
    nodes.forEach((node)=>observer.observe(node));
    return()=>observer.disconnect();
  },[enqueueMemberLoad,showingAggregates,visibleAggregates]);

  const applyGroupSwipe = useCallback(async (group: AggregatePost, markingRead: boolean, prepared?:PreparedGroupRead): Promise<boolean> => {
    const swipeScrollY=window.scrollY;
    const context=prepared?.context??{...readContext.current};
    const topicScope=prepared?prepared.topicScope:context.topicScope;
    let write=topicScope&&readWrites.current.begin([topicScope.base],markingRead);
    if(topicScope&&!write)return false;
    const loaded=[...(membersByKeyRef.current[group.xPostId]?.posts??[]).filter(post=>post.treeReadable!==false),...(group.rootMatches&&group.localPostId?[headerPostFromAggregate(group)]:[])];
    const loadedKeys=new Set(loaded.map(post=>`read:${post.id}`));
    const release=trackReadPending([`group:${group.xPostId}`,...loadedKeys]);
    let releaseScope=()=>{};
    const groupPath=topicScope?`${topicScope.base}/groups/${encodeURIComponent(group.xPostId)}`:`/api/timeline-entries/${encodeURIComponent(group.xPostId)}`;
    const filters=prepared?.filters??{...(topicScope?{}:contentFilters),unread:onlyUnread,category:category==='全部'?undefined:category,qualityMin:qualityRange[0],qualityMax:qualityRange[1],search:searchQuery,dateCutoff:group.dateCutoff};
    try {
      // Resolve the intended scope once. Every write attempt reuses those exact IDs.
      const scope=prepared?.scope??(!markingRead&&(onlyUnread||context.inTopic)?{ids:[...new Set(loaded.map(post=>Number(post.id)))],unreadIds:loaded.filter(post=>post.unread).map(post=>Number(post.id))}:
        await (await requestReaderAction(`${groupPath}/read-scope`,{filters,...(topicScope?{viewToken:topicScope.viewToken}:{})},actionRetryCountRef.current,{method:'POST'})).json() as {ids:number[];unreadIds:number[]});
      releaseScope=trackReadPending(scope.ids.map(id=>`read:${id}`).filter(key=>!loadedKeys.has(key)));
      if(!topicScope)write=readWrites.current.begin(scope.ids.map(String),markingRead);
      if(!write){setReaderActionError(t('有帖子正在标为未读，请稍后重试'));return false;}
      if(write.wait)await write.wait;
      const requestRevision=readerMutationRevision.current;
      const response=await requestReaderAction(`${groupPath}/read`,{isRead:markingRead,filters,ids:scope.ids,...(topicScope?{viewToken:topicScope.viewToken}:{})},actionRetryCountRef.current);
      const result=await response.json() as ConfirmedAggregateRead&{ids:number[]};
      if(!Array.isArray(result.ids)||!Array.isArray(result.groups)||!Array.isArray(result.memberships))throw new Error(t('聚合确认结果无效'));
      // Only existing IDs confirmed by the server may change locally. In
      // particular, deleted IDs are never presented as successfully marked.
      const intended=new Set(scope.ids);
      const confirmedIds=[...new Set(result.ids.filter(id=>intended.has(id)))].map(String);
      const confirmedSet=new Set(confirmedIds);
      const aggregateResult={...result,memberships:result.memberships.filter(item=>confirmedSet.has(String(item.id)))};
      const currentPosts=new Map([...postsRef.current,...Object.values(membersByKeyRef.current).flatMap(state=>state.posts)].map(post=>[post.id,post]));
      const loadedDelta=confirmedIds.filter(id=>currentPosts.get(id)?.unread===markingRead).length*(markingRead?-1:1);
      const sameContext=context.identity===readContext.current.identity;
      const summary=aggregateResult.groups.find(item=>item.xPostId===group.xPostId);
      if(!topicScope&&markingRead&&sameContext&&readerMutationRevision.current!==requestRevision){
        // A concurrent single-post response carries no counts. Reconcile
        // only groups where another confirmed read may be absent from this
        // snapshot, using the timeline's existing statistics refresh.
        for(const item of aggregatesRef.current){
          if(!aggregateResult.groups.some(result=>result.xPostId===item.xPostId))continue;
          const others=(membersByKeyRef.current[item.xPostId]?.posts??[]).map(post=>post.id);
          if(item.localPostId)others.push(String(item.localPostId));
          if(others.some(id=>!confirmedSet.has(id)&&(confirmedReaderFields.current.get(id)?.revision??0)>requestRevision
            &&confirmedReaderFields.current.get(id)?.unread===false))pendingAggregateStatsRefresh.current.add(item.xPostId);
        }
      }
      applyConfirmedRead(confirmedIds,markingRead,false,context,sameContext?aggregateResult:undefined);
      const groupStillUnread=aggregatesRef.current.find(item=>item.xPostId===group.xPostId)?.entryUnread;
      if(sameContext&&context.aggregates&&context.onlyUnread&&markingRead&&summary&&!groupStillUnread&&Math.abs(window.scrollY-swipeScrollY)<12){
        const nodes=[...document.querySelectorAll<HTMLElement>('[data-timeline-key]')];
        const node=nodes.find(item=>item.dataset.timelineKey===group.xPostId);
        const rect=node?.getBoundingClientRect();
        const toolbarBottom=document.querySelector<HTMLElement>('[data-timeline-toolbar]')?.getBoundingClientRect().bottom??0;
        if(node&&rect&&rect.bottom>toolbarBottom&&rect.top<window.innerHeight){
          // Masonry cards have separate wrappers; follow logical list order.
          const followingKeys=nodes.slice(nodes.indexOf(node)+1).map(item=>item.dataset.timelineKey).filter((key):key is string=>Boolean(key));
          if(followingKeys.length)pendingAggregateSwipePosition.current={groupKey:group.xPostId,followingKeys,groupTop:rect.top,identity:context.identity};
        }
      }
      if(sameContext&&!context.aggregates){
        const initialUnread=new Set(scope.unreadIds.map(String));
        const actualDelta=confirmedIds.filter(id=>initialUnread.has(id)===markingRead).length*(markingRead?-1:1);
        setUnreadTotal(value=>Math.max(0,value+actualDelta-loadedDelta));
      }
      return true;
    } catch {setReaderActionError(t('聚合已读状态保存失败，请重试'));return false;} finally {releaseScope();release();write?.finish();if(!markingRead)visibleReader.current?.refresh();}
  },[contentFilters,onlyUnread,category,qualityRange,searchQuery]);

  const requestGroupSwipe = useCallback(async (group: AggregatePost, isRead: boolean, visibleContextIds: number[] = []): Promise<boolean> => {
    if(!isRead)return applyGroupSwipe(group,false);
    const identity=readContext.current.identity;
    const topicScope=readContext.current.topicScope;
    const groupPath=topicScope?`${topicScope.base}/groups/${encodeURIComponent(group.xPostId)}`:`/api/timeline-entries/${encodeURIComponent(group.xPostId)}`;
    const release=trackReadPending([`group:${group.xPostId}`]);
    try {
      const filters={...(topicScope?{}:contentFilters),unread:onlyUnread,category:category==='全部'?undefined:category,qualityMin:qualityRange[0],qualityMax:qualityRange[1],search:searchQuery,dateCutoff:group.dateCutoff};
      const scope=await (await requestReaderAction(`${groupPath}/read-scope`,{filters,memberRevision:group.memberRevision,...(topicScope?{viewToken:topicScope.viewToken}:{})},actionRetryCountRef.current,{method:'POST'})).json() as PreparedGroupRead['scope'];
      if(identity!==readContext.current.identity)return false;
      const loadedIds=new Set((membersByKeyRef.current[group.xPostId]?.posts??[]).map(post=>Number(post.id)));
      const loadedCount=scope.ids.filter(id=>id!==scope.rootId&&loadedIds.has(id)).length;
      const matchedCount=scope.ids.filter(id=>id!==scope.rootId).length;
      const scopedIds=new Set(scope.ids);
      const contextIds=topicScope?[]:visibleContextIds.filter(id=>!scopedIds.has(id));
      if(scope.ids.length+contextIds.length>5000){setReaderActionError(t('跟帖范围超过 5000 条，请缩小筛选范围后重试'));return false;}
      const prepared={scope:{...scope,ids:[...scope.ids,...contextIds],unreadIds:[...scope.unreadIds,...contextIds]},filters,topicScope,context:{...readContext.current}};
      if(scope.changed||loadedCount<matchedCount){setAggregateReadConfirmation({group:{...group,matchedCount},loadedCount,visibleContextCount:contextIds.length,isRead,prepared});return false;}
      return applyGroupSwipe(group,true,prepared);
    }catch{setReaderActionError(t('无法确认整组已读范围，请重试'));return false;}finally{release();}
  },[applyGroupSwipe,contentFilters,onlyUnread,category,qualityRange,searchQuery]);

  const applyPostSwipe = useCallback((post: Post, action: PostSwipeAction) => {
    return confirmRead([post.id],action==='toggle-read'?post.unread:true);
  },[]);

  function syncAggregateHeader(post: Post) {
    setGroupDetail(state=>state&&state.root.xPostId===post.xPostId?{...state,root:post}:state);
    setAggregates((groups)=>groups.map((group)=>{
      if(group.xPostId!==post.xPostId)return group;
      const links=[...group.links];
      for(const link of post.links){
        const index=links.findIndex((item)=>item.url===link.url);
        if(index<0)links.push(link);else links[index]={...links[index],...link};
      }
      return{
        ...group,
        fetched:true,
        authorName:post.author||group.authorName,
        handle:post.handle||group.handle,
        initials:post.initials||group.initials,
        avatarUrl:post.avatarUrl||group.avatarUrl,
        time:post.time||group.time,
        fullTime:post.fullTime||group.fullTime,
        summary:post.text.slice(0,280),
        text:post.text,
        contentTruncated:post.contentTruncated,
        originalLength:post.contentTruncated?Math.max(group.originalLength,[...post.text].length):[...post.text].length,
        sourceLanguage:post.sourceLanguage||group.sourceLanguage,
        translation:post.translation,translationTarget:post.translationTarget,
        translationCursor:post.translationCursor,
        translationStatus:post.translationStatus,
        translationManual:post.translationManual,
        translationError:post.translationError,
        favorite:post.favorite,favoriteKind:post.favoriteKind,
        sourceUrl:post.sourceUrl||group.sourceUrl,
        media:post.media.length>0?post.media:group.media,
        links:links.slice(0,4),
        localPostId:post.id?Number(post.id):group.localPostId,
      };
    }));
  }

  async function fetchAggregateRoot(group: AggregatePost) {
    const readerRevision=readerMutationRevision.current;
    const navigationGeneration=detailNavigationGeneration.current;
    const xPostId=group.xPostId;
    if(group.fetched)return;
    try{
      const load=aggregateFetches[xPostId]?.paused?referencePostLoader.current.resume:referencePostLoader.current.resolve;
      const data=await load(xPostId,(progress)=>{
        setAggregateFetches((current)=>({...current,[xPostId]:progress}));
      });
      const post=parseReaderPostBundle(data,readerRevision);if(!post)throw new Error(t('原推数据无效'));
      syncAggregateHeader(post);
      setGroupDetail((current)=>current?.root.xPostId===xPostId?{...current,root:post}:current);
      setPosts((items)=>items.map((item)=>item.id===post.id?post:item));
      if(navigationGeneration===detailNavigationGeneration.current&&postIdFromLocation()===xPostId)setSelected((current)=>current?.xPostId===post.xPostId?post:current);
      setAggregateFetches((current)=>{const next={...current};delete next[xPostId];return next;});
    }catch(error){
      const state:AggregateFetchState=error instanceof ReferencePostPollingPaused?{...error.progress,paused:true}:{status:'failed',error:error instanceof Error?error.message:t('原推抓取失败')};
      setAggregateFetches((current)=>({...current,[xPostId]:state}));
    }
  }

  function openPost(post: Post, presentation: DetailPresentation = 'bottom', markRead=true) {
    if (!selected) detailFromList.current=true;
    setGroupDetail(null);
    detailNavigationGeneration.current+=1;setReferenceDetailFetch(null);
    setDetailRefetch(null);
    const next = post;
    if(detailPage){
      window.history.pushState({silkReaderDetailPage:true},'',`/posts/${post.xPostId}`);
      scrollReaderWindow({top:0,behavior:'auto'});
    }else{
      const url=new URL(window.location.href);url.searchParams.set('post',post.xPostId);
      window.history.pushState({ ...window.history.state, silkReaderDetail: true }, '', `${url.pathname}${url.search}${url.hash}`);
      detailHistoryPushed.current = true;
    }
    setDetailPresentation(presentation);
    if (post.podcast && !currentMini() && navigator.userActivation?.isActive !== false) void playPodcast(post);
    setSelected(next);
    if(markRead&&post.unread)void confirmRead([post.id],true,true);
  }

  async function loadReferenceDetail(xPostId:string,resume=false) {
    const readerRevision=readerMutationRevision.current;
    const navigationGeneration=++detailNavigationGeneration.current;
    const isCurrent=()=>navigationGeneration===detailNavigationGeneration.current&&postIdFromLocation()===xPostId;
    try{
      const load=resume?referencePostLoader.current.resume:referencePostLoader.current.load;
      const data=await load(xPostId,(progress)=>{
        if(isCurrent())setReferenceDetailFetch({xPostId,...progress});
      });
      if(!isCurrent())return;
      const post=parseReaderPostBundle(data,readerRevision);if(!post)throw new Error(t('原推数据无效'));
      setSelected(post);setPosts((items)=>items.map((item)=>item.id===post.id?post:item));syncAggregateHeader(post);
      setReferenceDetailFetch(null);
      const detail=groupDetailRef.current;
      if(post.unread&&(!detail||detail.focusXId!==xPostId||detail.key!==xPostId||detail.rootReadable))void confirmRead([post.id],true,true);
    }catch(error){
      if(isCurrent())setReferenceDetailFetch(error instanceof ReferencePostPollingPaused
        ?{xPostId,...error.progress,paused:true}:{xPostId,status:'failed',error:error instanceof Error?error.message:t('原推补抓失败')});
    }
  }

  async function navigateToReference(quote:QuotePost,initialPost?:Post) {
    setGroupDetail(null);
    if(!quote.xPostId)return;
    const xPostId=quote.xPostId;
    const aggregate=aggregates.find((group)=>group.xPostId===xPostId);
    // Repeated taps/retry on the same reference must not add duplicate Back steps.
    if(postIdFromLocation()!==xPostId){
      if(detailPage){
        window.history.pushState({silkReaderDetailPage:true},'',`/posts/${xPostId}`);
        scrollReaderWindow({top:0,behavior:'auto'});
      }else{
        const url=new URL(window.location.href);url.searchParams.set('post',xPostId);
        window.history.pushState({...window.history.state,silkReaderDetail:true},'',`${url.pathname}${url.search}${url.hash}`);
        detailHistoryPushed.current=true;
      }
    }
    setDetailPresentation('bottom');setRawOpen(false);setReferenceResolution(null);setDetailRefetch(null);setSelected(initialPost??previewPostForQuote(xPostId,quote));
    if(!initialPost&&aggregate&&!aggregate.fetched)void fetchAggregateRoot(aggregate);
    await loadReferenceDetail(xPostId);
  }

  async function openReplyParent(post:Post) {
    // replyParent is a shallow publicPostBase: read its own detail before traversing further.
    await navigateToReference({...post,mediaUrls:[]},post);
  }

  async function refetchDetail(post:Post) {
    const readerRevision=readerMutationRevision.current;
    if(!/^\d+$/.test(post.xPostId)||detailRefetch?.status==='fetching')return;
    const xPostId=post.xPostId;
    const detailToken=groupDetailRef.current?.token;
    const stillOpen=()=>postIdFromLocation()===xPostId||(detailToken!==undefined&&groupDetailRef.current?.token===detailToken);
    setDetailRefetch({xPostId,status:'fetching'});
    try{
      const iid=await chooseCollector('fetch_post')
      if(!iid||!stillOpen()){setDetailRefetch(null);return}
      let response=await fetch(`/api/posts/x/${encodeURIComponent(xPostId)}/resolve?force=1&collectorInstanceId=${iid}`,{method:'POST'});
      if(!response.ok)throw new Error((await response.json().catch(()=>null))?.error||t('无法提交重抓任务'));
      for(let attempt=0;attempt<60;attempt+=1){
        const result=await response.json() as {status?:string;error?:string;post?:Record<string,unknown>;threadPosts?:Array<Record<string,unknown>>};
        if(!stillOpen())return;
        if(result.status==='failed')throw new Error(result.error||t('重抓失败'));
        if(result.status==='ready'&&result.post){
          const refreshed=parseReaderPostBundle(result,readerRevision);if(!refreshed)throw new Error(t('重抓结果无效'));
          const next=refreshed;
          if(next.xPostId!==xPostId){
            if(detailPage)window.history.replaceState(window.history.state,'',`/posts/${next.xPostId}`);
            else{
              const url=new URL(window.location.href);url.searchParams.set('post',next.xPostId);
              window.history.replaceState(window.history.state,'',`${url.pathname}${url.search}${url.hash}`);
            }
          }
          setSelected(current=>current?.xPostId===xPostId?next:current);
          setGroupDetail(state=>state?{...state,root:state.root.xPostId===xPostId?next:state.root,posts:state.posts.map(item=>item.xPostId===xPostId?next:item)}:state);
          setPosts((items)=>items.filter((item)=>item.xPostId!==xPostId||next.xPostId===xPostId).map((item)=>item.id===next.id?next:item));
          setMembersByKey((current)=>Object.fromEntries(Object.entries(current).map(([key,state])=>[key,{...state,posts:state.posts.filter((item)=>item.xPostId!==xPostId||next.xPostId===xPostId).map((item)=>item.id===next.id?next:item)}])));
          syncAggregateHeader(next);
          reloadDiscussion(n=>n+1);
          setDetailRefetch({xPostId:next.xPostId,status:'success'});
          offerRetranslation(next);
          return;
        }
        await new Promise((resolve)=>window.setTimeout(resolve,1500));
        response=await fetch(`/api/posts/x/${encodeURIComponent(xPostId)}/resolve`);
        if(!response.ok)throw new Error(t('查询重抓结果失败'));
      }
      throw new Error(t('重抓超时，请稍后重试'));
    }catch(error){if(stillOpen())setDetailRefetch({xPostId,status:'failed',error:error instanceof Error?error.message:t('重抓失败')});}
  }

  async function routeInlineTarget(target: import('@/lib/article-navigation').ArticleTarget) {
    const generation=++linkRouteGeneration.current;
    const location=window.location.href;
    const historyState=window.history.state;
    setLinkRoutingError('');
    setLinkRoutingSource(articleTarget(target)?.url??'');
    try {
      const links=collectPostLinks([...posts,...aggregates,...(groupDetail?[groupDetail.root,...groupDetail.posts]:[]),...Object.values(membersByKey).flatMap(state=>state.posts),...(selected?[selected]:[])]);
      const result=await resolvePostLink(target,links,async url=>{
        const response=await fetch(`/api/links/resolve?url=${encodeURIComponent(url)}`,{cache:'no-store'});
        if(!response.ok)throw new Error(t('无法安全解析短链接，请重试。'));
        const data=await response.json();return data.url;
      });
      if(generation!==linkRouteGeneration.current||window.location.href!==location||window.history.state!==historyState)return;
      if(result.kind==='article')articleNavigation.current?.open(result.target);
      else if(result.kind==='post')void navigateToReference({xPostId:result.xPostId,sourceUrl:result.target.url,author:t('原推作者'),handle:'',text:'',contentTruncated:false,mediaUrls:[],links:[]});
      else if(result.kind==='external')openSourceBrowser(result.target.url);
    } catch(error) { if(generation===linkRouteGeneration.current&&window.location.href===location&&window.history.state===historyState)setLinkRoutingError(error instanceof Error?error.message:t('无法打开此链接，请重试。')); }
  }

  async function openReference(quote:QuotePost|'repost',parent:Post) {
    const readerRevision=readerMutationRevision.current;
    // Only an explicit link click opens an article. The card and its button target the post.
    if(quote!=='repost'&&quote.xPostId){void navigateToReference(quote);return;}
    const isRepost=quote==='repost'||quote===parent.repost;
    if(!parent.xPostId||referenceResolution?.status==='fetching')return;
    if(postIdFromLocation()!==parent.xPostId)openPost(parent);
    setReferenceResolution({parentXPostId:parent.xPostId,status:'fetching'});
    const generation=++detailNavigationGeneration.current;
    const isCurrent=()=>generation===detailNavigationGeneration.current&&postIdFromLocation()===parent.xPostId;
    try{
      const data=await referencePostLoader.current.resolve(parent.xPostId,undefined,isRepost?'repost':undefined);
      if(!isCurrent())return;
      const refreshed=parseReaderPostBundle(data,readerRevision);
      if(!refreshed)throw new Error(t('原推数据无效'));
      // Resolving a pure repost can return the original directly.
      if(isRepost&&refreshed.xPostId!==parent.xPostId){
        void navigateToReference({...refreshed,mediaUrls:[]},refreshed);
        return;
      }
      const target=isRepost?refreshed.repost:refreshed.quote;
      if(!target?.xPostId||target.xPostId===parent.xPostId)throw new Error(t('暂未获取原推 ID'));
      setPosts(items=>items.map(item=>item.id===refreshed.id?refreshed:item));
      setSelected(refreshed);
      void navigateToReference(target);
    }catch(error){
      if(!isCurrent())return;
      const message=error instanceof Error?error.message:t('原推补抓失败');
      setReferenceResolution(message==='已取消补抓'?null:{parentXPostId:parent.xPostId,status:'failed',error:message});
    }
  }

  function applyTimelineSnapshot(snapshot:TimelineSnapshot) {
        feedProgressState.current=snapshot.feedProgress?copyFeedProgress(snapshot.feedProgress):createFeedProgress();
        postsRef.current=snapshot.posts;aggregatesRef.current=snapshot.aggregates;membersByKeyRef.current=snapshot.membersByKey;
        autoReadRetainedRef.current=snapshot.autoReadRetained;autoReadFailed.current=new Set(snapshot.autoReadFailures);
        setEntryOrder(snapshot.entryOrder??[]);setPosts(snapshot.posts);setAggregates(snapshot.aggregates);setMembersByKey(snapshot.membersByKey);
        setPostTotal(snapshot.postTotal);setUnreadTotal(snapshot.unreadTotal);setNextCursor(snapshot.nextCursor);setCategoryStats(snapshot.categoryStats);
        setLoadedListIdentity(snapshot.loadedListIdentity);setPostsError(snapshot.postsError);setPostsRefreshRequired(snapshot.postsRefreshRequired===true);setLoadingPosts(false);
        setAutoReadRetained(snapshot.autoReadRetained);setAutoReadFailures(new Set(snapshot.autoReadFailures));
        setExpandedPostBodies(snapshot.expandedPostBodies);setExpandedLinkLists(snapshot.expandedLinkLists);
  }

  function openAuthor(post: Post) {
    const handle=post.podcast ? podcastPrefix+post.podcast.pid : post.youtubeChannelId ? youtubePostPrefix+post.youtubeChannelId : post.handle.trim() || (post.xAuthorId?'@'+post.xAuthorId:'');
    if(!post.podcast&&!post.youtubeChannelId&&!/^@?[A-Za-z0-9_]{1,32}$/.test(handle))return;
    openAuthorTimeline(handle, Boolean(post.podcast || post.youtubeChannelId), 'post', post.xAuthorId);
  }

  function openSourceAuthor(handle: string,userId?:string) {
    settingsNavigation.remember();
    compact.reset();
    closeKeywordSearch();
    openAuthorTimeline(handle, true, 'settings',userId);
  }

  function openAuthorTimeline(handle: string, exact: boolean, source: 'post' | 'settings' | 'video' = 'post',userId?:string) {
    const sameAuthor = authorIdRef.current===userId && (exact ? authorFilterRef.current===handle : authorFilterRef.current?.toLowerCase()===handle.toLowerCase());
    if(source === 'post' && sameAuthor){
      if(selected)closePost();
      return;
    }
    if(source === 'settings') timelineSnapshot.current=null;
    else if(!authorFilterRef.current){
      // Never cache an unfinished first page or revive an abandoned member request.
      const savedMembers=Object.fromEntries(Object.entries(membersByKey).flatMap(([key,state])=>
        state.loading&&state.posts.length===0&&!state.nextCursor?[]:[[key,{...state,loading:false}]]));
      timelineSnapshot.current=loadedListIdentity===currentListIdentity?{
        onlyUnread,onlyFavorites,favoriteFilter,showingAggregates,position:captureListPosition(document,window),
        entryOrder,feedProgress:copyFeedProgress(feedProgressState.current),posts,aggregates,membersByKey:savedMembers,postTotal,unreadTotal,nextCursor,categoryStats,loadedListIdentity,postsError,postsRefreshRequired,
        autoReadRetained:new Set(autoReadRetained),autoReadFailures:new Set(autoReadFailed.current),
        expandedPostBodies:new Set(expandedPostBodies),expandedLinkLists:new Set(expandedLinkLists),
      }:null;
    }
    if(source !== 'video' || !sameAuthor) invalidateListRequests();
    skipNextTimelineFetch.current=false;pendingScrollRestore.current=null;pendingListPosition.current=null;
    if (source !== 'settings') window.history.replaceState({...window.history.state,silkReaderScrollY:window.scrollY},'',window.location.href);
    const url=new URL(window.location.href);url.pathname='/';url.searchParams.delete('post');url.searchParams.set('author',handle);
    if(userId)url.searchParams.set('userId',userId);else url.searchParams.delete('userId');
    rememberAuthorId(userId);
    window.history.pushState({silkReaderAuthor:true},'',`${url.pathname}${url.search}`);
    detailNavigationGeneration.current+=1;setReferenceDetailFetch(null);
    authorFilterRef.current=handle;detailHistoryPushed.current=false;setRawOpen(false);setSelected(null);setDetailPage(false);setAuthorFilter(handle);setView('timeline');
  }

  function closeAuthor() {
    if(window.history.state?.silkReaderAuthor)window.history.back();
    else{invalidateListRequests();authorFilterRef.current=null;window.history.replaceState({},'', '/');rememberAuthorId();setAuthorFilter(null);setSelected(null);setView('timeline');}
  }

  function changeAuthorCategory(category: string) {
    if (!authorChannel?.manageable || authorCategorySave.current) return;
    const { key, id, collectorInstanceId } = authorChannel;
    setReaderActionError('');
    setAuthorCategorySaving(true);

    async function save() {
      try {
        const response = await fetch(`${channelEndpoint}/${id}` + (collectorInstanceId?'?collectorInstanceId='+collectorInstanceId:''), {
          method: 'PATCH',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify({ category }),
          signal: AbortSignal.timeout(15000),
        });
        if (!response.ok) throw new Error();

        setAuthorChannel(current => current?.key === key && current.id === id ? { ...current, category } : current);
        window.dispatchEvent(new Event(podcastAuthorId ? 'podcast-sources-changed' : 'youtube-sources-changed'));
        if (!podcastAuthorId && authorFilterRef.current === key)
          setRefreshVersion(value => value + 1);
      } catch {
        if (authorFilterRef.current === key) setReaderActionError(t('默认分类保存失败，请重试'));
      } finally {
        authorCategorySave.current = null;
        setAuthorCategorySaving(false);
      }
    }
    authorCategorySave.current = save();
  }

  async function toggleAuthorBlock() {
    const handle=authorFilterRef.current;
    if(!handle||authorBlockSaving)return;
    if (authorChannelId) {
      if (!authorChannel?.manageable) return;
      setAuthorBlockSaving(true);
      try {
        const response = await fetch(`${channelEndpoint}/${authorChannel.id}` + (authorChannel.collectorInstanceId?'?collectorInstanceId='+authorChannel.collectorInstanceId:''), {
          method: 'PATCH', headers: { 'content-type': 'application/json' },
          body: JSON.stringify({ enabled: authorBlocked }),
        });
        if (!response.ok) throw new Error();
        if (authorFilterRef.current === handle) {
          setAuthorBlocked(!authorBlocked);
          setSubscriptionRevision(n=>n+1);
        }
      } catch {
        if (authorFilterRef.current === handle) setReaderActionError(t('频道采集状态保存失败，请重试'));
      } finally {
        if (authorFilterRef.current === handle) setAuthorBlockSaving(false);
      }
      return;
    }
    const authorName=posts.find((post)=>post.handle.toLowerCase()===handle.toLowerCase())?.author;
    setAuthorBlockSaving(true);
    try{
      const response=authorBlocked
        ?await fetch(`/api/blocked-authors?handle=${encodeURIComponent(handle)}` + (authorId?'&userId='+authorId:''),{method:'DELETE'})
        :await fetch('/api/blocked-authors',{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify({authorHandle:handle,authorName,userId:authorId})});
      if(!response.ok)throw new Error();
      if(authorIdRef.current===authorId&&authorFilterRef.current?.toLowerCase()===handle.toLowerCase())setAuthorBlocked((blocked)=>!blocked);
    }catch{
      if(authorIdRef.current===authorId&&authorFilterRef.current?.toLowerCase()===handle.toLowerCase())
        setReaderActionError(t('作者屏蔽状态保存失败，请重试'));
    }finally{
      if(authorIdRef.current===authorId&&authorFilterRef.current?.toLowerCase()===handle.toLowerCase())setAuthorBlockSaving(false);
    }
  }

  async function refreshAuthor() {
    const handle = authorFilterRef.current;
    if (!handle || ['queued', 'fetching', 'classifying', 'waiting_collector'].includes(authorFetch.status)) return;
    if (authorChannelId) {
      if (authorBlocked || !authorChannel?.manageable) return;
      const request = { status: 'submitting', key: handle } as const;
      setAuthorJob(request);
      const finish = (result: AuthorFetchState) => {
        setAuthorJob(current => current === request ? {...result, key: handle} : current);
      };
      try {
        const response = await fetch(`${channelEndpoint}/channel/${encodeURIComponent(authorChannelId)}/refresh`, { method: 'POST' });
        const result = await response.json() as AuthorFetchState;
        if (!response.ok) throw new Error(result.error || t('频道补抓请求失败'));
        finish(result);
      } catch (error) {
        finish({ status: 'failed', error: error instanceof Error ? error.message : t('频道补抓失败') });
      }
      return;
    }
    const endpoint = `/api/authors/${encodeURIComponent(handle.replace(/^@/, ''))}/refresh`;
    const sameAuthor = () => authorIdRef.current===authorId && authorFilterRef.current?.toLowerCase() === handle.toLowerCase();
    let captured = false;
    setAuthorFetch({ status: 'queued' });
    try {
      const iid=await chooseCollector('fetch_author')
      if(!sameAuthor())return
      if(!iid){setAuthorFetch({status:'idle'});return}
      let response = await fetch(endpoint+'?collectorInstanceId='+iid, { method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify({userId:authorId}) });
      // Limit capture polling, then keep following the already stored posts while AI is queued.
      for (let attempt = 0; captured || attempt < 90; attempt += 1) {
        if (!sameAuthor()) return;
        if (!response.ok) {
          if (!captured) throw new Error((await response.json().catch(()=>null))?.error||t('作者抓取请求失败'));
        } else {
          const result = await response.json() as AuthorFetchState;
          if (!sameAuthor()) return;
          setAuthorFetch(result);
          if (result.status === 'success') { setRefreshVersion(value => value + 1); return; }
          if (result.status === 'failed') throw new Error(result.error || t('作者抓取失败'));
          if (result.status === 'classifying' && !captured) {
            captured = true;
            setRefreshVersion(value => value + 1);
          }
        }
        await new Promise(resolve => window.setTimeout(resolve, captured ? 2500 : 1000));
        if (!sameAuthor()) return;
        response = await fetch(endpoint+(authorId?'?userId='+authorId:''));
      }
      throw new Error(t('作者抓取超时，请稍后重试'));
    } catch (error) {
      if (sameAuthor() && !captured) setAuthorFetch({ status: 'failed', error: error instanceof Error ? error.message : t('作者抓取失败') });
    }
  }

  function toggleListPostBody(event: ReactMouseEvent<HTMLElement>, key: string, hasExtraContent=false) {
    const card=event.currentTarget;
    const control=(event.target as Element).closest?.('button,a,input,textarea,select,video,iframe,[role="button"],[role="link"],[data-post-swipe-ignore]');
    if(control&&card.contains(control))return;
    const selection=window.getSelection();
    if(selection&&!selection.isCollapsed&&selection.anchorNode&&card.contains(selection.anchorNode))return;
    const body=card.querySelector<HTMLElement>('[data-collapsible-post-body]');
    if(!body)return;
    if(expandedPostBodies.has(key)||hasExtraContent||postBodyIsClipped(body))toggleExpandedBody(key);
  }

  function toggleExpandedBody(key: string) {
    setExpandedPostBodies(current=>{
      const next=new Set(current);
      if(next.has(key))next.delete(key);else next.add(key);
      return next;
    });
  }

  function openGroupDetail(group:AggregatePost,post:Post) {
    const topicScope=readContext.current.topicScope;
    if(post.xPostId===group.xPostId&&!group.localPostId)post={...post,id:''};
    const markFocusedPostRead=post.xPostId===group.xPostId
      ? group.rootMatches
      : post.treeReadable!==false||(!topicScope&&post.treeContextReadable===true);
    openPost(post,'bottom',markFocusedPostRead);
    if(!topicScope&&/^\d{1,30}$/.test(post.xPostId))return;
    const state=membersByKeyRef.current[group.xPostId];
    const membersPath=topicScope?`${topicScope.base}/groups/${encodeURIComponent(group.xPostId)}/members`:`/api/timeline-entries/${encodeURIComponent(group.xPostId)}/members`;
    const query=new URLSearchParams(topicScope?{viewToken:topicScope.viewToken}:aggregateQuery);query.delete('sort');query.delete('dateRange');query.delete('cursor');query.set('limit','50');
    if(group.dateCutoff)query.set('dateCutoff',group.dateCutoff);
    const posts=(state?.posts??[]).filter(item=>item.treeDepth!==undefined||!onlyUnread||item.unread||item.id===post.id);
    if(post.xPostId!==group.xPostId&&!posts.some(item=>item.id===post.id))posts.push(post);
    const snapshot:AggregateDetailState={membersPath,token:detailNavigationGeneration.current,key:group.xPostId,focusXId:post.xPostId,root:{...headerPostFromAggregate(group),...(!group.localPostId?{id:''}:{})},rootReadable:group.rootMatches,posts,nextCursor:state?.nextCursor??null,query:query.toString(),loaded:Boolean(state),loading:false,error:''};
    setGroupDetail(snapshot);
    window.history.replaceState({...window.history.state,silkAggregateDetail:group.xPostId},'',window.location.href);
    const fetchState=aggregateFetches[group.xPostId];
    if(fetchState&&fetchState.status!=='failed')void fetchAggregateRoot(group);
  }

  // All ordinary X detail routes converge on selected, including shared URLs,
  // Back and reference previews. Never inherit a list cursor or its filters.
  const discussionFocus=selected&&(selected.id||!referenceDetailFetch)&&!compact.inTopic&&/^\d{1,30}$/.test(selected.xPostId)?selected.xPostId:null;
  const discussionToken=useRef(0);
  const discussionRequest=useRef<AbortController|null>(null);
  const [discussionFailure,setDiscussionFailure]=useState<string|null>(null);
  const [discussionReload,reloadDiscussion]=useState(0);

  async function readDiscussion(focus:string, signal:AbortSignal, side?:DiscussionSide, anchor?:string) {
    const revision=readerMutationRevision.current;
    const query=side?'?'+side+'='+encodeURIComponent(anchor!):'';
    const data=await readerJson<DiscussionResult>('/api/posts/x/'+focus+'/discussion'+query,signal);
    const posts=data.posts.map(row=>row.missing
      ?{...previewPostForQuote(String(row.xPostId)),treeDepth:0,treeReadable:false}
      :mergeConfirmedPost(parsePost(row),revision));
    if(side ? data[side]===anchor : !posts.some(post=>post.xPostId===focus))throw new Error(t('跟帖加载失败'));
    return {...data,posts};
  }

  useEffect(()=>{
    setDiscussionFailure(null);
    if(!discussionFocus)return;
    const focus=discussionFocus, token=--discussionToken.current;
    const controller=new AbortController();
    const current=()=>!controller.signal.aborted&&selectedRef.current?.xPostId===focus&&postIdFromLocation()===focus;
    readDiscussion(focus,controller.signal).then(({key,before,after,posts:[root,...posts]})=>{
      if(!current())return;
      // Keep the normal single-post layout (including legacy continuations).
      setGroupDetail(!posts.length?null:{
        token,key,focusXId:focus,root,posts,rootReadable:root.treeReadable!==false,
        discussion:{before,after},query:'',nextCursor:null,loaded:true,loading:false,error:'',
      });
    }).catch(error=>{
      if(current()&&error.status!==404)setDiscussionFailure(focus);
    });
    return()=>{
      controller.abort();
      discussionRequest.current?.abort();
      discussionRequest.current=null;
    };
  },[discussionFocus,selected?.id,discussionReload]);

  function discussionSurface(){
    return detailPage?document.querySelector<HTMLElement>('[data-group-detail-page]'):detailSurface.current;
  }

  async function extendDiscussion(side:DiscussionSide){
    const state=groupDetailRef.current, anchor=state?.discussion?.[side];
    if(!state||!anchor||discussionRequest.current||state.focusXId!==discussionFocus)return;
    const controller=new AbortController();
    discussionRequest.current=controller;
    setGroupDetail(group=>group?.token===state.token?{...group,loading:true}:group);
    try{
      const data=await readDiscussion(state.focusXId,controller.signal,side,anchor);
      if(controller.signal.aborted||groupDetailRef.current?.token!==state.token)return;
      // Measure immediately before prepending; the reader may have scrolled
      // while the request was in flight. Retain the same node and screen offset.
      const surface=discussionSurface();
      const first=side==='before'?surface?.querySelector<HTMLElement>('[data-detail-post]'):null;
      const top=first?.getBoundingClientRect().top;
      flushSync(()=>setGroupDetail(group=>{
        if(group?.token!==state.token||!group.discussion)return group;
        const existing=[group.root,...group.posts], ids=new Set(existing.map(post=>post.xPostId));
        const incoming=data.posts.filter(post=>!ids.has(post.xPostId));
        const [root,...posts]=side==='before'?[...incoming,...existing]:[...existing,...incoming];
        return {...group,root,posts,rootReadable:root.treeReadable!==false,loading:false,
          discussion:{...group.discussion,[side]:data[side],failed:undefined}};
      }));
      if(surface&&first?.isConnected&&top!==undefined){
        const delta=first.getBoundingClientRect().top-top;
        if(detailPage)scrollReaderWindow({top:window.scrollY+delta,behavior:'auto'});
        else surface.scrollTop+=delta;
      }
    }catch{
      if(!controller.signal.aborted)setGroupDetail(group=>group?.token===state.token&&group.discussion?
        {...group,loading:false,discussion:{...group.discussion,failed:side}}:group);
    }finally{
      if(discussionRequest.current===controller)discussionRequest.current=null;
    }
  }

  useEffect(()=>{
    if(!groupDetail?.discussion||groupDetail.loading||groupDetail.focusXId!==discussionFocus||
       typeof IntersectionObserver==='undefined')return;
    const surface=discussionSurface();
    if(!surface)return;
    const observer=new IntersectionObserver(entries=>{
      for(const entry of entries)if(entry.isIntersecting){
        void extendDiscussion((entry.target as HTMLElement).dataset.discussionSide as DiscussionSide);
        break;
      }
    },{root:detailPage?null:surface,rootMargin:'240px 0px'});
    for(const button of surface.querySelectorAll<HTMLElement>('[data-discussion-side]')){
      if(button.dataset.discussionSide!==groupDetail.discussion.failed)observer.observe(button);
    }
    return()=>observer.disconnect();
  },[discussionFocus,groupDetail?.discussion,groupDetail?.loading,detailPage,detailSurfaceElement]);

  async function loadGroupDetailMembers(restart=false) {
    const state=groupDetailRef.current;if(!state||state.loading||!restart&&state.loaded&&!state.nextCursor)return;
    const token=state.token,revision=readerMutationRevision.current;
    setGroupDetail(current=>current?.token===token?{...current,loading:true,error:''}:current);
    const query=new URLSearchParams(state.query);if(state.nextCursor&&!restart)query.set('cursor',state.nextCursor);
    try{
      const data=await readerJson<{posts:Array<Record<string,unknown>>;nextCursor?:string|null;updatesAvailable?:boolean}>(`${state.membersPath??`/api/timeline-entries/${encodeURIComponent(state.key)}/members`}?${query}`);
      if(!Array.isArray(data.posts)||!restart&&state.nextCursor&&data.nextCursor===state.nextCursor)throw new Error(t('跟帖分页未前进，请重试'));
      const incoming=data.posts.map(post=>mergeConfirmedPost(parsePost(post),revision));
      setGroupDetail(current=>{if(current?.token!==token)return current;const ids=new Set(current.posts.map(post=>post.id));return {...current,posts:[...current.posts,...incoming.filter(post=>!ids.has(post.id))],nextCursor:data.nextCursor??null,loaded:true,loading:false,error:'',refreshRequired:false,updatesAvailable:current.updatesAvailable||data.updatesAvailable};});
    }catch(error){const issue=error as Error&{code?:string};setGroupDetail(current=>current?.token===token?{...current,loading:false,refreshRequired:['INVALID_CURSOR','TIMELINE_REFRESH_REQUIRED','READER_VERSION_EXPIRED'].includes(issue.code??''),error:issue.message||t('跟帖加载失败')}:current);}
  }

  useEffect(()=>{if(groupDetail&&!groupDetail.loaded&&!groupDetail.loading&&!groupDetail.error)void loadGroupDetailMembers();},[groupDetail?.token,groupDetail?.loaded]);

  function focusGroupDetail(){
    const state=groupDetailRef.current;if(!state||selectedRef.current?.xPostId!==state.focusXId)return;
    const container=discussionSurface();
    const target=container?.querySelector<HTMLElement>(`[data-detail-post="${state.focusXId}"]`);
    if(!target)return;
    if(detailPage)scrollReaderWindow({top:Math.max(0,window.scrollY+target.getBoundingClientRect().top-72),behavior:'auto'});
    else if(container){container.scrollTop+=target.getBoundingClientRect().top-container.getBoundingClientRect().top-48;}
  }
  useLayoutEffect(()=>{
    if(!selected||!groupDetail||selected.xPostId!==groupDetail.focusXId)return;
    const token=groupDetail.token;
    const position=()=>{if(groupDetailRef.current?.token===token)focusGroupDetail();};
    // Lazy images above the focus can grow after the sheet transition, e.g.
    // on iOS. Keep the anchor only until the reader starts navigating.
    const content=groupDetail.discussion&&discussionSurface()?.querySelector('[data-discussion]');
    const sizes=content&&typeof ResizeObserver!=='undefined'?new ResizeObserver(position):null;
    if(content){position();sizes?.observe(content);}
    let second:number|undefined;
    const frame=window.requestAnimationFrame(()=>{second=window.requestAnimationFrame(position);});
    const events=['pointerdown','touchstart','wheel','keydown'];
    function stop(){
      sizes?.disconnect();
      window.cancelAnimationFrame(frame);
      if(second!==undefined)window.cancelAnimationFrame(second);
      for(const event of events)window.removeEventListener(event,stop,true);
    }
    for(const event of events)window.addEventListener(event,stop,{capture:true,passive:true});
    return stop;
  },[groupDetail?.token,detailPage,selected?.xPostId,detailSurfaceElement]);

  useEffect(() => {
    if (videoSession || !autoReadEnabled || !selected || groupDetail?.focusXId !== selected.xPostId ||
        aiPost || rawOpen || imageViewer || externalArticle || visibleExternalArticle || detailHeldForArticle || sourceBrowserTarget) return;
    const container = detailPage ? document.querySelector<HTMLElement>('[data-group-detail-page]') : detailSurfaceElement;
    if (!container) return;
    const detailReader = observeVisibleReads({
      surface: container,
      detail: true,
      scroller: detailPage ? undefined : container,
      header: detailPage ? document.querySelector<HTMLElement>('[data-post-detail-page] > header')
        : container.querySelector<HTMLElement>('[data-reader-sheet-handle]'),
      ready: () => groupDetailRef.current?.token === groupDetail.token &&
        !readWrites.current.isRestoringUnread(readContext.current.topicScope?.base ?? ''),
      eligible: eligibleForAutoRead,
      onVisible: ids => { void confirmRead(ids, true, true, true); },
    });
    visibleReader.current = detailReader;
    return () => { detailReader.dispose(); visibleReader.current = null; };
  }, [videoSession, autoReadEnabled, groupDetail?.token, selected?.xPostId, detailPage, aiPost, rawOpen,
    imageViewer, externalArticle, visibleExternalArticle, detailHeldForArticle, sourceBrowserTarget, detailSurfaceElement]);

  function expandPostDetail() {
    if(!selected)return;
    window.history.replaceState({...window.history.state,silkReaderScrollY:window.scrollY},'',window.location.href);
    window.history.pushState({...window.history.state,silkReaderDetailPage:true},'',`/posts/${selected.xPostId}`);
    setDetailPage(true);
    scrollReaderWindow({top:0,behavior:'auto'});
  }

  function closeDetailPage() {
    detailNavigationGeneration.current+=1;setReferenceDetailFetch(null);
    if(window.history.state?.silkReaderDetailPage){window.history.back();return;}
    window.history.replaceState({},'','/');
    setDetailPage(false);setSelected(null);setView('timeline');
  }

  function closePost() {
    detailNavigationGeneration.current+=1;setReferenceDetailFetch(null);
    setRawOpen(false);
    if (detailHistoryPushed.current && window.history.state?.silkReaderDetail) window.history.back();
    else { const url=new URL(window.location.href);url.searchParams.delete('post');window.history.replaceState({},'',`${url.pathname}${url.search}${url.hash}`);detailHistoryPushed.current = false; setSelected(null); }
  }

  async function savePostCategory(id:string,label:string) {
    const release=beginReaderAction([`category:${id}`]);
    if(!release)return;
    try {
      const response=await requestReaderAction(`/api/posts/${id}/category`,{category:label},actionRetryCountRef.current);
      const result=await response.json();
      if(result.id!==Number(id)||result.category!==label)throw new Error();
      const revision=++readerMutationRevision.current;
      setCategoryEdits(current=>new Map(current).set(id,{label,revision}));
      requestListStatsRefresh();
    } catch(error) {
      if(error instanceof ReaderRequestError&&error.status===400){
        void loadReaderPreferences();
        setReaderActionError(t('分类已变更，请重新选择'));
      }else setReaderActionError(t('帖子分类保存失败，请重试'));
    } finally { release(); }
  }

  function postCategoryBadge({id,category}:Pick<Post,'id'|'category'>) {
    return <PostCategoryBadge key={id} value={categoryEdits.get(id)?.label??category}
      choices={configuredCategories&&/^[1-9]\d*$/.test(id)?configuredCategories:[]}
      saving={pendingActions.has(`category:${id}`)} onChange={label=>void savePostCategory(id,label)}/>;
  }

  async function toggleFavorite(id: string, desired?: boolean, kind?: FavoriteKind, videoPost?: Post): Promise<boolean> {
    const aggregateGroup=aggregatesRef.current.find((group)=>String(group.localPostId||'')===id);
    const post = videoPost ?? groupDetailRef.current?.posts.find(item=>item.id===id) ?? (groupDetailRef.current?.root.id===id?groupDetailRef.current.root:undefined) ?? postsRef.current.find((item) => item.id === id) ?? (selectedRef.current?.id === id ? selectedRef.current : undefined) ?? Object.values(membersByKeyRef.current).flatMap((item)=>item.posts).find((item)=>item.id===id) ?? (aggregateGroup?headerPostFromAggregate(aggregateGroup):undefined);
    if (!post) return false;
    const release=beginReaderAction([`favorite:${id}`]);if(!release)return false;
    const context={...readContext.current};
    const nextFavorite=desired??!post.favorite;
    try {
    const response=await requestReaderAction('/api/posts',{id:Number(id),isFavorite:nextFavorite,...(kind?{favoriteKind:kind}:{})},actionRetryCountRef.current);
    const state=await response.json();
    applyConfirmedFavorite(id,nextFavorite,state.favoriteKind??kind??'regular',state.favoritedAt,context);
    return true;
    } catch {setReaderActionError(t('收藏状态保存失败，请重试'));return false;} finally {release();}
  }

  function applyConfirmedFavorite(id:string, favorite:boolean, favoriteKind:FavoriteKind, favoritedAt:string|null, context:ReaderReadContext) {
    const fields={favorite,favoriteKind,favoriteTime:favorite&&favoritedAt?formatFavoriteTime(favoritedAt):undefined};
    function update(post:Post):Post {
      const thread=post.thread?.map(update);
      if(post.id===id)return {...post,...fields,...(thread?{thread}:{})};
      return thread?{...post,thread}:post;
    }
    readerMutationRevision.current++;
    requestListStatsRefresh();
    timelineSnapshot.current=reconcileListSnapshot(timelineSnapshot.current,[id],fields);
    if(!timelineSnapshot.current)skipNextTimelineFetch.current=false;
    confirmedReaderFields.current.set(id,{...confirmedReaderFields.current.get(id),revision:readerMutationRevision.current,...fields});
    const current=readContext.current;
    if(current.favorites&&!current.author&&(context.identity===current.identity||context.author)){
      const post=postsRef.current.find(item=>item.id===id);
      if(post){
        const delta=Number(matchesFavorite(fields,current.favoriteFilter))-Number(matchesFavorite(post,current.favoriteFilter));
        if(delta)setPostTotal(value=>Math.max(0,value+delta));
      }
    }
    setPosts(items=>items.map(update));
    setMembersByKey(current=>Object.fromEntries(Object.entries(current).map(([key,state])=>[key,{...state,posts:state.posts.map(update)}])));
    setSelected(item=>item?update(item):item);
    setGroupDetail(state=>state?{...state,root:update(state.root),posts:state.posts.map(update)}:state);
    setAggregates(groups=>groups.map(group=>String(group.localPostId)===id?{...group,favorite,favoriteKind}:group));
  }

  function updateTranslatedPost(next: Post) {
    if(videoQueueRef.current)setVideoTranslations(map=>new Map(map).set(next.id,next));
    setPosts((items) => items.map((item) => mergePostTranslation(item, next)));
    setMembersByKey((current) => {
      let changed = false;
      const nextMembers = Object.fromEntries(Object.entries(current).map(([key, state]) => {
        const posts = state.posts.map((item) => mergePostTranslation(item, next));
        if (posts.every((item, index) => item === state.posts[index])) return [key, state];
        changed = true;
        return [key, { ...state, posts }];
      }));
      return changed ? nextMembers : current;
    });
    setSelected((current) => current ? mergePostTranslation(current, next) : current);
    setGroupDetail(state=>state?{...state,root:mergePostTranslation(state.root,next),posts:state.posts.map(item=>mergePostTranslation(item,next))}:state);
    setAggregates((groups)=>groups.map((group)=>String(group.localPostId||'')===next.id?{...group,translation:next.translation,translationTarget:next.translationTarget,translationCursor:next.translationCursor,translationStatus:next.translationStatus,translationManual:next.translationManual,translationError:next.translationError,translationSkipReason:next.translationSkipReason}:group));
  }

  const runContinuation = usePostContinuation(updateTranslatedPost, setReaderActionError);
  function offerRetranslation(post: Post) {
    const target = translationLanguage();
    const stale = staleTranslationTargets(post, target);
    if (!stale.length) return false;
    if (window.confirm(t('当前显示的译文与目标语言不同。要重新翻译为{language}吗？', { language: languageLabel(target) }))) {
      setShowTranslations(true);
      setTranslationRequestError('');
      for (const item of stale) void runContinuation(item, true, target);
    }
    return true;
  }
  function continueBatch(post: Post, start: boolean) {
    // Continuing in another language would splice two languages into one field.
    if (start && offerRetranslation({ ...post, thread: undefined, replyParent: undefined, quote: undefined })) return;
    void runContinuation(post, start);
  }
  function continuationFor(post:Post) {
    return showTranslations && post.translation && post.translationCursor && post.id
      ? <ContinueTranslation post={post} run={continueBatch}/> : null;
  }

  function renderTranslationButton(post: Post, view: 'list' | 'member' | 'header' | 'detail' | 'video', hideQuote = false, hideReply = false) {
    // Match what this view actually renders. Only detail includes the thread.
    const hideReference = hideQuote || view === 'video' || view === 'header';
    const hideThread = view !== 'detail';
    const hideParent = hideReply || view === 'video' || view === 'header';
    const target = (hideReference && post.quote) || (hideThread && post.thread) || (hideParent && post.replyParent)
      ? {...post, quote: hideReference ? undefined : post.quote, thread: hideThread ? undefined : post.thread, replyParent: hideParent ? undefined : post.replyParent}
      : post;
    const missing = postsMissingTranslation(target);
    const toggle = canToggleTranslations(target, missing);
    if (!toggle && !missing.length) return null;

    const busy = toggle ? translationBusy(target) : missing.every(translationBusy);
    const active = toggle && showTranslations;
    const label = view === 'header'
      ? (toggle ? (active ? t('收起原帖翻译') : t('显示原帖翻译')) : t('生成原帖{language}翻译', { language: languageLabel(translationLanguage()) }))
      : (toggle ? (active ? t('收起全部翻译') : t('显示全部翻译')) : t('生成{language}翻译', { language: languageLabel(translationLanguage()) }));
    const spacing = view === 'member' || view === 'header' ? 'p-2' : 'p-[0.35rem]';
    const surface = view === 'detail' ? 'hover:bg-muted' : 'relative z-10 hover:bg-background';
    const style = view === 'video' ? '' : `inline-flex shrink-0 items-center rounded-full transition ${spacing} ${surface}`;
    const tone = active ? 'text-primary' : view === 'video' ? '' : 'text-muted-foreground hover:text-foreground';
    return <button type="button" className={`${style} ${tone}`} aria-label={label}
      title={view === 'detail' ? post.translationError || label : undefined}
      aria-expanded={toggle && view === 'detail' ? active : undefined}
      disabled={busy} onClick={() => void requestTranslation(target)}>
      {busy ? <LoaderCircle className="size-4 animate-spin" /> : <Languages size={view === 'video' ? 17 : 16} />}
    </button>;
  }

  async function requestTranslation(post: Post) {
    const pending = postsMissingTranslation(post);
    if (canToggleTranslations(post, pending)) {
      if (!showTranslations) offerRetranslation(post);
      setShowTranslations(!showTranslations);
      return;
    }
    if (!showTranslations) offerRetranslation(post);
    const missing = pending.filter(target=>!translationBusy(target));
    if(missing.length===0)return;
    setShowTranslations(true);
    setTranslationRequestError('');
    const targetLanguage = translationLanguage();
    // A nested replacement may finish before this request. Never write an
    // unrelated cached parent or thread back from the older render.
    const publishMissing = (update: (item: Post) => Post) => {
      for (const item of missing) updateTranslatedPost({ ...update(item), thread: undefined, replyParent: undefined });
    };
    const mark = (status: string, error?: string) => publishMissing(item => ({
      ...item, translationStatus: status, translationManual: status === 'queued', translationError: error,
    }));
    try{
      mark('queued');
      const outcome=await queueTranslationRequests(missing,async(target)=>{
        const response=await fetch(`/api/posts/${encodeURIComponent(target.id)}/translate?target=${targetLanguage}`,{method:'POST'});
        const data=await response.json() as {status?:string;translation?:string;translationTarget?:Language;error?:string;reason?:string};
        return{ok:response.ok,...data};
      });
      const failedById=new Map(outcome.failed.map((item)=>[item.target.id,item.error]));
      const succeededById=new Map(outcome.succeeded.map((item)=>[item.target.id,item.response]));
      const applyOutcome = (item: Post) => {
        const failure = failedById.get(item.id);
        if (failure) return { ...item, translationStatus: 'failed', translationManual: false, translationError: failure };
        const success = succeededById.get(item.id);
        if (!success) return item;
        const status = success.translation ? 'success' : success.status || 'queued';
        return { ...item, translation: success.translation || item.translation, translationTarget: success.translationTarget || item.translationTarget, translationStatus: status,
          translationManual: status === 'queued' || status === 'translating', translationError: undefined, translationSkipReason: success.reason };
      };
      publishMissing(applyOutcome);
      const failureSummary=summarizeTranslationFailures(outcome.failed);
      if(failureSummary)setTranslationRequestError(failureSummary);
      if(outcome.succeeded.length===0)return;
      for(let attempt=0;attempt<120;attempt+=1){
        await new Promise((resolve)=>window.setTimeout(resolve,1000));
        const currentResponse=await fetch(post.podcast?`/api/posts/podcast/${post.xPostId.slice(4)}`:`/api/posts/x/${encodeURIComponent(post.xPostId)}`);if(!currentResponse.ok)continue;
        const bundle=await currentResponse.json() as {post?:Record<string,unknown>;threadPosts?:Array<Record<string,unknown>>};const current=parsePostBundle(bundle);if(!current)continue;
        updateTranslatedPost(current);
        if(postsPendingTranslation(current).length===0)return;
      }
      const timeoutError=t('翻译等待超时，请稍后重试');setTranslationRequestError(timeoutError);mark('failed',timeoutError);
    }catch(error){const message=error instanceof Error?error.message:t('翻译请求失败');setTranslationRequestError(message);mark('failed',message);}
  }

  async function showRawData(post=selected) {
    if (!post) return;
    setRawOpen(true); setRawLoading(true); setRawData(null);
    try {
      const response = await fetch(`/api/posts/${post.id}/raw`);
      setRawData(response.ok ? await response.json() : { error: t('原始数据读取失败') });
    } catch {
      setRawData({ error: t('原始数据读取失败') });
    } finally {
      setRawLoading(false);
    }
  }

  function renderPostDetail(selected:Post,parentKey?:string) {
    const selectedAggregate=aggregates.find(group=>group.xPostId===selected.xPostId);
    const selectedAggregateFetch=selectedAggregate?aggregateFetches[selectedAggregate.xPostId]:undefined;
    const selectedAggregateFetching=!!selectedAggregateFetch&&selectedAggregateFetch.status!=='failed'&&!selectedAggregateFetch.paused;
    const youtube=isYouTubePost(selected.xPostId);
    const inlineNotes = !!selected.podcast?.notes?.length && !(selected.translation && showTranslations && translationReplacesOriginal);
    const titleTranslation = selected.translation && showTranslations && !translationReplacesOriginal && <div data-detail-translation className={`${translationCardClasses} ${densityClasses.translation}`}><span className="font-medium">{t('{language}翻译：', { language: languageLabel(selected.translationTarget || 'zh') })}</span><InlinePostText text={selected.translation} />{selected.translationCursor&&<div>{continuationFor(selected)}</div>}</div>;
    const selectedTranslationError=storedTranslationFailureSummary(selected);
    const selectedTranslationBusy = postsMissingTranslation(selected).every(translationBusy);
    const hideQuote = Boolean(parentKey && selected.quote?.xPostId === parentKey);
    return (
          <div className="px-6 pb-6 pt-4">
            <h2 className="sr-only">{t('帖子详情')}</h2>
            {(parentKey&&(selected.replyParent?.xPostId===parentKey||selected.replyToXPostId===parentKey)||!selected.replyParent&&referenceDetailFetch?.xPostId===selected.xPostId)?null:<ReplyParentCard continuationFor={continuationFor} showTranslations={showTranslations} translationReplacesOriginal={translationReplacesOriginal} post={selected} density={postDensity} onOpen={openReplyParent} onOpenImage={(parent,index)=>setImageViewer({post:parent,index})} onOpenArticle={routePostLinkCard}/>}
            {isYouTubePost(selected.xPostId)&&!selected.youtubeChannelId?<div className="flex min-w-0 items-center gap-3"><Avatar post={selected} large /><span className="truncate font-semibold">{selected.author}</span></div>:<button type="button" className="flex min-w-0 items-center gap-3 rounded-xl text-left transition hover:bg-muted/60 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring" aria-label={`${t('查看 {author} 的全部帖子', {author: selected.author})}`} onClick={()=>openAuthor(selected)}><Avatar post={selected} large /><span className="min-w-0"><span className="block truncate font-semibold">{selected.author}</span><span dir="ltr" className="block truncate text-sm text-muted-foreground">{selected.handle}</span></span></button>}
            {inlineNotes ? <DensityText text={selected.podcast?.title || selected.text} density={postDensity} className={`${densityClasses.detailBody} text-post-foreground`} /> : selected.repost&&!isCommentedRepost(selected)?<RepostPostCard post={selected} translationReplacesOriginal={translationReplacesOriginal} showTranslations={showTranslations} density={postDensity} detail onOpenReference={openReference} onOpenArticle={routePostLinkCard}/>:<DensityText text={translatedBody(selected.text, selected.translation, translationReplacesOriginal, showTranslations)} density={postDensity} className={translatedBodyClassName(selected.translation, translationReplacesOriginal, showTranslations, `${densityClasses.detailBody} text-post-foreground`, densityClasses.translation)} />}
            {translationReplacesOriginal&&selected.translationCursor&&continuationFor(selected)}
            {youtube&&titleTranslation}
            <MissingRepostAction post={selected} onOpenReference={openReference} />
            {(!selected.repost||isCommentedRepost(selected))&&<PostLinks post={selected} detail onOpenArticle={routePostLinkCard} />}
            {inlineNotes&&<PodcastShowNotes post={selected} density={postDensity} onOpen={index=>setImageViewer({post:selected,index})}/>}
            {referenceDetailFetch?.xPostId===selected.xPostId&&<div data-reference-detail-fetch className={`mt-5 rounded-2xl border px-4 py-3 text-sm ${referenceDetailFetch.status==='failed'?'border-destructive/30 bg-destructive/5':'border-primary/25 bg-primary/5'}`} role="status">
              <div className="flex items-center gap-2 font-medium">{referenceDetailFetch.status!=='failed'&&!referenceDetailFetch.paused&&<LoaderCircle className="size-4 animate-spin text-primary"/>}<span>{referenceDetailFetch.status==='failed'?t('原推加载失败'):referenceFetchLabel(referenceDetailFetch.status)}</span></div>
              {referenceDetailFetch.error&&<p className="mt-1 text-xs leading-5 text-muted-foreground">{referenceDetailFetch.error}</p>}
              {(referenceDetailFetch.status==='failed'||referenceDetailFetch.paused)&&<Button className="mt-3" size="sm" variant="outline" onClick={()=>void loadReferenceDetail(selected.xPostId,referenceDetailFetch.paused)}><RefreshCw/>{referenceDetailFetch.paused?t('查看进度'):t('重试加载')}</Button>}
            </div>}
            {selectedAggregate&&!selectedAggregate.fetched&&referenceDetailFetch?.xPostId!==selected.xPostId&&<div data-detail-source-fetch className="mt-5 flex items-center gap-3 rounded-2xl border border-primary/25 bg-primary/5 px-4 py-3" role="status">
              <div className="min-w-0 flex-1"><div className="text-sm font-medium">{referenceFetchLabel(selectedAggregateFetch?.status)}</div>{selectedAggregateFetch?.error&&<p className="mt-1 truncate text-xs text-muted-foreground" title={selectedAggregateFetch.error}>{selectedAggregateFetch.error}</p>}</div>
              <Button size="sm" variant="outline" disabled={selectedAggregateFetching} onClick={()=>void fetchAggregateRoot(selectedAggregate)}>{selectedAggregateFetching?<LoaderCircle className="animate-spin"/>:<RefreshCw/>}{selectedAggregateFetch?.paused?t('查看进度'):selectedAggregateFetch?.status==='failed'?t('重试'):t('抓取')}</Button>
            </div>}
            {!selected.translationCursor&&['queued','translating'].includes(selected.translationStatus||'')&&<div className="mt-5 rounded-2xl border border-primary/25 bg-primary/5 px-4 py-3" role="status"><div className="flex items-center gap-2 text-sm font-medium"><LoaderCircle className="size-4 animate-spin text-primary"/><span>{selected.translationStatus==='queued'?t('原推已抓取，等待翻译'):t('原推已抓取，正在翻译')}</span></div></div>}
            {selectedTranslationError&&<div className="mt-5 rounded-2xl border border-destructive/30 bg-destructive/5 px-4 py-3" role="alert"><div className="text-sm font-medium">{t('部分帖子翻译失败')}</div><p className="mt-1 text-xs leading-5 text-muted-foreground">{selectedTranslationError}</p><Button className="mt-3" size="sm" variant="outline" disabled={selectedTranslationBusy} onClick={()=>void requestTranslation(selected)}>{t('重试失败项')}</Button></div>}
            {referenceResolution?.parentXPostId===selected.xPostId&&<div className={`mt-5 rounded-2xl border px-4 py-3 text-sm ${referenceResolution.status==='failed'?'border-destructive/30 bg-destructive/5':'border-primary/25 bg-primary/5'}`} role="status">
              <div className="flex items-center gap-2 font-medium">{referenceResolution.status==='fetching'&&<LoaderCircle className="size-4 animate-spin text-primary"/>}<span>{referenceResolution.status==='fetching'?t('正在补齐原推…'):t('原推补抓失败')}</span></div>
              {referenceResolution.error&&<p className="mt-1 text-xs leading-5 text-muted-foreground">{referenceResolution.error}{t('，可再次点击卡片重试。')}</p>}
            </div>}
            {selected.contentTruncated && (!selected.repost||isCommentedRepost(selected)) && <p className="mt-3 text-xs text-muted-foreground">{t('正文在保存时超出本地上限，已保留可用部分；可通过下方入口查看 X 原帖。')}</p>}
            {!hideQuote&&<QuotePostCard showTranslations={showTranslations} translationReplacesOriginal={translationReplacesOriginal} post={selected} detail density={postDensity} onOpenReference={openReference} />}
            {!inlineNotes&&(!selected.repost||isCommentedRepost(selected))&&<><PostMedia post={selected} detail onOpen={(index) => setImageViewer({ post: selected, index })} /></>}
            <div className="mt-4 text-sm text-muted-foreground">{selected.fullTime}</div>
            {!youtube&&titleTranslation}
            {selected.translationStatus==='skipped'&&(!canTranslatePost(selected)||selected.translationSkipReason==='undetermined')&&!youtube&&<p className="mt-3 text-sm text-muted-foreground" role="status">{t(translationSkipLabel(selected.translationSkipReason))}</p>}
            <PostThread continuationFor={continuationFor} posts={selected.thread||[]} density={postDensity} showTranslations={showTranslations} translationReplacesOriginal={translationReplacesOriginal} onOpenImage={(post,index)=>setImageViewer({post,index})} onOpenReference={openReference} onOpenArticle={routePostLinkCard}/>
            {selected.id&&<div data-detail-actions className="mt-6 flex min-w-0 flex-wrap items-center gap-2 border-y border-border py-3">
              {postCategoryBadge(selected)}
              <RecommendationBadge isRecommended={selected.isRecommended} />
              <SourceAttribution source={selected.source} youtube={isYouTubePost(selected.xPostId)} podcast={!!selected.podcast} />
              {autoReadFailures.has(selected.id)&&!pendingActions.has(`read:${selected.id}`)&&<button type="button" className="shrink-0 text-xs text-red-600 hover:underline dark:text-red-400" onClick={()=>void confirmRead([selected.id],true,true)}>{t('自动已读失败')}</button>}
              {pendingActions.has(`read:${selected.id}`)&&<LoaderCircle className="size-4 animate-spin text-primary" aria-label={t('保存已读状态')}/>}
              <div className="ms-auto post-card-actions post-list-actions">
                {!isYouTubePost(selected.xPostId)&&<button type="button" className="inline-flex shrink-0 items-center rounded-full p-[0.35rem] text-muted-foreground transition hover:bg-muted hover:text-foreground" aria-label={t('用 AI 解释')} title="AI" onClick={() => openAiPost(selected)}><Bot className="size-4" /></button>}
                {renderTranslationButton(selected, 'detail', hideQuote, selected.replyParent?.xPostId === parentKey)}
                <FavoriteButton className="shrink-0 rounded-full p-[0.35rem] hover:bg-muted" favorite={selected.favorite} kind={selected.favoriteKind} pending={pendingActions.has(`favorite:${selected.id}`)} onSelect={kind=>void toggleFavorite(selected.id,kind!==null,kind??undefined)}/>
                <PostShareButton post={sharePostData(selected)} />
                {configuredX.length>0&&/^[0-9]+$/.test(selected.xPostId)&&<button type="button" className="inline-flex shrink-0 items-center rounded-full p-[0.35rem] text-muted-foreground transition hover:bg-muted hover:text-foreground disabled:pointer-events-none disabled:opacity-50" aria-label={t('重抓帖子全文')} title={xUnavailable|| (detailRefetch?.xPostId===selected.xPostId&&detailRefetch.status==='fetching'?t('正在重抓帖子全文'):t('重抓帖子全文'))} disabled={!!xUnavailable||detailRefetch?.xPostId===selected.xPostId&&detailRefetch.status==='fetching'} onClick={()=>void refetchDetail(selected)}>{detailRefetch?.xPostId===selected.xPostId&&detailRefetch.status==='fetching'?<LoaderCircle className="size-4 animate-spin"/>:<RefreshCw className="size-4"/>}</button>}
                <PostSourceLink href={selected.sourceUrl} />
              </div>
            </div>}
            {!selected.id&&selected.sourceUrl&&<div className="mt-3 flex justify-end"><PostSourceLink href={selected.sourceUrl} /></div>}
            {detailRefetch?.xPostId===selected.xPostId&&detailRefetch.status!=='fetching'&&<p className={`mt-2 text-xs ${detailRefetch.status==='failed'?'text-destructive':'text-muted-foreground'}`} role="status">{detailRefetch.status==='failed'?detailRefetch.error||t('重抓失败'):t('已更新全文')}</p>}
            {detailPage && selected.note && <div className="mt-6 rounded-2xl border border-ai-border bg-ai-muted p-4"><div className="flex items-center gap-2 text-sm font-semibold text-ai-foreground"><Sparkles className="size-4" />{t('评分说明')}</div><p className="mt-2 text-sm leading-6 text-muted-foreground">{selected.note}</p></div>}
            {selected.id&&<div className="mt-8 flex flex-wrap gap-2"><Button variant="ghost" onClick={() => void showRawData(selected)}><FileText />{t('查看原始数据')}</Button></div>}
          </div>
  );
  }
  const authorChannelName = authorChannelId
    ? (authorChannel?.name === authorChannelId ? null : authorChannel?.name)
      ?? posts.find(post => post.youtubeChannelId === authorChannelId || post.podcast?.pid === authorChannelId)?.author
      ?? (podcastAuthorId ? t('小宇宙节目') : t('YouTube 频道'))
    : undefined;
  const authorCategorySelect = authorChannel?.manageable && configuredCategories ? (
    <div className="min-w-0 max-w-28 sm:max-w-36">
      <SourceCategorySelect id="author-default-category" sourceName={authorChannel.name} categories={configuredCategories}
        value={authorChannel.category} disabled={authorCategorySaving} onChange={changeAuthorCategory} />
    </div>
  ) : null;
  function missingDiscussionPost(post:Post,children:Post[] = []) {
    // Keep any local quote snapshot visible while its full original is absent.
    const preview=children.find(child=>child.quote?.xPostId===post.xPostId);
    return <div className="px-6 py-4 text-sm text-muted-foreground">
      <div className="flex items-center justify-between gap-3">
        {t('原推尚未抓取')}
        <Button size="sm" variant="outline" onClick={()=>void navigateToReference({...post,mediaUrls:[]},post)}>{t('抓取')}</Button>
      </div>
      {preview&&<QuotePostCard post={preview} detail density={postDensity} showTranslations={showTranslations} translationReplacesOriginal={translationReplacesOriginal}/>}
    </div>;
  }

  function renderDiscussion(group:AggregateDetailState) {
    const edge=(side:DiscussionSide)=>group.discussion?.[side]&&(
      <div className="flex justify-center p-3">
        <Button variant="outline" data-discussion-side={side} disabled={group.loading} onClick={()=>void extendDiscussion(side)}>
          {group.loading?t('正在加载…'):group.discussion.failed===side?t('重试加载'):t('再加载最多 50 条跟帖')}
        </Button>
      </div>
    );
    return <div data-group-detail-page data-group-detail={group.key} data-discussion>
      {edge('before')}
      {[group.root,...group.posts].map(post=><article key={post.xPostId}
        data-detail-post={post.xPostId} data-detail-readable={String(Boolean(post.id)&&memberAutoReadable(post,false))}
        data-post-id={post.id} data-unread={String(post.unread)} data-tree-depth={post.treeDepth} data-tree-parent={post.treeParentKey}
        className={post.treeDepth?'ms-5 border-s-2 border-t border-border ps-1 max-sm:ms-3':undefined} style={treeIndent(post.treeDepth)}>
        <TreeLevel depth={post.treeDepth}/>
        {post.id?renderPostDetail({...post,thread:undefined},post.treeParentKey):missingDiscussionPost(post,group.posts)}
      </article>)}
      {edge('after')}
    </div>;
  }

  const activeGroupDetail=selected&&groupDetail?.focusXId===selected.xPostId?groupDetail:null;
  const postDetailContent=selected&&(!selected.id&&selected.text==='原推尚未抓取'&&referenceDetailFetch?.xPostId===selected.xPostId?<div data-detail-load-status className="px-6 py-12 text-center" role={referenceDetailFetch.status==='failed'?'alert':'status'}>
    <p className="font-semibold">{referenceDetailFetch.status==='failed'?t('帖子加载失败'):referenceFetchLabel(referenceDetailFetch.status)}</p>
    {referenceDetailFetch.error&&<p className="mt-2 text-sm text-muted-foreground">{referenceDetailFetch.error}</p>}
    {(referenceDetailFetch.status==='failed'||referenceDetailFetch.paused)&&<Button className="mt-4" variant="outline" onClick={()=>void loadReferenceDetail(selected.xPostId,referenceDetailFetch.paused)}>{referenceDetailFetch.paused?t('查看进度'):t('重试加载')}</Button>}
  </div>:activeGroupDetail?.discussion?renderDiscussion(activeGroupDetail):activeGroupDetail?<div data-group-detail-page data-group-detail={activeGroupDetail.key}>
    <article data-detail-post={activeGroupDetail.root.xPostId} data-detail-readable={activeGroupDetail.rootReadable?'true':'false'} data-post-id={activeGroupDetail.root.id} data-unread={String(activeGroupDetail.root.unread)}>{renderPostDetail(activeGroupDetail.root)}</article>
    <div className="ms-5 border-s-2 border-border ps-1 max-sm:ms-3" data-detail-members>
      {activeGroupDetail.posts.map(post=><article key={post.id} data-detail-post={post.xPostId} data-detail-readable={String(memberAutoReadable(post,compact.inTopic))} data-post-id={post.id} data-unread={String(post.unread)} data-tree-depth={post.treeDepth} data-tree-parent={post.treeParentKey} style={treeIndent(post.treeDepth)} className="border-t border-border"><TreeLevel depth={post.treeDepth}/>{renderPostDetail(post,post.treeParentKey??activeGroupDetail.key)}</article>)}
      {activeGroupDetail.loaded&&!activeGroupDetail.posts.length&&<p className="px-6 py-4 text-sm text-muted-foreground">{t('当前条件下无匹配跟帖')}</p>}
      {activeGroupDetail.updatesAvailable&&<p className="px-6 py-3 text-sm text-muted-foreground">{t('跟帖有更新，可以继续阅读，返回列表刷新查看。')}</p>}
      {activeGroupDetail.error&&<p role="alert" className="px-6 py-3 text-sm text-destructive">{activeGroupDetail.error}</p>}
      {(!activeGroupDetail.loaded||activeGroupDetail.nextCursor||activeGroupDetail.error)&&<div className="p-4"><Button variant="outline" disabled={activeGroupDetail.loading} onClick={()=>void loadGroupDetailMembers(activeGroupDetail.refreshRequired)}>{activeGroupDetail.loading?t('正在加载…'):activeGroupDetail.refreshRequired?t('重新加载跟帖'):activeGroupDetail.error?t('重试加载'):t('再加载最多 50 条跟帖')}</Button></div>}
    </div>
  </div>:<>
    {!selected.id&&selected.text==='原推尚未抓取'&&!aggregates.some(group=>group.xPostId===selected.xPostId)
      ?missingDiscussionPost(selected):renderPostDetail(selected)}
    {discussionFailure===selected.xPostId&&<div className="flex items-center justify-center gap-3 p-4" role="alert">
      {t('跟帖加载失败')}<Button variant="outline" onClick={()=>reloadDiscussion(n=>n+1)}>{t('重试加载')}</Button>
    </div>}
  </>);

  function openVideo(post: Post, key: string, target: HTMLElement) {
    if (videoQueueRef.current) return;
    const listening = currentMini();
    if (listening?.source.playback && listening.source.key === key) return restoreTrack(listening);
    const context = readContext.current;
    const topic = context.topicScope;
    const groupKey = target.closest<HTMLElement>('[data-aggregate-key]')?.dataset.aggregateKey ?? groupDetailRef.current?.key;
    const queueCard = (entry: TimelineDisplayEntry, members: Record<string,AggregateMembersState>): VideoCard => {
      if (entry.kind === 'single') return {key: entry.post.xPostId, root: entry.post, matches: true, members: []};
      const group = entry.group;
      const details = groupDetailRef.current;
      const state = details?.key === group.xPostId && details.loaded ? details : members[group.xPostId];
      return { key: group.xPostId, root: headerPostFromAggregate(group), matches: group.rootMatches,
        cutoff: group.dateCutoff, members: state?.posts ?? [], more: state?.nextCursor };
    };
    const flat = (post: Post): VideoCard => ({key:post.xPostId,root:post,matches:true,members:[]});
    const fromList = !selected || detailFromList.current;
    const source: VideoSource | undefined = !fromList ? undefined : {
      unread: !context.author && context.onlyUnread,
      page: {
        cards: showingAggregates ? visibleTimelineEntries.map(entry=>queueCard(entry,membersByKey)) : visiblePosts.map(flat),
        next: xRun ? null : nextCursor,
      },
      async load(cursor, signal) {
        const query = new URLSearchParams(listQuery);
        query.set('cursor',cursor);
        if (!topic) {
          query.set('videoQueue','1');
          query.set('includeSummary','0');
        }
        const data = await readerJson<{posts?:Record<string,unknown>[];entries?:Record<string,unknown>[];nextCursor?:string|null}>(listPath+'?'+query,signal);
        const next = data.nextCursor ?? null;
        if (!showingAggregates && data.posts) return {cards:data.posts.map(p=>flat(parsePost(p))),next};
        if (!data.entries) throw new Error(t('视频列表加载失败'));
        const page = parseAggregatePage(data.entries);
        const roots = new Map(page.aggregates.map(group=>[group.xPostId,group]));
        const singles = new Map(page.posts.map(p=>[p.id,p]));
        const cards = page.entryOrder.map(entry => entry.kind==='single' ? flat(singles.get(entry.postId!)!) :
          queueCard({kind:'group',group:roots.get(entry.key)!},page.membersByKey));
        return {cards,next};
      },
      async members(card,cursor,signal) {
        const query = new URLSearchParams(topic ? {viewToken:topic.viewToken} : aggregateQuery);
        query.delete('sort');
        query.delete('dateRange');
        if (!topic && card.cutoff) query.set('dateCutoff',card.cutoff);
        query.set('limit','50');
        query.set('cursor',cursor);
        const path = (topic ? topic.base + '/groups/' : '/api/timeline-entries/') + encodeURIComponent(card.key) + '/members';
        const data = await readerJson<{posts:Record<string,unknown>[];nextCursor?:string|null}>(path+'?'+query,signal);
        return {posts:data.posts.map(p=>parsePost(p)),next:data.nextCursor??null};
      },
    };
    const queue = videoQueue(post,key,source,groupKey);
    const playback = warm?.matches(queue.first) ? warm.activate(queue,readVideo) : new VideoPlayback(queue,readVideo);
    presentVideo(playback);
  }

  function restoreTrack(track: MiniTrack, play = false) {
    if (videoQueueRef.current || currentMini() !== track) return;
    const { playback, post } = track.source;
    if (playback) {
      const index = playback.items.findIndex(item => item.key === track.source.key);
      if (index < 0) return;
      playback.index = index;
      if (!('audio' in track)) {
        if (play) playback.session.paused.delete(track.source.key);
        track.stop(playback);
      }
      presentVideo(playback);
      return;
    }
    if (selected?.xPostId !== post.xPostId) openPost(post);
    // The current episode can already be open, scrolled deep into its notes.
    requestAnimationFrame(() => {
      if (currentMini() !== track) return;
      const detail = detailPage ? document.querySelector('[data-post-detail-page]') : detailSurface.current;
      detail?.querySelector('[data-current-podcast-player]')?.scrollIntoView({block:'center'});
    });
  }

  function presentVideo(playback: VideoPlayback) {
    playback.collapsed = false;
    videoQueueRef.current = playback;
    setVideoBody(false);
    window.history.pushState({...window.history.state,silkVideo:true,silkVideoBody:false},'');
    flushSync(()=>{setWarm(null); setVideoSession(playback);});
  }

  function openVideoChannel(handle: string) {
    const playback = videoQueueRef.current;
    if (!playback) return;
    // Only the history entry holds the return key. No media or queue is serialized.
    const visit = ++videoVisit.current;
    videoReturns.current.set(visit, {playback, translations:videoTranslations, selected, group:groupDetail, fromList:detailFromList.current});
    window.history.replaceState({...window.history.state,silkVideoReturn:visit},'');
    videoQueueRef.current = null;
    setVideoSession(null);
    setVideoTranslations(new Map());
    setVideoBody(false);
    openAuthorTimeline(handle, Boolean(youtubeAuthorChannel(handle)), 'video',playback.items[playback.index]?.post.xAuthorId);
  }

  function closeVideo() {
    if (window.history.state?.silkVideo) { window.history.back(); return; }
    if (videoQueueRef.current) collapseVideo(videoQueueRef.current);
    videoQueueRef.current = null;
    setVideoSession(null);
  }

  function showVideoBody() {
    if (!videoQueueRef.current || window.history.state?.silkVideoBody) return;
    window.history.pushState({...window.history.state,silkVideo:true,silkVideoBody:true},'');
    setVideoBody(true);
  }

  const readVideo = (clip: Clip) => confirmRead([clip.post.id],true,true,true);
  const [videoPreloader] = useState(createVideoPreloader);
  const [warm,setWarm] = useState<VideoPlayback|null>(null);
  const canPrepare = !videoSession && (view === 'timeline' || !!selected) && !rawOpen && !imageViewer
    && !aiPost && !externalArticle && !visibleExternalArticle && !sourceBrowserTarget;
  useEffect(() => {
    if (!canPrepare) { setWarm(null); return; }
    return videoPreloader.observe(next => setWarm(old => next && old?.matches(next.items[0]) ? old : next));
  }, [videoPreloader,canPrepare]);
  const player = videoSession ?? (canPrepare ? warm : null);
  const mini = !videoSession && !imageViewer && !aiPost && !rawOpen && !sourceBrowserTarget && !visibleExternalArticle
    && <MiniPlayer side={miniPlayerSide} aboveList={view==='timeline' && !selected} restore={restoreTrack}/>;
  const overlay = player && <VideoOverlay miniPlayerSide={miniPlayerSide} key={player.id} active={!!videoSession} playback={player} xVideoQuality={xVideoQuality} openChannel={openVideoChannel} close={closeVideo} detail={videoBody} showDetail={showVideoBody}
    translated={showTranslations} problem={readerActionError || translationRequestError}
    read={readVideo}
    resolve={post=>mergeConfirmedPost(videoTranslations.has(post.id) ? mergePostTranslation(post, videoTranslations.get(post.id)!) : post, -1)}
    actions={post=><>
      {renderTranslationButton(post, 'video')}
      {/^\d+$/.test(post.id) && <FavoriteButton favorite={post.favorite} kind={post.favoriteKind} pending={pendingActions.has('favorite:'+post.id)}
        onSelect={kind=>void toggleFavorite(post.id,kind!==null,kind??undefined,post)}/>}
      <PostShareButton post={sharePostData(post)} list compact/>
    </>}/>;

  return (
    <VideoPreloadContext.Provider value={videoPreloader.register}><OpenVideo.Provider value={openVideo}><InlineArticleContext.Provider value={target=>void routeInlineTarget(target)}><div className="min-h-screen w-full max-w-full overflow-x-clip bg-background text-foreground">
      {linkRoutingError&&<div role="alert" className="fixed left-4 right-4 top-4 z-[100] rounded-xl border bg-background p-3 text-sm shadow-lg">{linkRoutingError}{linkRoutingSource&&<a href={linkRoutingSource} target="_blank" rel="noopener noreferrer" className="ml-3 underline">{t('打开原链接')}</a>}<button className="ml-3 underline" onClick={()=>{linkRouteGeneration.current++;setLinkRoutingError('');}}>{t('关闭')}</button></div>}
      <div className={detailPage?'hidden':'mx-auto grid min-h-screen w-full max-w-[1440px] grid-cols-[220px_minmax(0,1fr)] max-xl:grid-cols-[200px_minmax(0,1fr)] max-md:block'}>
        <aside className="sticky top-0 flex h-screen flex-col border-e border-sidebar-border bg-sidebar px-4 py-5 text-sidebar-foreground max-md:hidden">
          <div className="mb-9 flex items-center gap-3 px-2">
            <img src="/favicon-thread.png" alt="Silk Reader" className="size-10 shrink-0 object-contain" />
            <div><div className="font-semibold tracking-tight">Silk Reader</div><div className="text-xs text-muted-foreground">{t('个人信息库')}</div></div>
          </div>
          <nav className="space-y-1" aria-label={t('主导航')}>
            <button className={`flex w-full items-center gap-3 rounded-xl px-3 py-2.5 text-left text-sm font-medium ${view === 'timeline' && !onlyFavorites && category === '全部' ? 'bg-sidebar-accent' : 'text-muted-foreground hover:bg-sidebar-accent hover:text-foreground'}`} onClick={showAll}>
              <Inbox className="size-[18px] text-primary" />{t('全部')}<span className="ms-auto rounded-full bg-primary px-2 py-0.5 text-xs text-primary-foreground">{showingAggregates&&timelineSummaryStatus!=='ready'?(timelineSummaryStatus==='loading'?'…':t('待刷新')):unreadTotal}</span>
            </button>
            <button className={`flex w-full items-center gap-3 rounded-xl px-3 py-2.5 text-left text-sm transition ${view === 'timeline' && onlyFavorites ? 'bg-sidebar-accent font-medium' : 'text-muted-foreground hover:bg-sidebar-accent hover:text-foreground'}`} onClick={showFavorites}><Bookmark className="size-[18px]" />{t('收藏')}</button>
            <button className={`flex w-full items-center gap-3 rounded-xl px-3 py-2.5 text-left text-sm transition ${view === 'runs' ? 'bg-sidebar-accent font-medium' : 'text-muted-foreground hover:bg-sidebar-accent hover:text-foreground'}`} onClick={() => navigate('runs')}><History className="size-[18px]" />{t('抓取记录')}</button>
          </nav>
          <div className="min-h-0 flex-1 overflow-y-auto overscroll-contain pb-4 [scrollbar-width:thin]">
          {!searchingPosts && <>
          <div className="mt-8 px-3 text-xs font-medium uppercase tracking-[0.16em] text-muted-foreground">{t('分类')}</div>
          <div className="mt-3 space-y-0.5">
            {categories.slice(1).map((item) => <button key={item} onClick={() => showCategory(item)} className={`flex w-full items-center gap-3 rounded-lg px-3 py-2 text-left text-sm transition ${view === 'timeline' && category === item ? 'bg-sidebar-accent font-medium text-foreground' : 'text-muted-foreground hover:bg-sidebar-accent hover:text-foreground'}`}><span className="size-3 shrink-0 rounded-full" style={{ backgroundColor: categoryAccent(item) }} /><span className="min-w-0 flex-1 truncate">{categoryLabel(item)}</span>{categoryPercentages[item]!==undefined&&<span className="text-xs tabular-nums text-muted-foreground">{categoryPercentages[item]}</span>}</button>)}
          </div>
          </>}
          </div>
          <button onClick={openSettings} className={`mt-2 flex shrink-0 items-center gap-7 rounded-xl px-3 py-2.5 text-sm transition ${view === 'settings' ? 'bg-sidebar-accent font-medium' : 'text-muted-foreground hover:bg-sidebar-accent hover:text-foreground'}`}><SettingsIcon count={pendingChannels}/>{t('设置')}</button>
        </aside>

        <main className="min-w-0 max-w-full bg-card pb-16 md:pb-0">
          {view === 'settings' ? <SettingsPanel collectors={collectors} {...settingsNavigation.props}
            onPostDensityChange={density=>{readerPreferenceRevision.current++;setPostDensity(density);}}
            onOpenSourceAuthor={openSourceAuthor} onCategoriesChange={(labels,renames,orderOnly)=>{
            categoryOrderRevision.current++;
            setConfiguredCategories(labels);
            if(orderOnly)return;
            setCategory(current=>renames.find(rename=>rename.from===current)?.to??current);
            setRefreshVersion(current=>current+1);
          }} onTranslationReplacesOriginalChange={(enabled)=>{readerPreferenceRevision.current++;setTranslationReplacesOriginal(enabled);if(enabled)setShowTranslations(true);}} onActionRetryCountChange={(count)=>{readerPreferenceRevision.current++;setActionRetryCount(count);}} onAutoReadChange={handleAutoReadChange}
            onXVideoQualityChange={value=>{readerPreferenceRevision.current++;setXVideoQuality(value);}}
            onMiniPlayerSideChange={side=>{readerPreferenceRevision.current++;setMiniPlayerSide(side);}}
            onMobileCategoryFilterSideChange={side=>{readerPreferenceRevision.current++;setMobileCategoryFilterSide(side);}} onFixedToolbarChange={setFixedToolbar} /> : view === 'runs' ? <CrawlRunsPanel onOpenSearch={(id,query)=>{showTimeline();setSearchAuthor(null);setSearchInstance(undefined);setSearchScope('external');setSearchOpen(true);setSearchDraft(query);void keywordSearch.start(query,id);scrollToListTop();}} /> : <>
          <div ref={authorSwipeSurface} className="relative">
          {(!compact.blocked||compact.mode==='directory'||compactProgressView||compact.recommendationPending)&&<>
          <div data-timeline-toolbar data-toolbar-hidden={!fixedToolbar&&toolbarHidden&&!readerNoticeError&&!xSearchVisible?'true':'false'}
            {...toolbarTaps} className={`sticky top-0 z-20 touch-manipulation bg-card/95 backdrop-blur-xl transition-transform duration-200 ease-out will-change-transform ${!fixedToolbar&&toolbarHidden&&!readerNoticeError&&!xSearchVisible?(compact.blocked&&!compact.inTopic?'-translate-y-full':'-translate-y-[calc(100%-1.8px)]'):'translate-y-0'}`}>
          {authorFilter ? <header data-author-timeline-header data-toolbar-blank className={`grid min-h-14 items-center gap-y-2 border-b border-border px-6 py-2 max-sm:px-3 ${authorCategorySelect ? 'grid-cols-[auto_minmax(0,1fr)_auto_auto] gap-x-1 sm:gap-x-2' : 'grid-cols-[auto_minmax(0,1fr)_auto] gap-x-2'}`}>
            <button type="button" className="grid size-9 shrink-0 place-items-center rounded-full text-muted-foreground transition hover:bg-muted hover:text-foreground" aria-label={t('返回之前的帖子列表')} onClick={closeAuthor}><ChevronLeft className="size-5" /></button>
            <div data-toolbar-blank className="min-w-0 text-left"><div className="w-fit max-w-full truncate text-sm font-semibold leading-5">{authorChannelId ? authorChannelName : currentAuthorHandle}</div><div className="w-fit max-w-full truncate text-xs leading-4 text-muted-foreground">{authorListReady&&<>{postTotal.toLocaleString(locale())} {podcastAuthorId?t('集'):authorChannelId?t('条视频'):t('条帖子')}</>}</div></div>
            {authorCategorySelect}
            <div className="ms-auto flex shrink-0 items-center">
              <button type="button" onClick={()=>void toggleAuthorBlock()} disabled={authorBlockSaving||Boolean(authorChannelId&&!authorChannel?.manageable)} className={`inline-flex shrink-0 items-center justify-center rounded-full text-xs font-medium transition hover:bg-muted focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring disabled:pointer-events-none ${authorCategorySelect?'size-9':'gap-1 px-2 py-1.5'} ${authorBlocked?'text-destructive hover:text-destructive':'text-muted-foreground hover:text-foreground'}`} aria-label={authorBlocked?`${t('取消屏蔽')} ${authorChannel?.name??authorFilter} ${t('的抓取')}`:`${t('屏蔽抓取')} ${authorChannel?.name??authorFilter}`} title={authorBlocked?t('取消屏蔽后，定时采集会重新收录该作者'):t('屏蔽后，定时采集不再收录该作者')}><Ban className="size-4" />{!authorCategorySelect&&(authorBlocked?t('取消屏蔽'):t('屏蔽抓取'))}</button>
              {(authorChannelId||configuredX.length>0)&&<button type="button" onClick={()=>void refreshAuthor()} disabled={(!authorChannelId&&!!xUnavailable)||authorFetch.status==='submitting'||authorRefreshPending||Boolean(authorChannelId&&(!authorChannel?.manageable||authorBlocked))} className="grid size-9 place-items-center rounded-full text-muted-foreground transition hover:bg-muted hover:text-foreground disabled:pointer-events-none" aria-label={podcastAuthorId?t('补抓节目单集'):authorChannelId?t('补抓频道视频'):(xUnavailable||t('刷新作者帖子'))} title={podcastAuthorId?t('补抓节目最近单集'):authorChannelId?t('补抓频道最近 50 条候选视频'):authorFetch.status==='failed'?(authorFetch.error||t('抓取或评分失败，点击重试')):authorFetch.status==='success'?`${t('已抓取并评分')} ${authorFetch.observedCount??0} ${t('条，点击再次刷新')}`:authorFetch.status==='classifying'?t('已抓取，分类评分待完成'):(xUnavailable||t('刷新作者帖子'))}><RefreshCw className={`size-4 ${['queued','fetching','classifying','waiting_collector'].includes(authorFetch.status)?'animate-spin':''}`} /></button>}
              {(!manualYouTube || manualChannelUrl) && <SourceLink href={manualChannelUrl ?? (podcastAuthorId?`https://www.xiaoyuzhoufm.com/podcast/${podcastAuthorId}`:authorChannelId?`https://www.youtube.com/channel/${authorChannelId}`:xProfileUrl(currentAuthorHandle||authorFilter,authorId))} onOpen={openSourceBrowser} className="inline-flex size-9 shrink-0 items-center justify-center rounded-full text-xs font-medium text-muted-foreground transition hover:bg-muted hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring" aria-label={authorChannelId?(podcastAuthorId?t('在小宇宙打开节目'):t('在 YouTube 打开频道')):`${t('在 X 打开作者')} ${currentAuthorHandle}`} title={authorChannelId?t('跳转到原站'):t('跳转到 X 作者主页')}>{authorChannelId?<YouTubePlatformIcon/>:<ExternalLink className="size-4" aria-hidden="true" />}</SourceLink>}
            </div>
            {!authorChannelId&&xUnavailable&&<small className="col-start-2 col-end-[-1] text-muted-foreground">{configuredX[0].name} · {xUnavailable}</small>}
            {!manualYouTube&&<AuthorSubscription key={authorFilter+':'+authorId} handle={authorFilter} userId={authorId} rows={collectors} categories={configuredCategories}
              channelName={authorChannelName} revision={subscriptionRevision}
              onChange={(_,userId)=>{
                if(authorFilterRef.current!==authorFilter || authorIdRef.current!==authorId)return;
                if(!authorId && userId && /^[1-9]\d{0,24}$/.test(userId)) {
                  const url=new URL(window.location.href);
                  url.searchParams.set('userId',userId);
                  window.history.replaceState(window.history.state,'',url);
                  rememberAuthorId(userId);
                }
                setSubscriptionRevision(n=>n+1)
              }}/>}
            {authorChannelId&&!emptyChannelError&&authorFetch.status!=='idle'&&<p role="status" className="col-start-2 col-end-[-1] text-xs text-muted-foreground">
              {authorFetch.status==='submitting'?t('正在提交补抓'):authorFetch.status==='queued'?(podcastAuthorId?t('已排队，等待小宇宙采集'):t('已排队，等待 YouTube Collector')):authorFetch.status==='fetching'?(podcastAuthorId?t('正在补抓节目单集'):t('正在补抓频道视频')):authorFetch.status==='success'?`${t('补抓完成，新增')} ${authorFetch.insertedCount??0} ${t('条')}`:authorFetch.error||t('频道补抓失败')}
            </p>}
          </header> : topicView&&compact.job ? <TopicFilterToolbar filter={compact.job.filter} accent={categoryAccent(compact.job.filter.category||'全部')} onBack={compact.selectedTopic?compact.back:compact.normal} inTopic={!!compact.selectedTopic} recommendedOnly={compact.recommendedOnly} onRecommendedChange={compact.setRecommendedOnly}/> : <header data-list-filter-header className={listFilterHeaderClass} data-toolbar-blank>
            {searchOpen ? <KeywordSearchBar openPostId={xPostId=>{searchInput.current?.blur();void navigateToReference({xPostId,author:t('原推'),handle:'',text:'',contentTruncated:false,links:[],mediaUrls:[]})}} instances={searchInstances} chosen={searchInstance??keywordSearch.state.collectorInstanceId} scope={activeSearchScope} draft={searchDraft} input={searchInput}
              busy={externalSearchEnabled && keywordSearch.state.status==='loading' && keywordSearch.state.query===searchDraft.trim()}
              author={searchAuthor} onAuthor={value=>{
                setSearchAuthor(value);
                if(value)setSearchDraft('');
                setSearchQuery(value || shortKeyword(searchDraft) ? '' : searchDraft.trim());
                scrollToListTop();
              }}
              onDraft={value=>{
                setSearchDraft(value);
                if(!externalSearchEnabled && !value.trim()) setSearchQuery('');
              }} onClose={closeKeywordSearch} onScope={(scope,id)=>{
                if(scope===searchScope&&id===searchInstance)return;
                setSearchAuthor(null);setSearchInstance(id);
                keywordSearch.reset();setSearchScope(scope);
              }} onSubmit={()=>{
                if(externalSearchEnabled){
                  const chosen=searchInstance??keywordSearch.state.collectorInstanceId
                  if(searchInstances.some(row=>row.available&&row.id===chosen))void keywordSearch.start(searchDraft.trim(),undefined,chosen)
                }else setSearchQuery(searchDraft.trim());
                searchInput.current?.blur();scrollToListTop();
              }}/> : <div data-toolbar-blank className="flex w-full min-w-0 items-center gap-1 max-sm:gap-0">
              <div ref={toolbarFilters} className="min-w-0 touch-pan-x overflow-x-auto overscroll-x-contain [scrollbar-width:none] [-webkit-overflow-scrolling:touch] [&::-webkit-scrollbar]:hidden">
              <div data-list-filter-values className={listFilterValuesClass}>
                <div className={listFilterUnreadClass}><Switch checked={onlyUnread} onCheckedChange={(value)=>{if(compact.inTopic||compact.mode==='directory')compact.normal();setOnlyUnread(value);}} size="sm" aria-label={t('只显示未读')} style={onlyUnread ? { backgroundColor: categoryAccent(category) } : undefined} />{t('未读')}</div>

                <span className="mx-0.5 h-5 w-px shrink-0 bg-border max-sm:mx-0 max-sm:h-4" aria-hidden="true" />
                <button ref={qualityButton} type="button" onTouchStart={(event)=>{const touch=event.touches[0];qualityTouch.current=touch?{x:touch.clientX,y:touch.clientY}:null;}} onTouchEnd={(event)=>{const start=qualityTouch.current;qualityTouch.current=null;const touch=event.changedTouches[0];if(!start||!touch||Math.hypot(touch.clientX-start.x,touch.clientY-start.y)>12)return;event.preventDefault();event.stopPropagation();qualityTouchHandledAt.current=performance.now();toggleQualityPanel();}} onTouchCancel={()=>{qualityTouch.current=null;}} onClick={()=>{if(performance.now()-qualityTouchHandledAt.current<600)return;toggleQualityPanel();}} className={`${listFilterChipClass} touch-manipulation select-none transition ${qualityRange[0]!==0||qualityRange[1]!==10?'text-white shadow-sm':'bg-muted text-muted-foreground hover:text-foreground'}`} style={qualityRange[0]!==0||qualityRange[1]!==10?{backgroundColor:categoryAccent(category)}:undefined} aria-pressed={qualityRange[0]!==0||qualityRange[1]!==10} aria-expanded={qualityPanelOpen} aria-label={t('筛选质量分数')} title={t('筛选质量分数')}><Sparkles className="size-4" />{qualityRange[0]!==0||qualityRange[1]!==10?<bdi dir="ltr">{qualityRange[0]}–{qualityRange[1]}</bdi>:t('质量')}</button>
                {showingAggregates&&<DropdownMenu>
                  <DropdownMenuTrigger type="button" className={toolbarMenuTriggerClass} style={{backgroundColor:categoryAccent(category)}} aria-label={t('选择聚合排序方式')}>
                    {t(aggregateSortLabels[aggregateSort])}
                    {aggregateSort==='quality'?<ScoreDescendingIcon className={listFilterDateIconClass} />:<ChevronDown className={listFilterDateIconClass} />}
                  </DropdownMenuTrigger>
                  <DropdownMenuContent align="start" sideOffset={8} className={toolbarMenuContentClass}>
                    <DropdownMenuRadioGroup value={aggregateSort} onValueChange={(value)=>setAggregateSort(value as AggregateSort)}>
                      {Object.entries(aggregateSortLabels).map(([value,label])=><DropdownMenuRadioItem
                        closeOnClick key={value} value={value} aria-label={value==='quality'?t('分数倒序'):undefined}
                        className={`${toolbarMenuItemClass} ${aggregateSort===value?'focus:**:text-white':''} ${value==='quality'?'[&_[data-slot=dropdown-menu-radio-item-indicator]]:hidden':''}`}
                        style={aggregateSort===value?{color:'#fff',backgroundColor:categoryAccent(category)}:undefined}
                      >
                        {t(label)}
                        {value==='quality'&&<ScoreDescendingIcon className="absolute right-1.5 size-4" />}
                      </DropdownMenuRadioItem>)}
                    </DropdownMenuRadioGroup>
                  </DropdownMenuContent>
                </DropdownMenu>}
                <DropdownMenu>
                  <DropdownMenuTrigger type="button" className={toolbarMenuTriggerClass} style={{backgroundColor:categoryAccent(category)}} aria-label={t('选择日期范围')} title={showingAggregates?t('按最近引用时间筛选'):onlyFavorites?t('按收藏时间筛选'):t('按帖子时间筛选')}>
                    {dateRange==='all'?t('全部'):dateRange}<ChevronDown className={listFilterDateIconClass} />
                  </DropdownMenuTrigger>
                  <DropdownMenuContent align="start" sideOffset={8} className={toolbarMenuContentClass}>
                    <DropdownMenuRadioGroup value={dateRange} onValueChange={(value)=>setDateRange(value as DateRange)}>
                      {(['1d','5d','30d','all'] as const).map((value)=><DropdownMenuRadioItem closeOnClick key={value} value={value} className={`${toolbarMenuItemClass} ${dateRange===value?'focus:**:text-white':''}`} style={dateRange===value?{color:'#fff',backgroundColor:categoryAccent(category)}:undefined}>{value==='all'?t('全部'):value}</DropdownMenuRadioItem>)}
                    </DropdownMenuRadioGroup>
                  </DropdownMenuContent>
                </DropdownMenu>
                <ReaderContentFilterButton key={onlyFavorites?'favorites':'timeline'} value={contentFilters} accent={categoryAccent(category)} onApply={next=>{
                  if(contentFilterParams(next).toString()===contentQuery)return;
                  if(onlyFavorites)setFavoriteContentFilters(next);
                  else{
                    setTimelineContentFilters(next);
                    persistModeFilters(false,{...timelineModeFilters.current,contentFilters:next});
                  }
                  scrollToListTop();
                }}/>
              </div>
              </div>
              <div data-toolbar-blank="spacer" className="min-w-8 flex-1 self-stretch" />
              <div className="flex shrink-0 items-center gap-1.5 pl-1 max-sm:gap-px max-sm:pl-1">
                <button type="button" className={`${listFilterActionClass} text-muted-foreground transition hover:bg-muted hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring`} aria-label={t('搜索帖子')} title={t('搜索')} onClick={() => { setSearchOpen(true);window.requestAnimationFrame(() => searchInput.current?.focus()); }}><Search className="size-[18px]" /></button>
              </div>
            </div>}
          </header>}
          {onlyFavorites&&!authorFilter&&!xSearchVisible&&!searchingPosts&&<FavoriteKindFilter value={favoriteFilter} onChange={setFavoriteFilter}/>}
          {!xSearchVisible&&!compact.inTopic&&!compact.blocked&&<ListScrollProgress accent={categoryAccent(category)} feed={feedProgressData} feedState={feedProgressState.current}/>}
          {!xSearchVisible&&view === 'timeline'&&!selected&&!imageViewer&&<ReaderNotice unit={(showingAggregates&&!compact.inTopic)?t('项'):t('条')} error={readerNoticeError} unread={refreshNotice} onDismiss={dismissReaderNotice}/>}
          </div>
          {!authorFilter&&!xSearchVisible&&!searchingPosts&&<MobileCategoryFilter side={mobileCategoryFilterSide} categories={categories} percentages={categoryPercentages} value={category} onCategoryChange={showMobileCategory} />}
          </>}
          <div ref={pullSurface} data-reader-list-surface className="relative">
          {(!compact.blocked||compact.mode==='directory'||compactProgressView)&&<div className="pointer-events-none absolute inset-x-0 top-0 grid h-12 -translate-y-full place-items-center text-sm text-muted-foreground" aria-live="polite">
            <div className="flex items-center gap-2"><RefreshCw ref={pullIcon} className={`size-4 ${pullRefreshing ? 'animate-spin' : ''}`} /><span ref={pullLabel}>{pullRefreshing ? t('正在刷新…') : t('下拉刷新')}</span></div>
          </div>}
          {xSearchVisible&&<XSearchResults state={keywordSearch.state} retry={()=>{
            const id=searchInstance??keywordSearch.state.collectorInstanceId
            if(!searchInstances.some(row=>row.available&&row.id===id))return window.alert(t('请重新选择可用的采集器'))
            void keywordSearch.start(keywordSearch.state.query,undefined,id)
          }}/>}

          {!compact.blocked&&<>
          <section hidden={xSearchVisible&&!xResultPageReady} aria-label={showingAggregates?t('聚合围观时间线'):t('信息时间线')} data-aggregate-style={showingAggregates?aggregateStyle:undefined}>
            <MasonryTimeline>
            {(!authorListReady?[]:showingAggregates?visibleTimelineEntries:visiblePosts.map((post):TimelineDisplayEntry=>({kind:'single',post}))).map((entry) => {
              if(entry.kind==='group'){const group=entry.group;
              const members=membersByKey[group.xPostId];
              const header=headerPostFromAggregate(group);
              const groupQualityScore=group.groupQualityScore??group.qualityScore;
              const aggregateFetch=aggregateFetches[group.xPostId];
              const aggregateFetching=!!aggregateFetch&&aggregateFetch.status!=='failed'&&!aggregateFetch.paused;
              const loaded=members?.posts??[];
              const displayedMemberCount=group.matchedCount;
              const hasUnloadedMembers=Boolean(members?.nextCursor)||loaded.filter(post=>post.treeReadable!==false).length<displayedMemberCount;
              const progressUnread=group.unreadCount+Number(group.rootParticipates&&group.rootUnread);
              const hasReadAndUnreadMembers=progressUnread>0&&group.memberCount+Number(group.rootParticipates)>progressUnread;
              const rootExpanded=expandedPostBodies.has(`agg:${group.xPostId}`);
              const theme=aggregateTheme(aggregateStyle,densityClasses);
              const accordionOpen=!theme.accordion||accordionOpenKey===group.xPostId;
              const membersOpen=aggregateMembersOpen(group.xPostId);
              const visibleContextIds=membersOpen&&!compact.inTopic
                ? loaded.filter(post=>post.treeContextReadable&&post.unread).map(post=>Number(post.id))
                : [];
              const groupSwipeUnread=group.entryUnread||visibleContextIds.length>0;
              const toggleAccordion=(event: { stopPropagation: () => void })=>{
                event.stopPropagation();
                setAccordionOpenKey((current)=>{
                  if(current===group.xPostId){accordionCollapsedRef.current=true;return null;}
                  accordionCollapsedRef.current=false;
                  return group.xPostId;
                });
              };
              return <div key={group.xPostId} data-aggregate-key={group.xPostId} data-timeline-key={group.xPostId} data-aggregate-open={String(membersOpen)} data-root-preview-lines={6}>
                <SwipeableGroup pending={pendingActions.has(`group:${group.xPostId}`)} unread={groupSwipeUnread} removeOnRead={(onlyUnread||compact.inTopic)&&group.entryUnread&&!hasUnloadedMembers} className={theme.groupClass} surfaceClassName={theme.surfaceClass} onAction={(isRead,contextPostId)=>{
                  if(contextPostId)return confirmRead([contextPostId],true,true);
                  traceReaderEvent('swipe_commit',{group:group.xPostId,reason:isRead?'read':'unread',scroll:Math.round(window.scrollY)});
                  return requestGroupSwipe(group,isRead,visibleContextIds);
                }}>
                  <article data-topic-progress-post={compact.inTopic&&group.rootMatches?header.id:undefined} data-aggregate-context="" data-post-id={group.rootMatches?header.id:undefined} data-unread={group.rootMatches&&group.rootUnread?'true':'false'} className={`timeline-card-root ${theme.header}`} onClick={(event)=>toggleListPostBody(event,`agg:${header.xPostId}`,header.contentTruncated)}>
                    <div className="reader-video-row timeline-card-row flex gap-3.5">
                      {pendingActions.has(`group:${group.xPostId}`)&&<LoaderCircle className="timeline-card-indicator absolute start-1 top-6 size-4 animate-spin text-primary" aria-label={t('保存聚合已读状态')}/>}
                      {!pendingActions.has(`group:${group.xPostId}`)&&group.entryUnread && <span className={`timeline-card-indicator absolute start-2 top-7 rounded-full ${hasReadAndUnreadMembers?'size-2 border border-primary bg-[linear-gradient(to_right,var(--primary)_50%,white_50%)]':'size-1.5 bg-primary'}`} aria-hidden="true" />}
                      <div className={`relative flex w-10 shrink-0 flex-col items-center reader-edge-avatar ${theme.rail?'self-stretch':''}`}>
                        <div className="relative self-start">
                          {group.handle ? <button data-post-swipe-ignore type="button" className="relative z-10 self-start rounded-full bg-card focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring" aria-label={`${t('查看 {author} 的全部帖子', {author: group.authorName})}`} onClick={(event)=>{event.stopPropagation();openAuthor(header);}}><Avatar post={header} preferHighResolution /></button> : <Avatar post={header} preferHighResolution />}
                          {diagnostics && <ReadDiagnosticMark diagnostics={diagnostics} enabled={autoReadEnabled} postId={header.id} unread={group.rootUnread} eligible={!!group.localPostId&&group.rootMatches} kind={t('聚合原帖')} remaining={group.matchedUnreadCount} />}
                        </div>
                        {theme.rail&&loaded.length>0&&<span className="mt-1.5 w-px flex-1 bg-border" aria-hidden="true" />}
                      </div>
                      <div className="min-w-0 flex-1">
                        <div className="flex min-w-0 items-center gap-2 text-sm">
                          {group.handle ? <button data-post-swipe-ignore type="button" className="relative z-10 flex min-w-0 items-center gap-2 text-left hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring" onClick={(event)=>{event.stopPropagation();openAuthor(header);}}><span className="truncate font-semibold">{group.authorName}</span><span dir="ltr" className="truncate text-muted-foreground">{group.handle}</span></button> : <span className="truncate font-semibold">{group.authorName}</span>}
                          <span className="text-muted-foreground">·</span>
                          <span className="shrink-0 text-muted-foreground">{group.time}</span>
                          {!theme.accordion&&!theme.countChips&&<span className="ms-auto shrink-0 text-xs text-muted-foreground">{group.matchedCount} {t('条跟帖')}</span>}
                          {!theme.accordion&&<button data-post-swipe-ignore type="button" className="aggregate-inline-toggle" aria-label={`${membersOpen?t('收起'):t('展开')} ${group.authorName} ${t('的')} ${group.matchedCount} ${t('条跟帖')}`} aria-expanded={membersOpen} aria-controls={`aggregate-members-${group.xPostId}`} title={`${membersOpen?t('收起'):t('展开')}${t('跟帖')}`} onClick={(event)=>{event.stopPropagation();setCollapsedAggregateKeys((current)=>{const next=new Set(current);if(next.has(group.xPostId))next.delete(group.xPostId);else next.add(group.xPostId);return next;});}}><span className="aggregate-inline-toggle__face"><ChevronDown className="size-4" aria-hidden="true" /></span></button>}
                        </div>
                        {theme.countChips&&<div className="mt-1 flex flex-wrap items-center gap-1.5"><span className="rounded-full bg-muted px-2 py-0.5 text-xs text-muted-foreground">{group.matchedCount} {t('条跟帖')}</span></div>}
                        <AggregateRootBody text={translatedBody(header.text, header.translation, translationReplacesOriginal, showTranslations)} continuation={translationReplacesOriginal&&header.translationCursor&&continuationFor(header)} density={postDensity} className={translatedBodyClassName(header.translation, translationReplacesOriginal, showTranslations, `${theme.headerBody} text-post-foreground`, densityClasses.translation)} expanded={rootExpanded} hasExtraContent={header.contentTruncated} onToggle={()=>toggleExpandedBody(`agg:${group.xPostId}`)} />
                        {rootExpanded&&header.contentTruncated&&<p className="mt-1 text-xs text-muted-foreground">{t('原推正文已达到本地保存上限')}</p>}
                        <MissingRepostAction post={header} onOpenReference={openReference} />
                        <PostLinks post={header} expanded={expandedLinkLists.has(header.id)} onToggle={()=>setExpandedLinkLists((current)=>{const next=new Set(current);if(next.has(header.id))next.delete(header.id);else next.add(header.id);return next;})} onOpenArticle={routePostLinkCard} />
                        <PostMedia post={header} alignWithAvatarOnMobile onOpen={(index)=>setImageViewer({post:header,index})} />
                        {header.translation&&showTranslations&&!translationReplacesOriginal&&<div className={`relative z-10 ${translationCardClasses} ${densityClasses.translation}`}><span className="font-medium">{t('{language}翻译：', { language: languageLabel(header.translationTarget || 'zh') })}</span><InlinePostText text={header.translation} />{header.translationCursor&&<div>{continuationFor(header)}</div>}</div>}
                        <div data-post-swipe-ignore className={`${densityClasses.footer} flex min-w-0 items-center gap-2`} onClick={(event)=>event.stopPropagation()}>
                          <div className="flex min-w-0 flex-1 items-center gap-2 overflow-hidden">
                            {postCategoryBadge(header)}
                            {group.rootMatches&&<RecommendationBadge isRecommended={header.isRecommended} topic={compact.inTopic}/>}
                            {groupQualityScore!==undefined&&<span className="inline-flex shrink-0 items-center gap-0.5 text-xs font-medium text-muted-foreground" title={`${t('组内最高质量分')} ${groupQualityScore}/10`}><Sparkles className="size-3" />{groupQualityScore}</span>}
                            <span className="inline-flex min-w-0 items-center gap-1 text-xs text-muted-foreground" title={`${t('来源 ·')} ${group.sourceName}`}><XPlatformIcon className="size-3 shrink-0" /><span className="truncate">{group.sourceName}</span></span>
                          </div>
                          <div className="post-card-actions post-list-actions">
                            {group.localPostId?<>
                              <button type="button" className="relative z-10 inline-flex shrink-0 items-center rounded-full p-2 text-muted-foreground transition hover:bg-background hover:text-foreground" aria-label={t('用 AI 解释原帖')} title="AI" onClick={()=>openAiPost(header)}><Bot className="size-4" /></button>
                              {renderTranslationButton(header, 'header')}
                              <FavoriteButton className="relative z-10 rounded-full p-2 hover:bg-background" favorite={header.favorite} kind={header.favoriteKind} pending={pendingActions.has(`favorite:${header.id}`)} onSelect={kind=>void toggleFavorite(header.id,kind!==null,kind??undefined)}/>
                            </>:<button type="button" data-aggregate-root-fetch className="relative z-10 inline-flex shrink-0 items-center gap-1 rounded-full px-2.5 py-2 text-xs text-muted-foreground transition hover:bg-background hover:text-foreground disabled:cursor-wait disabled:opacity-60" aria-label={aggregateFetch?.paused?t('查看原帖抓取进度'):aggregateFetch?.status==='failed'?t('重试抓取原帖'):t('抓取原帖')} title={aggregateFetch?.error||referenceFetchLabel(aggregateFetch?.status)} disabled={aggregateFetching} onClick={()=>void fetchAggregateRoot(group)}>{aggregateFetching?<LoaderCircle className="size-4 animate-spin" />:<RefreshCw className="size-4" />}<span>{aggregateFetch?.paused?t('进度'):aggregateFetch?.status==='failed'?t('重试'):t('抓取')}</span></button>}
                            <PostShareButton post={{ ...sharePostData(header), text: group.fetched ? header.text : group.text || group.summary }} list label={t('分享原帖')} />
                            <ListPostDetailButton onOpen={()=>openGroupDetail(group,header)} />
                          </div>
                        </div>
                      </div>
                    </div>
                  </article>
                  {theme.accordion&&<button data-post-swipe-ignore type="button" className="flex w-full items-center justify-between border-t border-border/70 py-2.5 pl-[4.875rem] pr-6 text-sm text-muted-foreground transition hover:bg-muted/40 hover:text-foreground max-sm:pl-[4.375rem] max-sm:pr-4" aria-expanded={accordionOpen} aria-label={accordionOpen?t('收起跟帖'):t('展开跟帖')} onClick={toggleAccordion}><span>{group.matchedCount} {t('条跟帖')}</span><ChevronDown className={`size-4 shrink-0 transition-transform ${accordionOpen?'rotate-180':''}`} /></button>}
                  <div id={`aggregate-members-${group.xPostId}`} hidden={!membersOpen} className={`aggregate-members ${theme.membersClass??''}`}>
                  {(!members||members.loading)&&loaded.length===0&&<div className={`px-6 py-3 text-sm text-muted-foreground max-sm:px-4 ${theme.accordion?'ps-11 max-sm:ps-9':''}`}>{t('正在加载跟帖…')}</div>}
                  {members?.error&&<div className={`flex items-center gap-2 px-6 py-3 text-sm text-muted-foreground max-sm:px-4 ${theme.accordion?'ps-11 max-sm:ps-9':''}`}><span>{members.error}</span><Button variant="outline" size="sm" onClick={()=>members?.refreshRequired?setRefreshVersion(value=>value+1):void loadAggregateMembers(group.xPostId,members?.nextCursor)}>{members?.refreshRequired?t('刷新列表'):t('重试')}</Button></div>}
                  {loaded.map((post, index)=>{
                    const parentKey=post.treeParentKey??group.xPostId;
                    const hideQuote=post.quote?.xPostId===parentKey;
                    const hideReply=post.replyToXPostId===parentKey;
                    const lastMember=index===loaded.length-1&&!members?.nextCursor;
                    const contextReadable=!compact.inTopic&&post.treeContextReadable===true;
                    const readable=memberAutoReadable(post,compact.inTopic);
                    const level=(post.treeDepth??0)+1;
                    const levelLabel=level>2?t('第 {level} 层', { level }):undefined;
                    const savingRead=pendingActions.has(`read:${post.id}`);
                    const readIndicator=savingRead
                      ? <LoaderCircle className="size-4 animate-spin text-primary max-sm:size-2" aria-label={t('保存已读状态')}/>
                      : post.unread && <span className="block size-1.5 rounded-full bg-primary"/>;
                    return <article key={post.id} data-topic-progress-post={compact.inTopic&&post.treeReadable!==false?post.id:undefined} data-post-id={readable?post.id:undefined} data-unread={readable&&post.unread?'true':'false'} data-swipe-context-post={contextReadable?post.id:undefined} data-aggregate-member="" data-tree-depth={post.treeDepth} data-tree-parent={post.treeParentKey} style={treeIndent(post.treeDepth)} className={theme.member} onClick={(event)=>toggleListPostBody(event,post.id)}>
                      {readIndicator&&<div className={`pointer-events-none absolute max-sm:hidden ${savingRead?'start-1 top-5':theme.shrinkMember?'start-2 top-5':'start-2 top-7'}`}>{readIndicator}</div>}
                      <div className="flex gap-3.5" style={{'--reader-video-avatar-width':theme.shrinkMember?'1.75rem':theme.smallMember?'2rem':'2.5rem'} as CSSProperties}>
                        <div className={`relative flex w-[var(--reader-video-avatar-width)] shrink-0 flex-col items-center ${theme.rail?'self-stretch':''}`}>
                          {theme.rail&&<span className={`absolute left-1/2 w-px -translate-x-1/2 bg-border ${lastMember?'top-0 h-3':'inset-y-0'}`} aria-hidden="true" />}
                          <div className={`relative z-10 self-start ${theme.rail?'mt-2.5 max-sm:mt-0.5':''}`}>
                            {readIndicator&&<div className="aggregate-member-read-indicator pointer-events-none absolute end-full top-1/2 me-1 hidden -translate-y-1/2 max-sm:block">{readIndicator}</div>}
                            <button data-post-swipe-ignore type="button" className="relative block rounded-full bg-card focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring" aria-label={`${t('查看 {author} 的全部帖子', {author: post.author})}${levelLabel?`，${levelLabel}`:''}`} title={levelLabel} onClick={(event)=>{event.stopPropagation();openAuthor(post);}}>
                              <Avatar post={post} small={theme.smallMember} compact={theme.shrinkMember} preferHighResolution />
                              {levelLabel&&<span data-reply-level aria-hidden="true" className="pointer-events-none absolute -right-[3px] -bottom-px grid h-[17px] min-w-[17px] place-items-center rounded-[7px] border border-card bg-muted px-0.5 text-[11px] leading-none font-semibold text-primary tabular-nums">{level}</span>}
                            </button>
                            {diagnostics && <ReadDiagnosticMark diagnostics={diagnostics} enabled={autoReadEnabled} postId={post.id} unread={post.unread} eligible={readable} kind={!compact.inTopic&&post.treeReadable===false?t('上下文跟帖'):t('跟帖')} />}
                          </div>
                        </div>
                        <div className="min-w-0 flex-1">
                          <div className="flex items-center gap-2 text-sm"><button data-post-swipe-ignore type="button" className="relative z-10 flex min-w-0 items-center gap-2 text-left hover:underline" onClick={(event)=>{event.stopPropagation();openAuthor(post);}}><span className="truncate font-semibold">{post.author}</span><span dir="ltr" className="truncate text-muted-foreground">{post.handle}</span></button><span className="text-muted-foreground">·</span><span className="shrink-0 text-muted-foreground">{post.time}</span></div>
                          {!hideReply&&<ReplyParentCard continuationFor={continuationFor} showTranslations={showTranslations} translationReplacesOriginal={translationReplacesOriginal} post={post} density={postDensity} onOpen={openReplyParent} onOpenImage={(parent,index)=>setImageViewer({post:parent,index})} onOpenArticle={routePostLinkCard}/>}
                          {post.repost&&!isCommentedRepost(post)?<RepostPostCard continuation={translationReplacesOriginal&&post.translationCursor&&continuationFor(post)} post={post} translationReplacesOriginal={translationReplacesOriginal} showTranslations={showTranslations} density={postDensity} bodyPreview={{expanded:expandedPostBodies.has(post.id),onToggle:()=>toggleExpandedBody(post.id)}} onOpenReference={openReference} onOpenArticle={routePostLinkCard}/>:<AggregateMemberBody text={translatedBody(post.text, post.translation, translationReplacesOriginal, showTranslations)} continuation={translationReplacesOriginal&&post.translationCursor&&continuationFor(post)} density={postDensity} className={translatedBodyClassName(post.translation, translationReplacesOriginal, showTranslations, `${theme.memberBody} text-post-foreground`, densityClasses.translation)} expanded={expandedPostBodies.has(post.id)} onToggle={()=>toggleExpandedBody(post.id)} />}
                          <MissingRepostAction post={post} onOpenReference={openReference} />
                          {(!post.repost||isCommentedRepost(post))&&<PostLinks post={post} expanded={expandedLinkLists.has(post.id)} onToggle={() => setExpandedLinkLists((current) => { const next=new Set(current); if(next.has(post.id))next.delete(post.id);else next.add(post.id); return next; })} onOpenArticle={routePostLinkCard} />}
                          {!hideQuote&&<QuotePostCard showTranslations={showTranslations} translationReplacesOriginal={translationReplacesOriginal} post={post} density={postDensity} onOpenReference={openReference} />}
                          {(!post.repost||isCommentedRepost(post))&&<PostMedia post={post} alignWithAvatarOnMobile onOpen={(index) => setImageViewer({ post, index })} />}
                          {post.translation && showTranslations && !translationReplacesOriginal && <div className={`relative z-10 ${translationCardClasses} ${densityClasses.translation}`}><span className="font-medium">{t('{language}翻译：', { language: languageLabel(post.translationTarget || 'zh') })}</span><InlinePostText text={post.translation} />{post.translationCursor&&<div>{continuationFor(post)}</div>}</div>}
                          <div data-post-swipe-ignore className={`${densityClasses.footer} flex min-w-0 items-center gap-2`} onClick={(event)=>event.stopPropagation()}>
                            <div className="flex min-w-0 flex-1 items-center gap-2 overflow-hidden">
                              {autoReadFailures.has(post.id)&&!pendingActions.has(`read:${post.id}`)&&<button type="button" data-post-swipe-ignore className="relative z-10 shrink-0 text-xs text-red-600 hover:underline dark:text-red-400" aria-label={t('自动已读失败，点击重试')} onClick={(event)=>{event.stopPropagation();void confirmRead([post.id],true,true);}}>{t('自动已读失败')}</button>}{postCategoryBadge(post)}<RecommendationBadge isRecommended={post.isRecommended} topic={compact.inTopic} />{post.qualityScore!==undefined?<span className="inline-flex shrink-0 items-center gap-0.5 text-xs font-medium text-muted-foreground"><Sparkles className="size-3" />{post.qualityScore}</span>:<span className="text-xs text-muted-foreground">{t('未评分')}</span>}{!theme.quietMemberFooter&&<SourceAttribution source={post.source} youtube={isYouTubePost(post.xPostId)} podcast={!!post.podcast} />}
                            </div>
                            <div className="post-card-actions post-list-actions">
                              {!isYouTubePost(post.xPostId)&&<button type="button" className="relative z-10 inline-flex shrink-0 items-center rounded-full p-2 text-muted-foreground transition hover:bg-background hover:text-foreground" aria-label={t('用 AI 解释')} title="AI" onClick={() => openAiPost(post)}><Bot className="size-4" /></button>}
                              {renderTranslationButton(post, 'member', hideQuote, hideReply)}
                              <FavoriteButton className="relative z-10 rounded-full p-2 hover:bg-background" favorite={post.favorite} kind={post.favoriteKind} pending={pendingActions.has(`favorite:${post.id}`)} onSelect={kind=>void toggleFavorite(post.id,kind!==null,kind??undefined)}/>
                              <PostShareButton post={sharePostData(post)} list />
                              <ListPostDetailButton onOpen={()=>openGroupDetail(group,post)} />
                            </div>
                          </div>
                        </div>
                      </div>
                    </article>;
                  })}
                  {loaded.length===0&&<p className="px-6 py-4 text-sm text-muted-foreground">{t('当前条件下无匹配跟帖')}</p>}
                  {members?.nextCursor&&!members.error&&<div data-post-swipe-ignore className={`${theme.accordion?'ps-11 pe-6 max-sm:ps-9 max-sm:pe-4':'border-t border-border/70 px-6 max-sm:px-4'} py-3`}><Button variant="outline" size="sm" disabled={members.loading} onClick={()=>void loadAggregateMembers(group.xPostId,members.nextCursor)}>{members.loading?t('正在加载…'):t('再加载最多 50 条跟帖')}</Button></div>}
                  </div>
                </SwipeableGroup>
              </div>;
            }
            const post=entry.post;
            const youtube=isYouTubePost(post.xPostId);
            const postTranslation = post.translation && showTranslations && !translationReplacesOriginal && <div className={`relative z-10 ${translationCardClasses} ${densityClasses.translation}`}><span className="font-medium">{t('{language}翻译：', { language: languageLabel(post.translationTarget || 'zh') })}</span><InlinePostText text={post.translation} />{post.translationCursor&&<div>{continuationFor(post)}</div>}</div>;
            return (
              <SwipeablePost pending={pendingActions.has(`read:${post.id}`)} key={post.id} post={post} removeOnRead={(onlyUnread||compact.inTopic)&&(post.unread||autoReadRetained.has(post.id))} swipeDisabled={Boolean(authorFilter)||xSearchVisible} progressRow={compact.inTopic} onAction={applyPostSwipe} onSelect={(item,event)=>toggleListPostBody(event,item.id)} className={`timeline-card-root group px-6 transition hover:bg-muted/55 max-sm:px-4 ${densityClasses.article}`}>
                <div className="reader-video-row timeline-card-row flex gap-3.5">
                  {pendingActions.has(`read:${post.id}`)?<LoaderCircle className="timeline-card-indicator absolute start-1 top-6 size-4 animate-spin text-primary" aria-label={t('保存已读状态')}/>:post.unread&&<span className="timeline-card-indicator absolute start-2 top-7 size-1.5 rounded-full bg-primary"/>}
                  <div className="reader-edge-avatar relative z-10 self-start shrink-0">
                    {youtube&&!post.youtubeChannelId?<Avatar post={post} preferHighResolution />:<button data-post-swipe-ignore type="button" className="relative block rounded-full focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring" aria-label={`${t('查看 {author} 的全部帖子', {author: post.author})}`} onClick={(event)=>{event.stopPropagation();openAuthor(post);}}><Avatar post={post} preferHighResolution /></button>}
                    {diagnostics && <ReadDiagnosticMark diagnostics={diagnostics} enabled={autoReadEnabled} postId={post.id} unread={post.unread} eligible kind={t('独立帖')} />}
                  </div>
                  <div className="min-w-0 flex-1">
                    <div className="flex items-center gap-2 text-sm">{youtube&&!post.youtubeChannelId?<span className="truncate font-semibold">{post.author}</span>:<button data-post-swipe-ignore type="button" className="relative z-10 flex min-w-0 items-center gap-2 text-left hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring" aria-label={`${t('查看 {author} 的全部帖子', {author: post.author})}`} onClick={(event)=>{event.stopPropagation();openAuthor(post);}}><span className="truncate font-semibold">{post.author}</span><span dir="ltr" className="truncate text-muted-foreground">{post.handle}</span></button>}<span className="text-muted-foreground">·</span><span className="shrink-0 text-muted-foreground">{post.time}</span>{onlyFavorites&&!authorFilter&&<><span className="text-muted-foreground">·</span><span className="shrink-0 text-muted-foreground">{t('收藏')} {post.favoriteTime||t('时间未知')}</span></>}</div>
                    <ReplyParentCard continuationFor={continuationFor} showTranslations={showTranslations} translationReplacesOriginal={translationReplacesOriginal} post={post} density={postDensity} onOpen={openReplyParent} onOpenImage={(parent,index)=>setImageViewer({post:parent,index})} onOpenArticle={routePostLinkCard}/>
                    {post.repost&&!isCommentedRepost(post)?<RepostPostCard continuation={translationReplacesOriginal&&post.translationCursor&&continuationFor(post)} post={post} translationReplacesOriginal={translationReplacesOriginal} showTranslations={showTranslations} density={postDensity} bodyPreview={{expanded:expandedPostBodies.has(post.id),onToggle:()=>toggleExpandedBody(post.id)}} onOpenReference={openReference} onOpenArticle={routePostLinkCard}/>:<CollapsiblePostBody text={translatedBody(post.text, post.translation, translationReplacesOriginal, showTranslations)} continuation={translationReplacesOriginal&&post.translationCursor&&continuationFor(post)} density={postDensity} className={translatedBodyClassName(post.translation, translationReplacesOriginal, showTranslations, `${densityClasses.body} text-post-foreground`, densityClasses.translation)} expanded={expandedPostBodies.has(post.id)} onToggle={()=>toggleExpandedBody(post.id)} />}
                    {youtube&&postTranslation}
                    <MissingRepostAction post={post} onOpenReference={openReference} />
                    {(!post.repost||isCommentedRepost(post))&&<PostLinks post={post} alignWithAvatarOnMobile expanded={expandedLinkLists.has(post.id)} onToggle={() => setExpandedLinkLists((current) => { const next=new Set(current); if(next.has(post.id))next.delete(post.id);else next.add(post.id); return next; })} onOpenArticle={routePostLinkCard} />}
                    <QuotePostCard showTranslations={showTranslations} translationReplacesOriginal={translationReplacesOriginal} post={post} density={postDensity} onOpenReference={openReference} />
                    {(!post.repost||isCommentedRepost(post))&&<PostMedia post={post} onOpen={(index) => setImageViewer({ post, index })} />}
                    {!youtube&&postTranslation}
                    <div data-post-swipe-ignore className={`${densityClasses.footer} flex min-w-0 items-center gap-2`} onClick={(event)=>event.stopPropagation()}>
                      <div className="flex min-w-0 flex-1 items-center gap-2 overflow-hidden">
                        {autoReadFailures.has(post.id)&&!pendingActions.has(`read:${post.id}`)&&<button type="button" data-post-swipe-ignore className="relative z-10 shrink-0 text-xs text-red-600 hover:underline dark:text-red-400" aria-label={t('自动已读失败，点击重试')} onClick={(event)=>{event.stopPropagation();void confirmRead([post.id],true,true);}}>{t('自动已读失败')}</button>}{postCategoryBadge(post)}{!compact.inTopic&&<RecommendationBadge isRecommended={post.isRecommended} />}{post.qualityScore!==undefined?<span className="inline-flex shrink-0 items-center gap-0.5 text-xs font-medium text-muted-foreground" title={youtube ? t('YouTube 默认分 6/10') : `${t('Luna 质量评分')} ${post.qualityScore}/10`}>{youtube ? t('默认') : <Sparkles className="size-3" />}{post.qualityScore}</span>:<span className="text-xs text-muted-foreground">{t('未评分')}</span>}{compact.inTopic&&<RecommendationBadge isRecommended={post.isRecommended} topic/>}<SourceAttribution source={post.source} youtube={isYouTubePost(post.xPostId)} podcast={!!post.podcast} />
                      </div>
                      <div className="post-card-actions post-list-actions">
                        {!isYouTubePost(post.xPostId)&&<button type="button" className="relative z-10 inline-flex shrink-0 items-center rounded-full p-[0.35rem] text-muted-foreground transition hover:bg-background hover:text-foreground" aria-label={t('用 AI 解释')} title="AI" onClick={() => openAiPost(post)}><Bot className="size-4" /></button>}
                        {renderTranslationButton(post, 'list')}
                        <FavoriteButton className="relative z-10 rounded-full p-[0.35rem] hover:bg-background" favorite={post.favorite} kind={post.favoriteKind} pending={pendingActions.has(`favorite:${post.id}`)} onSelect={kind=>void toggleFavorite(post.id,kind!==null,kind??undefined)}/>
                        <PostShareButton post={sharePostData(post)} list compact />
                        <ListPostDetailButton onOpen={()=>openPost(post)} compact />
                      </div>
                    </div>
                  </div>
                </div>
              </SwipeablePost>
            );})}
            </MasonryTimeline>
            {showingAggregates&&!postsError&&timelineUpdatesIdentity===currentListIdentity&&<div className="flex items-center justify-center gap-3 px-6 py-3 text-sm text-muted-foreground" role="status"><span>{t('列表有更新，可以继续阅读')}</span><Button variant="outline" size="sm" onClick={()=>setRefreshVersion(value=>value+1)}>{t('刷新查看')}</Button></div>}
            {emptyChannelError ? (
              <div role="status" className="grid min-h-80 place-items-center px-6 text-center font-semibold">{emptyChannelError}</div>
            ) : listEmpty && (
              collectorSetup?.firstSetup && !onlyFavorites && !searchOpen && !searchQuery && !authorFilter && !compact.inTopic ?
              <div className="mx-auto grid min-h-80 max-w-sm content-center justify-items-center gap-3 px-6 text-center">
                <Check className="size-11 rounded-full bg-primary/10 p-2 text-primary" />
                <h2 className="text-lg font-semibold">{t('Server 已就绪')}</h2>
                <p className="text-sm text-muted-foreground">{t('到设置里添加第一个采集器。')}</p>
                <Button onClick={openSettings} className="mt-3 w-full">{t('前往设置')}</Button>
              </div> : <div className="grid min-h-80 place-items-center px-6 text-center"><div>{searchingPosts?<Search className="mx-auto size-8 text-muted-foreground" />:<Check className="mx-auto size-8 text-primary" />}<h2 className="mt-4 font-semibold">{compact.inTopic&&compact.recommendedOnly?(compact.selectedTopic?.unassessedUnreadCount?t('本主题暂无推荐，部分帖子尚未评估'):t('本主题暂无推荐帖子')):searchingPosts&&!authorFilter?t('没有找到匹配内容'):manualYouTube?(authorBlocked?t('频道已暂停，恢复后可补抓视频'):t('还没有视频，点击右上角刷新按钮补抓')):authorFilter?t('暂时没有该作者的帖子'):t('这里已经看完了')}</h2>{!authorFilter&&!searchingPosts&&<p className="mt-1 text-sm text-muted-foreground">{compact.inTopic&&compact.recommendedOnly?t('关闭推荐开关可查看全部未读帖子。'):t('调整筛选条件可以查看其他内容。')}</p>}</div></div>)}
            {(showingAggregates&&!compact.inTopic)&&timelineSummaryStatus==='stale'&&<div className="flex items-center justify-center gap-2 px-6 py-2 text-sm text-muted-foreground" role="status"><span>{t('统计暂不可用，不影响继续阅读')}</span><Button variant="outline" size="sm" onClick={()=>setTimelineSummaryRetry(value=>value+1)}>{t('重试统计')}</Button></div>}
            <div ref={loadMoreMarker} data-list-pagination-footer className="px-6 py-5 text-center text-sm text-muted-foreground" role="status">{postsError?<div className="flex flex-col items-center gap-2"><span>{postsError}</span><span>{t('列表尚未加载完')}</span><Button variant="outline" size="sm" onClick={()=>postsRefreshRequired||!nextCursor?setRefreshVersion(value=>value+1):void loadMore()}>{postsRefreshRequired?t('刷新列表'):t('重试')}</Button></div>:(loadingPosts?(authorFilter&&pullRefreshing?null:t('正在加载…')):showingAggregates?`${t('已加载')} ${entryOrder.length} ${t('项 ·')} ${nextCursor?t('还有后续'):t('已到当前列表末尾')}${timelineSummaryStatus==='ready'?` ${t('· 当前未读')} ${unreadTotal} ${t('项')}`:timelineSummaryStatus==='loading'?' ' + t('· 正在统计'):''}`:
              retainedCategoryCount ? `${t('已加载')} ${visiblePosts.length} ${t('条 · 含暂留')} ${retainedCategoryCount} ${t('条')}${nextCursor?' ' + t('· 还有后续'):''}` :
              keywordResults ? (nextCursor ? `${t('已加载')} ${posts.length} ${t('条')} ${t('· 还有后续')}` : `${t('已加载全部')} ${posts.length} ${t('条')}`) :
              nextCursor?`${t('已加载')} ${posts.length} / ${postTotal} ${t('条')}`:(posts.length?`${t('已加载全部')} ${postTotal} ${t('条')}`:''))}</div>
            {authorFilter&&!manualYouTube&&(!podcastAuthorId||authorChannel?.manageable)&&!(authorChannel?.manageable&&authorBlocked)&&
              <AuthorHistory key={currentListIdentity} author={authorFilter} userId={authorId} channelId={podcastAuthorId ? null : authorChannelId} instances={collectors}
                podcast={podcastAuthorId ? { pid: podcastAuthorId, instanceId: authorChannel?.collectorInstanceId } : undefined}
                tail={!loadingPosts&&!nextCursor&&!postsError&&tailCursor&&loadedListIdentity===currentListIdentity?posts.at(-1):undefined}
                choose={chooseCollector} disabled={authorRefreshPending||authorFetch.status==='submitting'}
                append={()=>{if(authorFilterRef.current===authorFilter&&readContext.current.identity===currentListIdentity)setNextCursor(tailCursor)}}/>}
            <TopicReadFooter controller={compact} hasMore={!!nextCursor} loading={loadingPosts} error={!!postsError} total={postTotal}/>
            <ListReadFooter eligible={!compact.inTopic&&!authorFilter&&!onlyFavorites} hasMore={!!nextCursor} loading={loadingPosts} error={!!postsError} unreadCount={ordinaryListReadIds().length} busy={listReadBusy} onRead={()=>void readOrdinaryList()}/>
          </section>
          </>}
          </div>
          </div>
          </>}
        </main>

      </div>

      {detailPage&&<main data-post-detail-page className="mx-auto min-h-screen w-full max-w-[760px] border-x border-border bg-card">
        <header className="sticky top-0 z-20 flex h-14 items-center gap-3 border-b border-border bg-card/95 px-4 backdrop-blur-sm">
          <button type="button" className="inline-flex items-center gap-1 rounded-lg px-2 py-1.5 text-sm font-medium transition hover:bg-muted focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring" aria-label={t('返回上一页')} onClick={closeDetailPage}><ChevronLeft className="size-5" />{t('返回')}</button>
          <h1 className="text-base font-semibold">{t('帖子详情')}</h1>
          <ReaderNotice unit={(showingAggregates&&!compact.inTopic)?t('项'):t('条')} error={readerNoticeError} onDismiss={dismissReaderNotice}/>
        </header>
        {postDetailContent||<div className="px-6 py-12 text-center text-sm text-muted-foreground" role="status">{t('正在加载帖子…')}</div>}
      </main>}

      <nav data-reader-mobile-nav className={detailPage?'hidden':'fixed inset-x-0 bottom-0 z-40 grid grid-cols-4 border-t border-border bg-card/95 px-2 pt-1 pb-[calc(.25rem+max(0px,env(safe-area-inset-bottom,0px)-9px))] backdrop-blur-xl md:hidden'} aria-label={t('移动端导航')}>
        <button onClick={() => handleMobileNav('runs',()=>navigate('runs'))} className={`flex flex-col items-center gap-0.5 rounded-lg py-1 text-[11px] leading-4 ${view === 'runs' ? 'text-primary' : 'text-muted-foreground'}`}><History className="size-[18px]" />{t('抓取记录')}</button>
        <button onClick={handleTimelineTab} className={`flex flex-col items-center gap-0.5 rounded-lg py-1 text-[11px] leading-4 ${view === 'timeline'&&!onlyFavorites ? 'text-primary' : 'text-muted-foreground'}`}><Inbox className="size-[18px]" />{t('时间线')}</button>
        <button onClick={() => handleMobileNav('favorites',showFavorites)} className={`flex flex-col items-center gap-0.5 rounded-lg py-1 text-[11px] leading-4 ${view === 'timeline'&&onlyFavorites ? 'text-favorite' : 'text-muted-foreground'}`}><Bookmark className={`size-[18px] ${view==='timeline'&&onlyFavorites?'fill-current':''}`} />{t('收藏')}</button>
        <button onClick={openSettings} className={`flex flex-col items-center gap-0.5 rounded-lg py-1 text-[11px] leading-4 ${view === 'settings' ? 'text-primary' : 'text-muted-foreground'}`}><SettingsIcon count={pendingChannels}/>{t('设置')}</button>
      </nav>

      {qualityPanelOpen&&view==='timeline'&&!selected&&!imageViewer&&<section ref={qualityPanel} className="fixed left-1/2 z-[80] w-[min(calc(100vw-1rem),22rem)] -translate-x-1/2 overflow-y-auto overscroll-contain rounded-3xl border p-4 shadow-2xl backdrop-blur-xl" style={{top:qualityPanelTop,maxHeight:`calc(100dvh - ${qualityPanelTop+8}px)`,borderColor:`color-mix(in srgb, ${categoryAccent(category)} 30%, transparent)`,backgroundColor:`color-mix(in srgb, ${categoryAccent(category)} 8%, var(--card))`,boxShadow:`0 18px 45px color-mix(in srgb, ${categoryAccent(category)} 22%, transparent)`}} aria-label={t('质量分数浮动筛选')}>
        <div className="mb-3 flex items-center justify-between gap-3"><div><h2 className="text-sm font-semibold" style={{color:categoryAccent(category)}}>{t('筛选质量分数')}</h2><p className="mt-0.5 text-xs" style={{color:categoryAccent(category)}}>{compactProgressView?t('调整普通列表筛选，不影响当前合并'):t('拖动后立即刷新列表')}</p></div><button type="button" className="shrink-0 rounded-full px-3 py-1.5 text-sm font-medium shadow-sm" style={{color:categoryAccent(category),backgroundColor:`color-mix(in srgb, ${categoryAccent(category)} 10%, var(--card))`}} onClick={()=>{setQualityRange([0,10]);setQualityPanelOpen(false);}}>{t('取消筛选')}</button></div>
        <QualityHistogram counts={qualityCounts} range={qualityRange} accent={categoryAccent(category)} loading={qualityStatsLoading} unscored={qualityUnscored}/>
        <QualityRangeSlider value={qualityRange} accent={categoryAccent(category)} onChange={setQualityRange} />
      </section>}

      <Sheet open={Boolean(aggregateReadConfirmation)} onOpenChange={(open)=>{if(!open)setAggregateReadConfirmation(null);}}>
        <SheetContent side="bottom" className="mx-auto w-full max-w-xl gap-0 rounded-t-3xl border-x border-border px-5 pb-[calc(1.25rem+env(safe-area-inset-bottom))] pt-3" showCloseButton={false}>
          {aggregateReadConfirmation&&<>
            <div className="mx-auto mb-4 h-1.5 w-12 rounded-full bg-muted-foreground/35" />
            <SheetTitle>{aggregateReadConfirmation.prepared.scope.changed?t('组内内容已有更新'):t('仍有跟帖尚未加载')}</SheetTitle>
            {aggregateReadConfirmation.prepared.scope.changed&&<p className="mt-2 text-sm text-muted-foreground">{t('成员范围已有变化，已重新读取本次范围，请确认后再标读。')}</p>}
            <p className="mt-2 text-sm leading-6 text-muted-foreground">{t('当前已加载')} {aggregateReadConfirmation.loadedCount} / {aggregateReadConfirmation.group.matchedCount} {t('条符合筛选条件的跟帖。是否将这批匹配跟帖')}{aggregateReadConfirmation.prepared.scope.rootId?t('及符合条件的原帖'):''}{aggregateReadConfirmation.visibleContextCount>0?`${t('，连同已展开的')} ${aggregateReadConfirmation.visibleContextCount} ${t('条上级跟帖')}`:''}{t('标为已读？本次范围已固定，新到跟帖不会加入。')}</p>
            <p className="mt-2 text-xs leading-5 text-muted-foreground">{t('点击“取消，继续加载”会直接获取剩余跟帖，再左滑即可标记已读。')}</p>
            <div className="mt-5 grid grid-cols-2 gap-3">
              <Button variant="outline" onClick={()=>{const pending=aggregateReadConfirmation;setAggregateReadConfirmation(null);const cursor=membersByKeyRef.current[pending.group.xPostId]?.nextCursor;void loadAggregateMembers(pending.group.xPostId,cursor,!cursor);}}>{t('取消，继续加载')}</Button>
              <Button onClick={()=>{const pending=aggregateReadConfirmation;setAggregateReadConfirmation(null);applyGroupSwipe(pending.group,pending.isRead,pending.prepared);}}>{t('当前范围标为已读')}</Button>
            </div>
          </>}
        </SheetContent>
      </Sheet>

      <Sheet open={Boolean(selected)&&!detailPage&&!sourceBrowserTarget&&!externalArticle&&!detailHeldForArticle} onOpenChangeComplete={(open)=>{completeDetailArticleHandoff(open);if(open)focusGroupDetail();}} onOpenChange={(open) => { if (!open && selected && !detailPage && !sourceBrowserTarget && !externalArticle && !detailHeldForArticle) closePost(); }}>
        <SheetContent ref={setDetailSurface} data-post-detail-overlay className={detailPresentation==='bottom'?'max-h-[92dvh] min-h-[65dvh] w-full max-w-[760px] overflow-y-auto rounded-t-3xl border-x border-border touch-pan-y md:mx-auto md:w-[calc(100%-2rem)] md:max-w-[874px]':'overflow-y-auto touch-pan-y data-[side=right]:w-full data-[side=right]:sm:max-w-[620px]'} side={detailPresentation==='bottom'?'bottom':'right'} showCloseButton={false}>
          {detailPresentation==='bottom'&&<ReaderSheetHeader label={t('下滑关闭帖子详情')} expandLabel={t('展开为详情页')} onExpand={expandPostDetail}><ReaderNotice unit={(showingAggregates&&!compact.inTopic)?t('项'):t('条')} error={readerNoticeError} onDismiss={dismissReaderNotice}/></ReaderSheetHeader>}
          {detailPresentation!=='bottom'&&<div className="sticky top-0 z-30 h-0"><ReaderNotice unit={(showingAggregates&&!compact.inTopic)?t('项'):t('条')} error={readerNoticeError} onDismiss={dismissReaderNotice}/></div>}
          <SheetTitle className="sr-only">{t('帖子详情')}</SheetTitle>
          {postDetailContent}
          {selected && !detailPage && <>{overlay}{mini}</>}
        </SheetContent>
      </Sheet>

      <Dialog open={rawOpen} onOpenChange={setRawOpen}>
        <DialogContent className="max-h-[85vh] max-w-3xl overflow-hidden"><DialogHeader><DialogTitle>{t('原始数据')}</DialogTitle><DialogDescription>{t('采集器保存的结构化记录，仅供本地排查。')}</DialogDescription></DialogHeader>
          <pre className="max-h-[62vh] overflow-auto rounded-xl bg-muted p-4 text-xs leading-5 whitespace-pre-wrap break-all">{rawLoading ? t('正在读取…') : JSON.stringify(rawData, null, 2)}</pre>
        </DialogContent>
      </Dialog>
      {(!selected || detailPage) && <>{overlay}{mini}</>}
      {imageViewer && <ImageViewer post={imageViewer.post} initialIndex={imageViewer.index} onClose={() => setImageViewer(null)} />}
      <SourceBrowser url={sourceBrowserTarget?.url ?? null} article={sourceBrowserTarget?.article} stacked={Boolean(selected)&&!detailPage} onClose={() => setSourceBrowserTarget(null)} />
      {collectorMenu}
      <ExternalLinkSheet preferSaved={view==='timeline'&&!authorFilter&&!xSearchVisible&&!compact.inTopic&&contentFilters.hasWebArticle} article={visibleExternalArticle} fullscreen={articleFullscreen} onExpand={() => articleNavigation.current?.expand()} onBack={closeExternalArticle} onClose={closeExternalArticle} backgroundScroll={articleNavigation.current?.backgroundScroll} onCaptureBackgroundScroll={scroll => articleNavigation.current?.captureBackgroundScroll(scroll)} />
      <AiExplainSheet post={aiPost} onClose={() => setAiPost(null)} />
    </div></InlineArticleContext.Provider></OpenVideo.Provider></VideoPreloadContext.Provider>
  );
}
