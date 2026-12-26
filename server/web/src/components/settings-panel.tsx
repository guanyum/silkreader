import { t } from '../i18n.ts';
import { LanguageSettingsPanel } from './language-settings'
import {CollectorSettings,Sources as XSubscriptions,type Collector} from './collector-instances'
'use client';

import { type ReactNode, useEffect, useRef, useState } from 'react';
import { useSettingsField, type SettingsMemory } from '@/lib/settings-memory';
import { readDebugMode, saveDebugMode } from '@/lib/read-diagnostics';
import { readVisiblePixels } from '@/lib/reader-auto-read';

import { BlockedAuthorsSetting } from '@/components/settings-management';
import { ExternalLink, Info, BookOpen, PlaySquare } from 'lucide-react';
import { Button } from '@/components/ui/button';


import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { Switch } from '@/components/ui/switch';
import { SettingsSaveController, initialSettingsFields, settingDisabled, type SettingKey } from '@/lib/settings-save';
import { SettingSaveStatus } from '@/components/setting-save-status';
import { AiWebSearchSetting } from '@/components/ai-web-search-setting';
import { Tooltip, TooltipContent, TooltipProvider, TooltipTrigger } from '@/components/ui/tooltip';

import { XAuthorCategories, YouTubeSourcesSetting, type ChannelPage } from '@/components/youtube-sources-setting';

