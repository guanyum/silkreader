import {CollectorSettings,Sources as XSubscriptions,type Collector} from './collector-instances'
'use client';

import { type ReactNode, useEffect, useRef, useState } from 'react';
import { useSettingsField, type SettingsMemory } from '@/lib/settings-memory';
import { readDebugMode, saveDebugMode } from '@/lib/read-diagnostics';
import { readVisiblePixels } from '@/lib/reader-auto-read';
import { XPlatformIcon } from '@/components/x-platform-icon';
import { BlockedAuthorsSetting, SettingsPageHeader } from '@/components/settings-management';
import { ChevronRight, Search, X, ChevronDown, ChevronUp, Info, BookOpen, PlaySquare, Trash2 } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { AlertDialog, AlertDialogAction, AlertDialogCancel, AlertDialogContent, AlertDialogDescription, AlertDialogFooter, AlertDialogHeader, AlertDialogTitle } from '@/components/ui/alert-dialog';
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { Switch } from '@/components/ui/switch';
import { settingFailure, SettingsSaveController, initialSettingsFields, settingDisabled, type SettingKey } from '@/lib/settings-save';
import { SettingSaveStatus } from '@/components/setting-save-status';
import { AiWebSearchSetting } from '@/components/ai-web-search-setting';
import { Tooltip, TooltipContent, TooltipProvider, TooltipTrigger } from '@/components/ui/tooltip';
import { SourceCategorySelect } from '@/components/source-category-select';
import { YouTubeSourcesSetting, type ChannelPage } from '@/components/youtube-sources-setting';
import { SettingsListHeader } from './settings-list-header';
import { ModelSettingsPage, type ModelEditorState } from './model-settings';
import { PostCategoriesSetting, type CategoriesChange } from '@/components/post-categories-setting';
import { setXListening, xListeningEnabled } from '../lib/listening';
import { isXVideoQuality, xVideoQualities, xVideoQualityLabels, type XVideoQuality } from '../../../shared/x-video-quality.ts';
import { defaultPostCategories } from '../../../shared/post-categories';

type Source = { id: number; kind?:string; name: string; url: string; category: string; enabled: boolean; lastRunStatus: 'success' | 'running' | 'partial' | 'failed' | null; lastRunAt: string | null; isSystem?: boolean };
type SourceChange = {enabled:boolean} | {category:string};
type SourceSave = {target:SourceChange; phase:'saving'|'checking'|'unknown'|'failed';reason?:string};
const settingsTabs = [
  [null, 'AI 模型'], ['subscriptions', '订阅采集'], ['reader', '阅读播放'], ['system', '系统'],
] as const;
export type SettingsPage = 'sources' | 'blocked' | (typeof settingsTabs)[number][0];
const settingsGroup = 'divide-y divide-border overflow-hidden rounded-2xl border border-border bg-card text-sm';
const selectStyle = 'min-w-24 shrink-0 rounded-xl border-0 bg-muted data-[size=default]:h-9';
type PostDensity = 'small' | 'medium' | 'large';
type ReaderSide = 'left' | 'right';
const postDensityLabels: Record<PostDensity, string> = { small: '小字体', medium: '中字体', large: '大字体' };
const mediaCacheLabels: Record<number, string> = { 256: '256 MB', 512: '512 MB', 1024: '1 GB', 2048: '2 GB', 4096: '4 GB', 8192: '8 GB' };
const readerSideLabels: Record<ReaderSide, string> = { left: '左侧', right: '右侧' };
function xVideoQualityHint(quality: XVideoQuality) {
  if (quality === 'low') return '优先选择码率最低的一档，减少流量消耗。';
  if (quality === 'highest') return '优先选择视频提供的最高清晰度。';
  const target = quality === 'default' ? '默认优先使用 360p' : '优先使用 ' + quality;
  return target + '。没有该档时优先选最接近的较低档。';
}


