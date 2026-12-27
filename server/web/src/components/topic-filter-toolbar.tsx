import { t } from '../i18n.ts';
import { Switch } from './ui/switch';
import type { CSSProperties } from 'react';
import { Check, Clock3, Sparkles, ArrowLeft } from 'lucide-react';
import { listFilterActionClass, listFilterChipClass, listFilterDateIconClass, listFilterHeaderClass, listFilterUnreadClass, listFilterValuesClass } from '../lib/toolbar-layout';

type Props = {
  filter: { qualityMin: number; qualityMax: number; dateRange: string };
  accent: string;
  onBack: () => void;
  inTopic?: boolean;
  recommendedOnly: boolean;
  onRecommendedChange: (value: boolean) => void;
};

// Topic directory and detail show the job's frozen snapshot, never editable filters.
export function TopicFilterToolbar({ filter, accent, onBack, inTopic, recommendedOnly, onRecommendedChange }: Props) {
  const dateLabel = filter.dateRange === 'all' ? t('全部') : filter.dateRange;
  return <header data-topic-filter-toolbar data-toolbar-blank className={listFilterHeaderClass} style={{ '--topic-filter-accent': accent } as CSSProperties}>
    <button type="button" className={`${listFilterActionClass} text-muted-foreground hover:bg-muted focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring`} onClick={onBack} aria-label={inTopic ? t('返回主题列表') : t('返回普通列表')}><ArrowLeft className="size-5" aria-hidden="true" /></button>
    <div data-topic-fixed-filters data-toolbar-blank role="group" aria-label={t('主题固定筛选，只读')} className="flex min-w-0 flex-1 items-center gap-1.5 max-sm:gap-[3px]">
      <div className={listFilterValuesClass}>
        <span className={`${listFilterUnreadClass} topic-filter-value topic-filter-value--unread`} aria-label={t('固定阅读状态：未读')}>
          <span data-topic-unread-icon className="inline-flex h-3.5 w-6 shrink-0 items-center justify-center" aria-hidden="true"><Check className="size-4" /></span>{t('未读')}
        </span>
        <span className={`${listFilterChipClass} topic-filter-value`} aria-label={`${t('固定质量分数')} ${filter.qualityMin} ${t('到')} ${filter.qualityMax}`}>
          <Sparkles className="size-4" aria-hidden="true" /><bdi dir="ltr">{filter.qualityMin}–{filter.qualityMax}</bdi>
        </span>
        <span className={`${listFilterChipClass} topic-filter-value`} aria-label={`${t('固定时间范围')} ${dateLabel}`}>
          <Clock3 className={listFilterDateIconClass} aria-hidden="true" />{dateLabel}
        </span>
      </div>
      <span className="shrink-0 text-[11px] leading-4 text-muted-foreground max-[359px]:sr-only">{t('已固定')}</span>
    </div>
    <label data-topic-recommendation-control className={`${listFilterUnreadClass} ms-auto topic-recommendation-control`}>{t('推荐')}<Switch checked={recommendedOnly} onCheckedChange={onRecommendedChange} size="sm" aria-label={t('只看推荐帖子')} /></label>
  </header>;
}