import { SettingsListHeader } from './settings-list-header';
import { ModelSettingsPage, type ModelEditorState } from './model-settings';
import { PostCategoriesSetting, type CategoriesChange } from '@/components/post-categories-setting';
import { setXListening, xListeningEnabled } from '../lib/listening';
import { isXVideoQuality, xVideoQualities, xVideoQualityLabels, type XVideoQuality } from '../../../shared/x-video-quality.ts';
import { defaultPostCategories } from '../../../shared/post-categories';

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
  if (quality === 'low') return t('优先选择码率最低的一档，减少流量消耗。');
  if (quality === 'highest') return t('优先选择视频提供的最高清晰度。');
  const target = quality === 'default' ? t('默认优先使用 360p') : t('优先使用') + ' ' + quality;
  return target + t('。没有该档时优先选最接近的较低档。');
}
export function SettingsPanel({ setupOnly=false, memory, parentMemory, collectors:readerCollectors, page, onPage, modelEditor, onModelEditor, youtubePage,onYouTubePage,podcastPage,onPodcastPage,onOpenSourceAuthor,onPostDensityChange, onTranslationReplacesOriginalChange, onAutoReadChange, onMobileCategoryFilterSideChange, onMiniPlayerSideChange, onXVideoQualityChange, onFixedToolbarChange, onActionRetryCountChange, onCategoriesChange }: { setupOnly?:boolean; memory?:SettingsMemory; parentMemory?:SettingsMemory; collectors?:Collector[]; page: SettingsPage; modelEditor?: ModelEditorState; onModelEditor?: (editor?: ModelEditorState) => void; onPage: (page: SettingsPage) => void; youtubePage?:ChannelPage;onYouTubePage?:(page:ChannelPage)=>void; podcastPage?:ChannelPage;onPodcastPage?:(page:ChannelPage)=>void;onOpenSourceAuthor?:(key:string,userId?:string)=>void; onCategoriesChange?:CategoriesChange; onPostDensityChange?: (density: PostDensity) => void; onTranslationReplacesOriginalChange?: (enabled: boolean) => void; onAutoReadChange?: (enabled: boolean) => void; onMobileCategoryFilterSideChange?: (side: ReaderSide) => void; onMiniPlayerSideChange?: (side: ReaderSide) => void; onXVideoQualityChange?: (value: XVideoQuality) => void; onFixedToolbarChange?: (enabled: boolean) => void; onActionRetryCountChange?: (count: number) => void }) {
  const subscriptions = setupOnly || page === 'subscriptions';
  const [setupRows, setSetupRows] = useState<Collector[]>([]);
  const collectors = setupOnly ? setupRows : readerCollectors;
  const sourcePanelActive = useRef(true);
  const [categories,setCategories]=useState<string[]|null>(null);
  const [categoryRevision, setCategoryRevision] = useState(0);
  const sourceCategories=categories??defaultPostCategories;
  const [debugMode, setDebugMode] = useState(readDebugMode);
  const [picked,setPicked]=useSettingsField<Partial<Record<Collector['kind'],number>>>(parentMemory,'picked',{})
  const available = (kind: Collector['kind']) => collectors?.filter(row => row.kind === kind && !row.canReissue) ?? []
  const youtubeInstances = available('youtube-api'), podcastInstances = available('xyz')
  const current = (rows: Collector[]) => rows.find(row => row.id === picked[row.kind]) ?? rows[0]
  const yt = current(youtubeInstances), xyz = current(podcastInstances)
  const apiInstances = available('x-api')
  // Older installations may have several collectors for the same subscription platform.
  function instancePicker(rows: Collector[], selected?: Collector) {
    if (!selected || rows.length < 2) return null
    const kind = selected.kind
    const label = kind === 'xyz' ? t('小宇宙 实例') : kind === 'youtube-api' ? t('YouTube 实例') : t('X 实例')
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
    if(orderOnly)return;
    setCategoryRevision((revision) => revision + 1);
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
        <SelectTrigger className={selectStyle} aria-label={label} aria-describedby={key + '-help'}><SelectValue>{t(readerSideLabels[draft])}</SelectValue></SelectTrigger>
        <SelectContent className="settings-ui" align="end"><SelectItem value="left">{t('左侧')}</SelectItem><SelectItem value="right">{t('右侧')}</SelectItem></SelectContent>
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
  if(page === 'sources')return <XAuthorCategories memory={memory} onOpenAuthor={onOpenSourceAuthor} back={() => navigate(setupOnly ? null : 'subscriptions')}/>;
  if(podcastPage)return <YouTubeSourcesSetting memory={memory} key="podcast-page" instanceId={xyz?.id} podcast page={podcastPage} onOpenAuthor={onOpenSourceAuthor} onPage={onPodcastPage} categories={sourceCategories}/>;
  if(youtubePage)return <YouTubeSourcesSetting memory={memory} instanceId={yt?.id} key={youtubePage} page={youtubePage} onOpenAuthor={onOpenSourceAuthor} onPage={onYouTubePage} categories={sourceCategories}/>;
  if (page === 'blocked') return <BlockedAuthorsSetting memory={memory} expanded onOpenAuthor={onOpenSourceAuthor} navigate={() => navigate(setupOnly ? null : 'subscriptions')} />;
  return (
    <TooltipProvider><div data-settings-home={!setupOnly ? '' : undefined} className={setupOnly ? '' : 'settings-ui min-h-screen ' + (subscriptions ? 'bg-card' : 'bg-muted/40')}>
      {!setupOnly && !modelEditor && <header className="sticky top-0 z-20 border-b border-border bg-card">
        <h1 className="flex h-12 items-center justify-center border-b border-border settings-page-title">{t('设置')}</h1>
        <div role="group" aria-label={t('设置分栏')} className="mx-auto grid max-w-2xl grid-cols-4 px-2">
          {settingsTabs.map(([key, title]) => <button key={t(title)} type="button" aria-pressed={page === key}
            className="relative min-h-12 min-w-0 break-words px-0.5 leading-tight text-sm font-medium text-muted-foreground aria-pressed:font-semibold aria-pressed:text-primary"
            onClick={() => navigate(key)}>
            {t(title)}
            {page === key && <span className="absolute inset-x-[18%] bottom-0 h-[3px] rounded-full bg-primary" />}
          </button>)}
        </div>
      </header>}
      {!setupOnly && !modelEditor && loadFailed &&
        <div role="alert" className="settings-gutter mx-auto mt-4 flex max-w-2xl items-center justify-between gap-3 text-sm text-destructive">
          {t('暂时无法读取部分设置。')}
          <Button variant="outline" size="sm" onClick={() => void settings.retryLoad()}>{t('重新读取')}</Button>
        </div>}
      {!setupOnly && !modelEditor && loading && <p role="status" className="sr-only">{t('正在读取设置…')}</p>}
      {subscriptions && <div className={setupOnly ? "space-y-6" : "settings-gutter mx-auto max-w-2xl space-y-[27px] pt-5 pb-7"}>
        <CollectorSettings onSetupRows={setupOnly ? setSetupRows : undefined}/>
        {!setupOnly && <PostCategoriesSetting memory={memory} labels={categories} onChange={acceptCategories} onReload={()=>void reloadCategories()} />}
        {[apiInstances].map(rows => {
          const instance = current(rows)
          return instance && <div key={instance.id}>
            {instancePicker(rows, instance)}
            <XSubscriptions m={instance} memory={parentMemory} categoryRevision={categoryRevision}
              openCategories={() => navigate('sources')}
              done={() => window.dispatchEvent(new CustomEvent('silk-collectors', { detail: { savedId: instance.id } }))} />
          </div>
        })}
        {(!collectors||yt)&&<div>{instancePicker(youtubeInstances, yt)}<YouTubeSourcesSetting memory={memory} key={yt?.id} instanceId={yt?.id} categories={sourceCategories} categoryRevision={categoryRevision} onPage={onYouTubePage} /></div>}
        {(!collectors||xyz)&&<div>{instancePicker(podcastInstances, xyz)}<YouTubeSourcesSetting memory={memory} key={xyz?.id} instanceId={xyz?.id} podcast categories={sourceCategories} categoryRevision={categoryRevision} onPage={onPodcastPage} /></div>}
        {!setupOnly && <BlockedAuthorsSetting expanded={false} navigate={() => navigate('blocked')} />}
      </div>}
      {!setupOnly && <>
        {page === null && <div className="pb-6">
          <ModelSettingsPage screen={modelEditor} setScreen={next => onModelEditor?.(next)} afterTask={{
            translation: <div className="border-t bg-muted/30">
              {settingRow('translationEnabled', t('自动翻译'),
                <Switch checked={translationEnabled} onCheckedChange={updateTranslation} disabled={settingDisabled(fields.translationEnabled.phase)}
                  aria-label={t('自动翻译新帖')} aria-describedby="translationEnabled-help" />,
                t('按目标语言翻译新帖的前 1,000 个字符。切换语言不会自动更新历史译文。帖子和网页均可手动翻译。'))}
            </div>,
            conversation: <AiWebSearchSetting />,
          }} />
        </div>}

        {page === 'reader' && <div className="settings-gutter mx-auto max-w-2xl space-y-5 pt-5 pb-6">
          <section>
            <SettingsListHeader icon={BookOpen} title={t('阅读样式')} />
            <p className="mb-2 text-xs leading-5 text-muted-foreground">{t('控制时间线字体、行高和阅读状态，保存后返回时间线时应用。')}</p>
            <div className={settingsGroup}>
              {settingRow('postDensity', t('字体大小'),
                <Select value={postDensity} onValueChange={updatePostDensity} disabled={settingDisabled(fields.postDensity.phase)}>
                  <SelectTrigger className={selectStyle} aria-label={t('字体大小')} aria-describedby="postDensity-help"><SelectValue>{t(postDensityLabels[postDensity])}</SelectValue></SelectTrigger>
                  <SelectContent className="settings-ui" align="end"><SelectItem value="small">{t('小字体')}</SelectItem><SelectItem value="medium">{t('中字体')}</SelectItem><SelectItem value="large">{t('大字体')}</SelectItem></SelectContent>
                </Select>,
                t('同时调整帖子正文字号与对应行高、留白和操作区间距。当前页面不会立即跳动，返回时间线后使用新样式。'))}
              {settingRow('autoReadEnabled', t('自动已读'),
                <Switch checked={autoReadEnabled} onCheckedChange={updateAutoRead} disabled={settingDisabled(fields.autoReadEnabled.phase)} aria-label={t('自动已读')} aria-describedby="autoReadEnabled-help" />,
                <>{t('帖子露出至少')} {readVisiblePixels} {t('px 即标为已读。首屏、回看和展开跟帖时都生效，无需停留。')}</>)}
              {settingRow('fixedToolbar', t('固定顶栏'),
                <Switch checked={fixedToolbar} onCheckedChange={updateFixedToolbar} disabled={settingDisabled(fields.fixedToolbar.phase)} aria-label={t('固定顶栏')} aria-describedby="fixedToolbar-help" />,
                t('列表滚动时保持顶栏显示。适用于普通列表、主题列表及主题详情顶栏。关闭后恢复滚动自动隐藏。'))}
              {settingRow('translationReplacesOriginal', t('译文替换原文'),
                <Switch checked={translationReplacesOriginal} onCheckedChange={enabled => void settings.save('translationReplacesOriginal', enabled)}
                  disabled={settingDisabled(fields.translationReplacesOriginal.phase)} aria-label={t('译文替换原文')} aria-describedby="translationReplacesOriginal-help" />,
                t('有译文时在正文位置显示译文，没有译文时保留原文。关闭后恢复原文和下方译文。帖子上的翻译按钮仍可显示或收起译文。'))}
              {sideControl('mobileCategoryFilterSide', t('分类筛选区位置'), t('手机时间线和收藏共用。靠右时仅从把手展开。'))}
              {settingRow('actionRetryCount', t('操作重试次数'),
                <Select value={String(actionRetryCount)} onValueChange={updateActionRetryCount} disabled={settingDisabled(fields.actionRetryCount.phase)}>
                  <SelectTrigger className={selectStyle} aria-label={t('操作重试次数')} aria-describedby="actionRetryCount-help"><SelectValue>{actionRetryCount} {t('次')}</SelectValue></SelectTrigger>
                  <SelectContent className="settings-ui" align="end">{Array.from({ length: 11 }, (_, count) => <SelectItem key={count} value={String(count)}>{count} {t('次')}{count === 0 ? t('（关闭）') : ''}</SelectItem>)}</SelectContent>
                </Select>,
                t('阅读操作失败后自动再次尝试。可选 0–10 次。默认 3 次额外重试，共 4 次尝试。设为 0 则关闭自动重试。'))}
            </div>
          </section>
          <section>
            <SettingsListHeader icon={PlaySquare} title={t('媒体播放')} />
            <div className={settingsGroup}>
              {settingRow('xVideoQuality', t('X 视频清晰度'),
                <Select value={fields.xVideoQuality.draft} disabled={settingDisabled(fields.xVideoQuality.phase)}
                  onValueChange={value => { if (isXVideoQuality(value)) void settings.save('xVideoQuality', value); }}>
                  <SelectTrigger className={selectStyle} aria-label={t('X 视频清晰度')} aria-describedby="xVideoQuality-help"><SelectValue>{t(xVideoQualityLabels[fields.xVideoQuality.draft])}</SelectValue></SelectTrigger>
                  <SelectContent className="settings-ui" align="end">{xVideoQualities.map(value =>
                    <SelectItem key={value} value={value}>{t(xVideoQualityLabels[value])}</SelectItem>)}</SelectContent>
                </Select>,
                <>{t('仅影响 X 原生视频。')}{xVideoQualityHint(fields.xVideoQuality.draft)}<span>{t('各档均优先使用 HLS。')}</span></>)}
              <div className="px-4 py-3">
                <div className="flex min-h-7 items-center justify-between gap-3">
                  <h3 className="font-medium">{t('X 视频连续收听')}</h3>
                  <Switch aria-label={t('X 视频连续收听')} aria-describedby="listening-help" checked={listening} onCheckedChange={updateListening}/>
                </div>
                <p id="listening-help" className="mt-1 text-xs leading-5 text-muted-foreground">{t('收起视频或切换应用后继续听声音。仅保存在本机。需视频和浏览器支持。关闭会结束正在收听的 X 视频，不影响小宇宙。')}</p>
                {listeningError && <p role="alert" className="text-xs text-destructive">{t('无法保存，请允许浏览器使用本地存储。')}
                  <Button size="sm" variant="outline" onClick={()=>updateListening(listening)}>{t('重试保存')}</Button></p>}
              </div>
              {sideControl('miniPlayerSide', t('迷你播放器位置'), t('点头像或作者名打开完整播放器，上下拖动可调整位置。'))}
            </div>
          </section>
        </div>}

        {page === 'system' && <div className="settings-gutter mx-auto max-w-2xl pt-5 pb-4">
          <LanguageSettingsPanel />
          <section className={settingsGroup}>
            {settingRow('mediaCacheMaxMb', t('图片缓存'),
              <Select value={String(mediaCacheMaxMb)} onValueChange={updateMediaCache} disabled={settingDisabled(fields.mediaCacheMaxMb.phase)}>
                <SelectTrigger className={selectStyle} aria-label={t('图片缓存')} aria-describedby="mediaCacheMaxMb-help"><SelectValue>{mediaCacheLabels[mediaCacheMaxMb]}</SelectValue></SelectTrigger>
                <SelectContent className="settings-ui" align="end">{Object.entries(mediaCacheLabels).map(([size,label]) => <SelectItem key={size} value={size}>{label}</SelectItem>)}</SelectContent>
              </Select>,
              <>{t('限制服务器上的图片缓存大小。当前使用')} {mediaCacheUsage}{t('。超限时优先清理较早缓存的图片，帖子不会删除。')}</>)}
            <div className="px-4 py-3">
              <div className="flex min-h-7 items-center justify-between gap-3">
                <h3 className="font-semibold text-red-600 dark:text-red-400">{t('调试模式')}</h3>
                <Switch aria-label={t('调试模式')} aria-describedby="debug-mode-description" checked={debugMode.enabled}
                  onCheckedChange={enabled => setDebugMode(saveDebugMode(enabled))} />
              </div>
              <p id="debug-mode-description" className="mt-1 text-xs leading-5 text-red-600 dark:text-red-400">{t('开启后，列表会显示已读分析信息。')}</p>
              {debugMode.temporary && <p role="status" className="mt-2 text-xs text-muted-foreground">{t('浏览器未能保存设置，本次更改仅在刷新前有效。')}
                <Button size="sm" variant="outline" onClick={()=>setDebugMode(saveDebugMode(debugMode.enabled))}>{t('重试保存')}</Button></p>}
            </div>
            <SystemVersion />
          </section>
          <a href="https://github.com/guanyum/silkreader" target="_blank" rel="noopener noreferrer"
            className="mt-4 flex min-h-16 items-center gap-2.5 rounded-2xl border border-border bg-card px-4 py-2.5 text-sm transition-colors hover:bg-muted focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-inset">
            <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.75" strokeLinecap="round" strokeLinejoin="round"
              className="size-5 shrink-0" aria-hidden="true">
              <path d="M9 19c-4.3 1.3-4.3-2.5-6-3m12 6v-3.4c.05-1.02-.35-1.78-1-2.2 3.33-.37 6.83-1.63 6.83-7.4A5.76 5.76 0 0 0 19.3 5c.14-.37.67-1.88-.15-3.92 0 0-1.26-.4-4.13 1.53a14.3 14.3 0 0 0-7.52 0C4.64.68 3.37 1.08 3.37 1.08 2.55 3.12 3.08 4.63 3.22 5a5.76 5.76 0 0 0-1.53 4c0 5.75 3.5 7.03 6.82 7.4-.57.43-1.01 1.18-1.01 2.2V22" />
            </svg>
            <span className="min-w-0 flex-1">
              <span className="block font-medium">Silk Reader on GitHub</span>
              <span className="mt-0.5 block text-xs leading-5 text-muted-foreground">{t('源代码、安装说明与问题反馈')}</span>
              <span className="sr-only">{t('在新标签页打开')}</span>
            </span>
            <ExternalLink className="size-3.5 shrink-0 text-muted-foreground" aria-hidden="true" />
          </a>
        </div>}
      </>}

    </div></TooltipProvider>
  );
}

function SystemVersion() {
  const [version, setVersion] = useState<{ label: string; commit?: string }>({ label: t('读取中…') });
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
          label: typeof productVersion === 'string' && /^\d+\.\d+\.\d+$/.test(productVersion) ? 'v' + productVersion : t('未提供'),
          commit: typeof commit === 'string' && /^[0-9a-f]{40}$/.test(commit) ? commit : undefined,
        });
      } catch {
        if (!controller.signal.aborted) setVersion({ label: t('暂时无法读取') });
      }
    });
    return () => controller.abort();
  }, []);

  return <dl className="px-4 py-3" aria-live="polite">
    <div className="flex min-h-7 items-center justify-between gap-3">
      <dt className="font-medium">{t('当前版本')}</dt>
      <dd className="break-all text-right tabular-nums">{version.label}</dd>
    </div>
    {version.commit && <div className="mt-1 flex justify-between gap-3 text-xs leading-5 text-muted-foreground">
      <dt>{t('构建提交')}</dt>
      <dd><code title={version.commit}>{version.commit.slice(0, 12)}</code></dd>
    </div>}
  </dl>;
}
