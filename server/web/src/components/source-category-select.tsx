import { t, categoryLabel } from '../i18n.ts';
import { Label } from '@/components/ui/label';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';

type Props = {
  id: string;
  categories: readonly string[];
  value: string;
  required?: boolean;
  podcast?: boolean;
  disabled?: boolean;
  sourceName?: string;
  onChange: (value: string) => void;
};

export function SourceCategorySelect({ id, categories, value, required, podcast, disabled, sourceName, onChange }: Props) {
  const compact = sourceName !== undefined;
  const emptyLabel = t('未设置');
  const selected = categories.includes(value) ? value : '';
  const selector = (
    <Select value={categoryLabel(selected) || (required ? null : '')} disabled={disabled}
      onValueChange={next => { if (next !== null && next !== selected) onChange(next); }}>
      <SelectTrigger id={id} type="button" aria-required={required}
        aria-label={compact ? `${sourceName} ${t('的默认分类')}` : undefined}
        className={compact ? 'max-w-full h-7 bg-category-muted text-sm text-category-foreground' : 'w-full'}>
        <SelectValue className="min-w-0 truncate">{categoryLabel(selected) || (required && !compact ? t('请选择分类') : emptyLabel)}</SelectValue>
      </SelectTrigger>
      <SelectContent className="settings-ui" align="start" alignItemWithTrigger={false}>
        {!required && <SelectItem value="">{emptyLabel}</SelectItem>}
        {categories.map(label => <SelectItem key={label} value={label}>{categoryLabel(label)}</SelectItem>)}
      </SelectContent>
    </Select>
  );
  if (compact) return selector;
  return <div className="space-y-2">
    <Label htmlFor={id}>{t('默认分类（')}{required ? t('必填') : t('选填')}）</Label>
    {selector}
    <p className="text-xs leading-5 text-muted-foreground">{podcast ? t('AI 优先为每集分类，失败时才使用默认分类。') : required
      ? t('新视频直接使用所选分类，默认 6 分。')
      : t('优先使用 AI 分类，失败时使用默认分类。')}</p>
  </div>;
}
