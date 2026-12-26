import { t } from '../i18n.ts';
import { LoaderCircle } from 'lucide-react';
import { Button } from '@/components/ui/button';
import type { SettingPhase } from '@/lib/settings-save';

export function SettingSaveStatus({ phase, label, reason, onRetry, onReload }: { phase: SettingPhase; label: string; reason?: string; onRetry: () => void; onReload: () => void }) {
  if (phase === 'ready') return null;
  const busy = phase === 'loading' || phase === 'saving' || phase === 'checking';
  const error = phase === 'unsaved' || phase === 'unknown' || phase === 'load-error';
  const text = phase === 'loading' ? t('正在读取…') : phase === 'saving' ? t('正在保存…') : phase === 'checking' ? t('正在确认保存结果…') : phase === 'saved' ? t('已保存') : phase === 'unsaved' ? t('未保存，已保留你的选择。') : phase === 'unknown' ? t('保存结果未确认，已保留你的选择。请先重新读取，再按需重试。') : t('暂时无法读取设置，请重新读取。');
  return <div className={`mt-3 flex flex-wrap items-center gap-2 text-xs ${error ? 'text-destructive' : 'text-muted-foreground'}`}>
    <span role={error ? 'alert' : 'status'} className="inline-flex items-center gap-1.5">{busy && <LoaderCircle className="size-3.5 animate-spin" aria-hidden="true" />}{error && reason && t(reason) + ' '}{text}</span>
    {phase === 'unsaved' && <Button variant="outline" size="sm" aria-label={`${t('重试保存')}${label}`} onClick={onRetry}>{t('重试保存')}</Button>}
    {(phase === 'unknown' || phase === 'load-error') && <Button variant="outline" size="sm" aria-label={`${t('重新读取')}${label}`} onClick={onReload}>{t('重新读取')}</Button>}
  </div>;
}
