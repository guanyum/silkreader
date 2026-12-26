import { t } from '../i18n.ts';
'use client';

import { useEffect, useRef, useState } from 'react';
import { AlertDialog, AlertDialogAction, AlertDialogCancel, AlertDialogContent, AlertDialogDescription, AlertDialogFooter, AlertDialogHeader, AlertDialogTitle } from '@/components/ui/alert-dialog';
import { Button } from '@/components/ui/button';
import { Switch } from '@/components/ui/switch';

type SettingState = {
  enabled: boolean;
  draft?: boolean;
  phase: 'loading' | 'ready' | 'saving' | 'read-error';
  confirmOpen: boolean;
  error: string;
};

function confirmedWebSearchEnabled(data: unknown): boolean {
  const enabled = (data as { aiConversation?: { webSearchEnabled?: unknown } } | null)?.aiConversation?.webSearchEnabled;
  if (typeof enabled !== 'boolean') throw new Error('Missing confirmed web search setting');
  return enabled;
}

export function AiWebSearchSetting() {
  const [state, setState] = useState<SettingState>({ enabled: false, phase: 'loading', confirmOpen: false, error: '' });
  // Keep the action snapshot synchronous: a second click can arrive before React renders.
  const stateRef = useRef(state);
  const mountedRef = useRef(false);
  const busyRef = useRef(false);
  const requestRef = useRef(0);

  function updateState(next: Partial<SettingState>) {
    stateRef.current = { ...stateRef.current, ...next };
    setState(stateRef.current);
  }

  async function loadSetting() {
    if (!mountedRef.current || busyRef.current) return;
    busyRef.current = true;
    const request = ++requestRef.current;
    const isCurrent = () => mountedRef.current && request === requestRef.current;
    updateState({ phase: 'loading', error: '' });
    try {
      const response = await fetch('/api/settings', { method: 'GET', cache: 'no-store', signal: AbortSignal.timeout(10_000) });
      if (!response.ok) throw new Error('Unable to load settings');
      const enabled = confirmedWebSearchEnabled(await response.json());
      if (isCurrent()) {
        const { draft } = stateRef.current;
        if (draft !== undefined && draft !== enabled) {
          updateState({ enabled, phase: 'ready', error: t('网页搜索未保存，服务器仍为') + (enabled ? t('开启') : t('关闭')) + t('。已保留你的选择。') });
        } else updateState({ enabled, phase: 'ready', draft: undefined });
      }
    } catch {
      if (isCurrent()) updateState({ phase: 'read-error', error: t('暂时无法读取网页搜索设置，不能确认当前是否已开启。请重新读取后再操作。') });
    } finally {
      if (isCurrent()) busyRef.current = false;
    }
  }

  useEffect(() => {
    mountedRef.current = true;
    void loadSetting();
    return () => {
      mountedRef.current = false;
      requestRef.current++;
      busyRef.current = false;
    };
  }, []);

  async function saveSetting(enabled: boolean, confirmed = false) {
    const current = stateRef.current;
    if (!mountedRef.current || busyRef.current || current.phase !== 'ready' || enabled === current.enabled) return;
    if (enabled && (!confirmed || !current.confirmOpen)) return;
    busyRef.current = true;
    const request = ++requestRef.current;
    const isCurrent = () => mountedRef.current && request === requestRef.current;
    updateState({ phase: 'saving', error: '', draft: enabled });
    let reason = t('网络连接中断');
    try {
      const response = await fetch('/api/settings', {
        method: 'PATCH', signal: AbortSignal.timeout(10_000),
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify(enabled ? { aiWebSearchEnabled: true, aiWebSearchConfirmed: true } : { aiWebSearchEnabled: false }),
      });
      if (response.status === 400) {
        const data = await response.json().catch(() => null);
        const message = typeof data?.error === 'string' ? data.error : t('服务器拒绝了这项设置');
        if (isCurrent()) updateState({ phase: 'ready', confirmOpen: false, error: t('网页搜索未保存，服务器仍为') + (current.enabled ? t('开启') : t('关闭')) + '。' + message });
        return;
      }
      if (!response.ok) {
        reason = t('服务器未能正常响应');
        throw new Error('Unable to save settings');
      }
      reason = t('服务器返回的设置与提交值不符');
      if (confirmedWebSearchEnabled(await response.json()) !== enabled) throw new Error('Web search setting was not confirmed');
      if (isCurrent()) updateState({ enabled, phase: 'ready', confirmOpen: false, draft: undefined });
    } catch (cause) {
      if (cause instanceof Error && cause.name === 'TimeoutError') reason = t('请求超时');
      if (isCurrent()) updateState({ phase: 'read-error', confirmOpen: false, error: reason + t('，网页搜索保存结果未确认。请先重新读取。') });
    } finally {
      if (isCurrent()) busyRef.current = false;
    }
  }

  function requestChange(enabled: boolean) {
    const current = stateRef.current;
    if (!mountedRef.current || busyRef.current || current.phase !== 'ready' || current.confirmOpen) return;
    if (enabled === current.enabled) {
      if (current.draft !== undefined) updateState({ draft: undefined, error: '' });
      return;
    }
    if (enabled) updateState({ confirmOpen: true });
    else void saveSetting(false);
  }

  function closeConfirmation() {
    if (!mountedRef.current || busyRef.current || stateRef.current.phase !== 'ready' || !stateRef.current.confirmOpen) return;
    updateState({ confirmOpen: false });
  }

  const saving = state.phase === 'saving';
  const { draft } = state;
  return (
    <div className="border-t border-border bg-muted/30 px-4 py-3" aria-busy={state.phase === 'loading' || saving}>
      <div className="flex items-center justify-between gap-4">
        <h2 id="ai-web-search-label" className="font-semibold text-red-600 dark:text-red-400">{t('允许 AI 对话使用网页搜索')}</h2>
        <Switch checked={state.phase === 'ready' ? state.draft ?? state.enabled : state.enabled} onCheckedChange={requestChange} disabled={state.phase !== 'ready' || state.confirmOpen} aria-labelledby="ai-web-search-label" aria-describedby="ai-web-search-risk ai-web-search-scope" />
      </div>
      <p id="ai-web-search-risk" className="mt-1 text-xs leading-5 text-red-600 dark:text-red-400">{t('默认关闭。开启后，问题、帖子内容及对话上下文可能发送给外部搜索服务；外部网页可能包含提示注入或误导性指令。')}</p>
      <p id="ai-web-search-scope" className="mt-1 text-xs leading-5 text-muted-foreground">{t('仅影响新发起的对话轮次，已开始的轮次继续使用开始时的设置。')}<span role="status">{state.phase === 'loading' ? t('正在读取…') : saving ? t('正在保存…') : ''}</span></p>
      {state.error && !state.confirmOpen && (
        <div className="mt-3 space-y-2">
          <p role="alert" className="text-sm text-red-600 dark:text-red-400">
            {state.error}
            {state.phase === 'read-error' && state.draft !== undefined && t('已保留你的选择（') + (state.draft ? t('开启') : t('关闭')) + '）。'}
          </p>
          {state.phase === 'ready' && draft !== undefined ? (
            <Button variant="outline" size="sm" onClick={() => requestChange(draft)}>{t('重试保存')}</Button>
          ) : (
            <Button variant="outline" size="sm" onClick={() => void loadSetting()}>{t('重新读取')}</Button>
          )}
        </div>
      )}
      <AlertDialog open={state.confirmOpen} onOpenChange={(open) => { if (!open) closeConfirmation(); }}>
        <AlertDialogContent className="settings-ui">
          <AlertDialogHeader>
            <AlertDialogTitle className="text-red-600 dark:text-red-400">{t('允许 AI 对话使用网页搜索？')}</AlertDialogTitle>
            <AlertDialogDescription className="text-red-600 dark:text-red-400">{t('开启后，AI 可将你的问题、帖子内容及对话上下文发送给外部搜索服务。外部网页可能包含提示注入、误导性指令或不可信内容，请谨慎判断回答，不要在对话中提供敏感信息。')}</AlertDialogDescription>
          </AlertDialogHeader>
          <p className="text-sm leading-6 text-muted-foreground">{t('确认后仅影响新发起的对话轮次；已开始的轮次继续使用开始时的设置。')}</p>
          <AlertDialogFooter>
            <AlertDialogCancel disabled={saving} onClick={closeConfirmation}>{t('取消')}</AlertDialogCancel>
            <AlertDialogAction disabled={saving} onClick={() => void saveSetting(true, true)}>{saving ? t('正在保存…') : t('我已了解风险，确认开启')}</AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </div>
  );
}