export function SettingsPanel({ setupOnly=false, memory, parentMemory, collectors:readerCollectors, page, onPage, modelEditor, onModelEditor, youtubePage,onYouTubePage,podcastPage,onPodcastPage,onOpenSourceAuthor,onPostDensityChange, onTranslationReplacesOriginalChange, onAutoReadChange, onMobileCategoryFilterSideChange, onMiniPlayerSideChange, onXVideoQualityChange, onFixedToolbarChange, onActionRetryCountChange, onCategoriesChange }: { setupOnly?:boolean; memory?:SettingsMemory; parentMemory?:SettingsMemory; collectors?:Collector[]; page: SettingsPage; modelEditor?: ModelEditorState; onModelEditor?: (editor?: ModelEditorState) => void; onPage: (page: SettingsPage) => void; youtubePage?:ChannelPage;onYouTubePage?:(page:ChannelPage)=>void; podcastPage?:ChannelPage;onPodcastPage?:(page:ChannelPage)=>void;onOpenSourceAuthor?:(key:string)=>void; onCategoriesChange?:CategoriesChange; onPostDensityChange?: (density: PostDensity) => void; onTranslationReplacesOriginalChange?: (enabled: boolean) => void; onAutoReadChange?: (enabled: boolean) => void; onMobileCategoryFilterSideChange?: (side: ReaderSide) => void; onMiniPlayerSideChange?: (side: ReaderSide) => void; onXVideoQualityChange?: (value: XVideoQuality) => void; onFixedToolbarChange?: (enabled: boolean) => void; onActionRetryCountChange?: (count: number) => void }) {
  const subscriptions = setupOnly || page === 'subscriptions';
  const [setupRows, setSetupRows] = useState<Collector[]>([]);
  const collectors = setupOnly ? setupRows : readerCollectors;
  const [picked,setPicked]=useSettingsField<Partial<Record<Collector['kind'],number>>>(parentMemory,'picked',{})
  const available = (kind: Collector['kind']) => collectors?.filter(row => row.kind === kind && !row.canReissue) ?? []
  const youtubeInstances = available('youtube-api'), podcastInstances = available('xyz')
  const current = (rows: Collector[]) => rows.find(row => row.id === picked[row.kind]) ?? rows[0]
  const yt = current(youtubeInstances), xyz = current(podcastInstances)
  const apiInstances = available('x-api'), selectedApi = current(apiInstances)
  // Older installations may have several collectors for the same subscription platform.
  function instancePicker(rows: Collector[], selected?: Collector) {
    if (!selected || rows.length < 2) return null
    const kind = selected.kind
    const label = kind === 'xyz' ? '小宇宙 实例' : 'YouTube 实例'
    return <label className="mb-3 flex items-center gap-3 text-sm">
      <span className="shrink-0">{label}</span>
      <select aria-label={label} className="min-w-0 flex-1 truncate rounded-lg bg-muted p-2" value={selected.id}
        onChange={event => {
          const id = Number(event.currentTarget.value)
          setPicked(prev => ({...prev, [kind]: id}))
        }}>
        {rows.map(row => <option key={row.id} value={row.id}>{row.name} · #{row.id}</option>)}
      </select>
    </label>
  }
  const sourcePanelActive = useRef(true);
  const [categories,setCategories]=useState<string[]|null>(null);
  const [categoryRevision, setCategoryRevision] = useState(0);
  const sourceCategories=categories??defaultPostCategories;
  const [debugMode, setDebugMode] = useState(readDebugMode);
  const [mediaCacheUsedBytes, setMediaCacheUsedBytes] = useState<number>();
  const [listening, setListening] = useState(xListeningEnabled);
  const [listeningError, setListeningError] = useState(false);
  const [fields, setFields] = useState(initialSettingsFields);
  const callbacks = useRef({ onPostDensityChange, onTranslationReplacesOriginalChange, onAutoReadChange, onMobileCategoryFilterSideChange, onMiniPlayerSideChange, onXVideoQualityChange, onFixedToolbarChange, onActionRetryCountChange });
  callbacks.current = { onPostDensityChange, onTranslationReplacesOriginalChange, onAutoReadChange, onMobileCategoryFilterSideChange, onMiniPlayerSideChange, onXVideoQualityChange, onFixedToolbarChange, onActionRetryCountChange };
  const [settings] = useState(() => new SettingsSaveController(setFields, (key, value, data) => {
    const confirmed = callbacks.current;
    switch (key) {
      case 'postDensity': confirmed.onPostDensityChange?.(value as PostDensity); break;
      case 'translationReplacesOriginal': confirmed.onTranslationReplacesOriginalChange?.(value as boolean); break;
      case 'autoReadEnabled': confirmed.onAutoReadChange?.(value as boolean); break;
      case 'mobileCategoryFilterSide': confirmed.onMobileCategoryFilterSideChange?.(value as ReaderSide); break;
      case 'miniPlayerSide': confirmed.onMiniPlayerSideChange?.(value as ReaderSide); break;
      case 'xVideoQuality': confirmed.onXVideoQualityChange?.(value as XVideoQuality); break;
      case 'fixedToolbar': confirmed.onFixedToolbarChange?.(value as boolean); break;
      case 'actionRetryCount': confirmed.onActionRetryCountChange?.(value as number); break;
      case 'mediaCacheMaxMb': {
        const bytes = (data as { mediaCache?: { usedBytes?: unknown } })?.mediaCache?.usedBytes;
        setMediaCacheUsedBytes(typeof bytes === 'number' && Number.isFinite(bytes) && bytes >= 0 ? bytes : undefined);
        break;
      }
    }
  }, (data) => {
    const result = data as { categories?:string[] };
    if(Array.isArray(result.categories))setCategories(current => current ?? result.categories!);
  }));
  const translationEnabled = fields.translationEnabled.draft;
  const mediaCacheMaxMb = fields.mediaCacheMaxMb.draft;
  const postDensity = fields.postDensity.draft;
  const translationReplacesOriginal = fields.translationReplacesOriginal.draft;
  const autoReadEnabled = fields.autoReadEnabled.draft;
  const fixedToolbar = fields.fixedToolbar.draft;
  const actionRetryCount = fields.actionRetryCount.draft;

  useEffect(() => {
    sourcePanelActive.current = true;
    void settings.start();
    return () => { sourcePanelActive.current = false; settings.dispose(); };
  }, [settings]);

  function saveStatus(key: SettingKey, label: string) {
    if (fields[key].phase === 'load-error' || fields[key].phase === 'loading') return null;
    return <SettingSaveStatus phase={fields[key].phase} reason={settings.errors.get(key)} label={label} onRetry={() => void settings.save(key)} onReload={() => void settings.reload(key)} />;
  }

  async function reloadCategories() {
    try {
      const response=await fetch('/api/settings',{cache:'no-store',signal:AbortSignal.timeout(10000)});
      if(!response.ok)return;
      const result=await response.json() as {categories?:string[]};
      if(sourcePanelActive.current&&Array.isArray(result.categories)){
        setCategories(result.categories);
        setCategoryRevision((revision) => revision + 1);
        onCategoriesChange?.(result.categories,[]);
      }
    } catch {}
  }

  const acceptCategories:CategoriesChange = (labels,renames,orderOnly) => {
    if(!sourcePanelActive.current)return;
    setCategories(labels);
    onCategoriesChange?.(labels,renames,orderOnly);
    if(!orderOnly) setCategoryRevision((revision) => revision + 1);
  };

  function updateTranslation(enabled: boolean) { void settings.save('translationEnabled', enabled); }
  function updateListening(enabled:boolean) {
    setListening(enabled);
    setListeningError(!setXListening(enabled));
  }
  function updateMediaCache(value: string | null) { void settings.save('mediaCacheMaxMb', Number(value)); }
  function updatePostDensity(value: string | null) { void settings.save('postDensity', value as PostDensity); }
  function updateAutoRead(enabled: boolean) { void settings.save('autoReadEnabled', enabled); }
  function settingRow(key: SettingKey, label: string, control: ReactNode, description: ReactNode) {
    return <div className="px-4 py-3">
      <div className="flex min-h-7 items-center justify-between gap-3">
        <h3 className="font-medium">{label}</h3>
        {control}
      </div>
      <p id={key + '-help'} className="mt-1 text-xs leading-5 text-muted-foreground">{description}</p>
      {saveStatus(key, label)}
    </div>;
  }
  function sideControl(key: 'mobileCategoryFilterSide' | 'miniPlayerSide', label: string, description: string) {
    const { draft, phase } = fields[key];
    return settingRow(key, label,
      <Select value={draft} onValueChange={value => { if (value === 'left' || value === 'right') void settings.save(key, value); }} disabled={settingDisabled(phase)}>
        <SelectTrigger className={selectStyle} aria-label={label} aria-describedby={key + '-help'}><SelectValue>{readerSideLabels[draft]}</SelectValue></SelectTrigger>
        <SelectContent className="settings-ui" align="end"><SelectItem value="left">左侧</SelectItem><SelectItem value="right">右侧</SelectItem></SelectContent>
      </Select>, description);
  }
  function updateFixedToolbar(enabled: boolean) { void settings.save('fixedToolbar', enabled); }
  function updateActionRetryCount(value: string | null) { void settings.save('actionRetryCount', value === null || value.trim() === '' ? NaN : Number(value)); }

  const mediaCacheUsage=mediaCacheUsedBytes===undefined?'—':mediaCacheUsedBytes>=1024*1024*1024?`${(mediaCacheUsedBytes/1024/1024/1024).toFixed(2)} GB`:`${(mediaCacheUsedBytes/1024/1024).toFixed(1)} MB`;

  function navigate(next: SettingsPage) {
    onPage(next);
    if (setupOnly) window.scrollTo(0, 0);
  }
  const pageFields = Object.entries(fields).filter(([key]) => {
    if (key === 'mediaCacheMaxMb') return page === 'system';
    if (key === 'translationEnabled') return page === null;
    return page === 'reader';
  });
  const loadFailed = pageFields.some(([, field]) => field.phase === 'load-error');
  const loading = pageFields.some(([, field]) => field.phase === 'loading');
  const chevron = <ChevronRight className="size-4 shrink-0 text-muted-foreground" />;
  if(podcastPage)return <YouTubeSourcesSetting memory={memory} key="podcast-page" instanceId={xyz?.id} podcast page={podcastPage} onOpenAuthor={onOpenSourceAuthor} onPage={onPodcastPage} categories={sourceCategories}/>;
  if(youtubePage)return <YouTubeSourcesSetting memory={memory} instanceId={yt?.id} key={youtubePage} page={youtubePage} onOpenAuthor={onOpenSourceAuthor} onPage={onYouTubePage} categories={sourceCategories}/>;
  if (page === 'blocked') return <BlockedAuthorsSetting memory={memory} expanded onOpenAuthor={onOpenSourceAuthor} navigate={() => navigate(setupOnly ? null : 'subscriptions')} />;
  return (
    <TooltipProvider><div data-settings-home={!setupOnly && page !== 'sources' ? '' : undefined} className={setupOnly ? '' : 'settings-ui min-h-screen ' + (subscriptions ? 'bg-card' : 'bg-muted/40')}>
      {!setupOnly && !modelEditor && <header className="sticky top-0 z-20 border-b border-border bg-card">
        <h1 className="flex h-12 items-center justify-center border-b border-border settings-page-title">设置</h1>
        <div role="group" aria-label="设置分栏" className="mx-auto grid max-w-2xl grid-cols-4 px-2">
          {settingsTabs.map(([key, title]) => <button key={title} type="button" aria-pressed={page === key}
            className="relative min-h-12 whitespace-nowrap text-sm font-medium text-muted-foreground aria-pressed:font-semibold aria-pressed:text-primary"
            onClick={() => navigate(key)}>
            {title}
            {page === key && <span className="absolute inset-x-[18%] bottom-0 h-[3px] rounded-full bg-primary" />}
          </button>)}
        </div>
      </header>}
      {!setupOnly && !modelEditor && loadFailed &&
        <div role="alert" className="settings-gutter mx-auto mt-4 flex max-w-2xl items-center justify-between gap-3 text-sm text-destructive">
          暂时无法读取部分设置。
          <Button variant="outline" size="sm" onClick={() => void settings.retryLoad()}>重新读取</Button>
        </div>}
      {!setupOnly && !modelEditor && loading && <p role="status" className="sr-only">正在读取设置…</p>}
      {subscriptions && <div className={setupOnly ? "space-y-6" : "settings-gutter mx-auto max-w-2xl space-y-[27px] pt-5 pb-7"}>
        <CollectorSettings onSetupRows={setupOnly ? setSetupRows : undefined}/>
        {!setupOnly && <PostCategoriesSetting memory={memory} labels={categories} onChange={acceptCategories} onReload={()=>void reloadCategories()} />}
        {selectedApi && <div>{instancePicker(apiInstances, selectedApi)}
          <XSubscriptions key={selectedApi.id} m={selectedApi} categoryRevision={categoryRevision}
            done={() => window.dispatchEvent(new CustomEvent('silk-collectors', { detail: { savedId: selectedApi.id } }))} />
        </div>}
        {(!collectors||yt)&&<div>{instancePicker(youtubeInstances, yt)}<YouTubeSourcesSetting memory={memory} key={yt?.id} instanceId={yt?.id} categories={sourceCategories} categoryRevision={categoryRevision} onPage={onYouTubePage} /></div>}
        {(!collectors||xyz)&&<div>{instancePicker(podcastInstances, xyz)}<YouTubeSourcesSetting memory={memory} key={xyz?.id} instanceId={xyz?.id} podcast categories={sourceCategories} categoryRevision={categoryRevision} onPage={onPodcastPage} /></div>}
        {!setupOnly && <BlockedAuthorsSetting expanded={false} navigate={() => navigate('blocked')} />}
      </div>}
      {!setupOnly && <>
        {page === null && <div className="pb-6">
          <ModelSettingsPage screen={modelEditor} setScreen={next => onModelEditor?.(next)} afterTask={{
            translation: <div className="border-t bg-muted/30">
              {settingRow('translationEnabled', '自动翻译',
                <Switch checked={translationEnabled} onCheckedChange={updateTranslation} disabled={settingDisabled(fields.translationEnabled.phase)}
                  aria-label="自动翻译十种语言帖子" aria-describedby="translationEnabled-help" />,
                '支持英、日、韩、法、西、德、葡、俄、阿、印地文。中外文混合不翻译。服务端翻译正文前 1,000 字符。关闭后仍可手动翻译帖子。网页翻译需手动触发。')}
            </div>,
            conversation: <AiWebSearchSetting />,
          }} />
        </div>}

        {page === 'reader' && <div className="settings-gutter mx-auto max-w-2xl space-y-5 pt-5 pb-6">
          <section>
            <SettingsListHeader icon={BookOpen} title="阅读样式" />
            <p className="mb-2 text-xs leading-5 text-muted-foreground">控制时间线字体、行高和阅读状态，保存后返回时间线时应用。</p>
            <div className={settingsGroup}>
              {settingRow('postDensity', '字体大小',
                <Select value={postDensity} onValueChange={updatePostDensity} disabled={settingDisabled(fields.postDensity.phase)}>
                  <SelectTrigger className={selectStyle} aria-label="字体大小" aria-describedby="postDensity-help"><SelectValue>{postDensityLabels[postDensity]}</SelectValue></SelectTrigger>
                  <SelectContent className="settings-ui" align="end"><SelectItem value="small">小字体</SelectItem><SelectItem value="medium">中字体</SelectItem><SelectItem value="large">大字体</SelectItem></SelectContent>
                </Select>,
                '同时调整帖子正文字号与对应行高、留白和操作区间距。当前页面不会立即跳动，返回时间线后使用新样式。')}
              {settingRow('autoReadEnabled', '自动已读',
                <Switch checked={autoReadEnabled} onCheckedChange={updateAutoRead} disabled={settingDisabled(fields.autoReadEnabled.phase)} aria-label="自动已读" aria-describedby="autoReadEnabled-help" />,
                <>帖子露出至少 {readVisiblePixels} px 即标为已读。首屏、回看和展开跟帖时都生效，无需停留。</>)}
              {settingRow('fixedToolbar', '固定顶栏',
                <Switch checked={fixedToolbar} onCheckedChange={updateFixedToolbar} disabled={settingDisabled(fields.fixedToolbar.phase)} aria-label="固定顶栏" aria-describedby="fixedToolbar-help" />,
                '列表滚动时保持顶栏显示。适用于普通列表、主题列表及主题详情顶栏。关闭后恢复滚动自动隐藏。')}
              {settingRow('translationReplacesOriginal', '译文替换原文',
                <Switch checked={translationReplacesOriginal} onCheckedChange={enabled => void settings.save('translationReplacesOriginal', enabled)}
                  disabled={settingDisabled(fields.translationReplacesOriginal.phase)} aria-label="译文替换原文" aria-describedby="translationReplacesOriginal-help" />,
                '有译文时在正文位置显示译文，没有译文时保留原文。关闭后恢复原文和下方译文。帖子上的翻译按钮仍可显示或收起译文。')}
              {sideControl('mobileCategoryFilterSide', '分类筛选区位置', '手机时间线和收藏共用。靠右时仅从把手展开。')}
              {settingRow('actionRetryCount', '操作重试次数',
                <Select value={String(actionRetryCount)} onValueChange={updateActionRetryCount} disabled={settingDisabled(fields.actionRetryCount.phase)}>
                  <SelectTrigger className={selectStyle} aria-label="操作重试次数" aria-describedby="actionRetryCount-help"><SelectValue>{actionRetryCount} 次</SelectValue></SelectTrigger>
                  <SelectContent className="settings-ui" align="end">{Array.from({ length: 11 }, (_, count) => <SelectItem key={count} value={String(count)}>{count} 次{count === 0 ? '（关闭）' : ''}</SelectItem>)}</SelectContent>
                </Select>,
                '阅读操作失败后自动再次尝试。可选 0–10 次。默认 3 次额外重试，共 4 次尝试。设为 0 则关闭自动重试。')}
            </div>
          </section>
          <section>
            <SettingsListHeader icon={PlaySquare} title="媒体播放" />
            <div className={settingsGroup}>
              {settingRow('xVideoQuality', 'X 视频清晰度',
                <Select value={fields.xVideoQuality.draft} disabled={settingDisabled(fields.xVideoQuality.phase)}
                  onValueChange={value => { if (isXVideoQuality(value)) void settings.save('xVideoQuality', value); }}>
                  <SelectTrigger className={selectStyle} aria-label="X 视频清晰度" aria-describedby="xVideoQuality-help"><SelectValue>{xVideoQualityLabels[fields.xVideoQuality.draft]}</SelectValue></SelectTrigger>
                  <SelectContent className="settings-ui" align="end">{xVideoQualities.map(value =>
                    <SelectItem key={value} value={value}>{xVideoQualityLabels[value]}</SelectItem>)}</SelectContent>
                </Select>,
                <>仅影响 X 原生视频。{xVideoQualityHint(fields.xVideoQuality.draft)}<span>各档均优先使用 HLS。</span></>)}
              <div className="px-4 py-3">
                <div className="flex min-h-7 items-center justify-between gap-3">
                  <h3 className="font-medium">X 视频连续收听</h3>
                  <Switch aria-label="X 视频连续收听" aria-describedby="listening-help" checked={listening} onCheckedChange={updateListening}/>
                </div>
                <p id="listening-help" className="mt-1 text-xs leading-5 text-muted-foreground">收起视频或切换应用后继续听声音。仅保存在本机。需视频和浏览器支持。关闭会结束正在收听的 X 视频，不影响小宇宙。</p>
                {listeningError && <p role="alert" className="text-xs text-destructive">无法保存，请允许浏览器使用本地存储。
                  <Button size="sm" variant="outline" onClick={()=>updateListening(listening)}>重试保存</Button></p>}
              </div>
              {sideControl('miniPlayerSide', '迷你播放器位置', '点头像或作者名打开完整播放器，上下拖动可调整位置。')}
            </div>
          </section>
        </div>}

        {page === 'system' && <div className="settings-gutter mx-auto max-w-2xl pt-5 pb-4">
          <section className={settingsGroup}>
            {settingRow('mediaCacheMaxMb', '图片缓存',
              <Select value={String(mediaCacheMaxMb)} onValueChange={updateMediaCache} disabled={settingDisabled(fields.mediaCacheMaxMb.phase)}>
                <SelectTrigger className={selectStyle} aria-label="图片缓存" aria-describedby="mediaCacheMaxMb-help"><SelectValue>{mediaCacheLabels[mediaCacheMaxMb]}</SelectValue></SelectTrigger>
                <SelectContent className="settings-ui" align="end">{Object.entries(mediaCacheLabels).map(([size,label]) => <SelectItem key={size} value={size}>{label}</SelectItem>)}</SelectContent>
              </Select>,
              <>限制服务器上的图片缓存大小。当前使用 {mediaCacheUsage}。超限时优先清理较早缓存的图片，帖子不会删除。</>)}
            <div className="px-4 py-3">
              <div className="flex min-h-7 items-center justify-between gap-3">
                <h3 className="font-semibold text-red-600 dark:text-red-400">调试模式</h3>
                <Switch aria-label="调试模式" aria-describedby="debug-mode-description" checked={debugMode.enabled}
                  onCheckedChange={enabled => setDebugMode(saveDebugMode(enabled))} />
              </div>
              <p id="debug-mode-description" className="mt-1 text-xs leading-5 text-red-600 dark:text-red-400">开启后，列表会显示已读分析信息。</p>
              {debugMode.temporary && <p role="status" className="mt-2 text-xs text-muted-foreground">浏览器未能保存设置，本次更改仅在刷新前有效。
                <Button size="sm" variant="outline" onClick={()=>setDebugMode(saveDebugMode(debugMode.enabled))}>重试保存</Button></p>}
            </div>
            <SystemVersion />
          </section>
        </div>}
      </>}

    </div></TooltipProvider>
  );
}

function SystemVersion() {
  const [version, setVersion] = useState<{ label: string; commit?: string }>({ label: '读取中…' });
  useEffect(() => {
    const controller = new AbortController();
    // A discarded mount (including Strict Mode's probe) should not start a request.
    queueMicrotask(async () => {
      if (controller.signal.aborted) return;
      try {
        const response = await fetch('/api/version', {
          cache: 'no-store',
          signal: AbortSignal.any([controller.signal, AbortSignal.timeout(8000)]),
        });
        if (!response.ok) throw new Error('Version unavailable');
        const { productVersion, commit } = await response.json();
        if (!controller.signal.aborted) setVersion({
          label: typeof productVersion === 'string' && /^\d+\.\d+\.\d+$/.test(productVersion) ? 'v' + productVersion : '未提供',
          commit: typeof commit === 'string' && /^[0-9a-f]{40}$/.test(commit) ? commit : undefined,
        });
      } catch {
        if (!controller.signal.aborted) setVersion({ label: '暂时无法读取' });
      }
    });
    return () => controller.abort();
  }, []);

  return <dl className="px-4 py-3" aria-live="polite">
    <div className="flex min-h-7 items-center justify-between gap-3">
      <dt className="font-medium">当前版本</dt>
      <dd className="break-all text-right tabular-nums">{version.label}</dd>
    </div>
    {version.commit && <div className="mt-1 flex justify-between gap-3 text-xs leading-5 text-muted-foreground">
      <dt>构建提交</dt>
      <dd><code title={version.commit}>{version.commit.slice(0, 12)}</code></dd>
    </div>}
  </dl>;
}
