import { t } from '../i18n.ts';
'use client';

import { useEffect, useLayoutEffect, useRef, useState, type ReactNode } from 'react';
import { citationUrl, type AiCitation } from '../../../shared/ai-citations.ts';
import { createPortal } from 'react-dom';
import { Keyboard, Square, X } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Textarea } from '@/components/ui/textarea';
import { DEFAULT_AI_PROMPT } from '@/lib/ai-context';
import { aiSheetLayout, lockAiBackgroundScroll } from '@/lib/ai-sheet-layout';
import { bindReaderSheetDrag } from '@/lib/reader-sheet-drag';
import { resizeAiPrompt } from '@/lib/ai-prompt-size';
import { modelName } from '@/lib/model-name';

export type AiExplainPost = { id: string; context: string };

type LlmInfo = { model: string; agent?: string; configured: boolean };
type StreamStatus = 'idle' | 'streaming' | 'done' | 'error';
type MessageStatus = 'streaming' | 'completed' | 'interrupted' | 'failed';
type AiMessage = { id: number | string; sequence: number; role: 'user' | 'assistant'; content: string; citations?: AiCitation[]; status: MessageStatus; errorMessage?: string | null; createdAt?: string };
type ConversationResponse = { conversation: { contextSnapshot?: string } | null; messages: AiMessage[] };
type LoadPhase = 'loading' | 'ready' | 'error';
type AiTurn = { controller: AbortController; requestId: string; assistantId: string };
type AiSession = {
  postId: string;
  historyReady: boolean;
  llm: LlmInfo | null;
  historyRequest: AbortController | null;
  settingsRequest: AbortController | null;
  turn: AiTurn | null;
};
const DEFAULT_LLM: LlmInfo = { model: '', agent: 'chatgpt', configured: false };
const AI_LOAD_TIMEOUT_MS = 10_000;

// Cover headers and JSON consumption, even if the transport ignores abort.
async function loadJson(url: string, controller: AbortController): Promise<unknown> {
  let onAbort = () => {};
  const aborted = new Promise<never>((_, reject) => {
    onAbort = () => reject(new Error(t('加载超时，请重试')));
    controller.signal.addEventListener('abort', onAbort, { once: true });
    if (controller.signal.aborted) onAbort();
  });
  const timer = setTimeout(() => controller.abort(), AI_LOAD_TIMEOUT_MS);
  try {
    return await Promise.race([aborted, (async () => {
      const response = await fetch(url, { signal: controller.signal, cache: 'no-store' });
      if (!response.ok) throw new Error(t('加载失败，请重试'));
      return await response.json();
    })()]);
  } finally {
    clearTimeout(timer);
    controller.signal.removeEventListener('abort', onAbort);
  }
}

function cancelTurn(session: AiSession) {
  const turn = session.turn;
  if (!turn) return;
  session.turn = null; // Unlock/invalidate synchronously before abort callbacks run.
  turn.controller.abort();
  void fetch('/api/ai/cancel', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ requestId: turn.requestId }), keepalive: true }).catch(() => {});
}

// Only turn verified response annotations into links. Neither a user's Markdown
// nor arbitrary URLs in assistant text should become trusted search citations.
function messageBody({role, content, citations}: AiMessage) {
  if (role !== 'assistant' || !Array.isArray(citations) || !citations.length) return content;
  const inline: ReactNode[] = [], extra: ReactNode[] = [];
  let cursor = 0;
  for (const source of citations) {
    const url = citationUrl(source?.url);
    if (!url) continue;
    const {start, end, title} = source;
    const host = url.hostname.replace(/^www\./, '');
    const link = <a key={inline.length + ':' + extra.length} href={url.href} target="_blank" rel="noopener noreferrer"
      title={typeof title === 'string' ? title : host} dir="ltr"
      className="mx-0.5 inline-block max-w-full truncate rounded-md bg-primary/10 px-1.5 align-middle text-xs font-semibold leading-6 text-primary underline underline-offset-2">{host}</a>;
    if (start === undefined || end === undefined || !Number.isSafeInteger(start) || !Number.isSafeInteger(end)
      || start < cursor || start > end || end > content.length) {
      extra.push(link);
      continue;
    }
    // Some providers annotate the claim itself. Keep that text, replacing
    // only an actual marker, Markdown source or bare source URL.
    const span = content.slice(start, end).trim();
    const marker = /^(?:\[\d+\]|【\d+(?:†[^】]*)?】|\(?\[[^\]]*\]\(https:\/\/[^\n]+\)\)?|\uE200cite\uE202[^\uE201]+\uE201)$/u.test(span) || citationUrl(span)?.href === url.href;
    inline.push(content.slice(cursor, marker ? start : end), link);
    cursor = end;
  }
  inline.push(content.slice(cursor));
  if (extra.length) inline.push(<span key="sources" className="mt-2 block text-xs">{t('来源')} {extra}</span>);
  return inline;
}

type ExplainEvent = { delta?: string; done?: boolean; error?: string; citations?: AiCitation[] };
function parseSseBuffer(buffer: string) {
  const chunks = buffer.split(/\r?\n\r?\n/);
  const rest = chunks.pop() ?? '';
  const events: ExplainEvent[] = [];
  for (const chunk of chunks) {
    for (const line of chunk.split(/\r?\n/)) {
      const trimmed = line.trim();
      if (!trimmed.startsWith('data:')) continue;
      const data = trimmed.slice(5).trim();
      if (!data) continue;
      try { events.push(JSON.parse(data) as ExplainEvent); } catch {}
    }
  }
  return { events, rest };
}

export function AiExplainSheet({ post, onClose }: { post: AiExplainPost | null; onClose: () => void }) {
  const [prompt, setPrompt] = useState(t(DEFAULT_AI_PROMPT));
  const [promptPristine, setPromptPristine] = useState(true);
  const [messages, setMessages] = useState<AiMessage[]>([]);
  const [contextSnapshot, setContextSnapshot] = useState('');
  const [historyPhase, setHistoryPhase] = useState<LoadPhase>('loading');
  const [settingsPhase, setSettingsPhase] = useState<LoadPhase>('loading');
  const [historyError, setHistoryError] = useState('');
  const [settingsError, setSettingsError] = useState('');
  const [status, setStatus] = useState<StreamStatus>('idle');
  const [error, setError] = useState('');
  const [keyboardOpen, setKeyboardOpen] = useState(false);
  const [llm, setLlm] = useState<LlmInfo>(DEFAULT_LLM);
  const sessionRef = useRef<AiSession | null>(null);
  const chatBox = useRef<HTMLDivElement | null>(null);
  const promptInput = useRef<HTMLTextAreaElement | null>(null);
  const sheetRoot = useRef<HTMLDivElement | null>(null);
  const sheetSurface = useRef<HTMLElement | null>(null);
  const sheetOverlay = useRef<HTMLButtonElement | null>(null);
  const keepAtBottom = useRef(true);

  const loading = historyPhase === 'loading';

  function isCurrent(session: AiSession) { return sessionRef.current === session; }

  async function loadHistory(session: AiSession) {
    if (!isCurrent(session) || session.historyRequest || session.historyReady) return;
    const controller = new AbortController();
    session.historyRequest = controller;
    setHistoryPhase('loading');
    setHistoryError('');
    try {
      const data = await loadJson(`/api/posts/${session.postId}/ai-conversation`, controller) as ConversationResponse;
      if (!data || !Array.isArray(data.messages) || !data.messages.every(message => message && (typeof message.id === 'string' || typeof message.id === 'number') && typeof message.sequence === 'number' && ['user', 'assistant'].includes(message.role) && typeof message.content === 'string' && ['streaming', 'completed', 'interrupted', 'failed'].includes(message.status))) throw new Error(t('会话数据无效，请重试'));
      if (!isCurrent(session) || session.historyRequest !== controller) return;
      setMessages(data.messages);
      setContextSnapshot(typeof data.conversation?.contextSnapshot === 'string' ? data.conversation.contextSnapshot : '');
      session.historyReady = true;
      setHistoryPhase('ready');
      // Do not reset the draft: the user may have typed while history was loading.
      keepAtBottom.current = true;
    } catch (caught) {
      if (!isCurrent(session) || session.historyRequest !== controller) return;
      setHistoryPhase('error');
      setHistoryError(caught instanceof Error ? caught.message : t('无法加载 AI 会话'));
    } finally {
      if (session.historyRequest === controller) session.historyRequest = null;
    }
  }

  async function loadSettings(session: AiSession) {
    if (!isCurrent(session) || session.settingsRequest || session.llm) return;
    const controller = new AbortController();
    session.settingsRequest = controller;
    setSettingsPhase('loading');
    setSettingsError('');
    try {
      const data = await loadJson('/api/settings', controller) as { llm?: LlmInfo };
      if (typeof data?.llm?.configured !== 'boolean') throw new Error(t('AI 状态无效，请重试'));
      if (!isCurrent(session) || session.settingsRequest !== controller) return;
      session.llm = { model: typeof data.llm.model === 'string' && data.llm.model ? data.llm.model : DEFAULT_LLM.model, agent: data.llm.agent, configured: data.llm.configured };
      setLlm(session.llm);
      setSettingsPhase('ready');
    } catch (caught) {
      if (!isCurrent(session) || session.settingsRequest !== controller) return;
      setSettingsPhase('error');
      setSettingsError(caught instanceof Error ? caught.message : t('无法读取 AI 状态'));
    } finally {
      if (session.settingsRequest === controller) session.settingsRequest = null;
    }
  }

  function disposeSession(session: AiSession) {
    if (isCurrent(session)) sessionRef.current = null;
    session.historyRequest?.abort();
    session.settingsRequest?.abort();
    cancelTurn(session);
  }

  // A new object identifies each open, including reopening the same post and
  // Strict Mode replay. Layout cleanup invalidates work before the next paint.
  useLayoutEffect(() => {
    if (!post) return;
    const session: AiSession = { postId: post.id, historyReady: false, llm: null, historyRequest: null, settingsRequest: null, turn: null };
    sessionRef.current = session;
    setPrompt(t(DEFAULT_AI_PROMPT));
    setPromptPristine(true);
    setMessages([]);
    setContextSnapshot('');
    setLlm(DEFAULT_LLM);
    setStatus('idle');
    setError('');
    void loadHistory(session);
    void loadSettings(session);
    return () => disposeSession(session);
  }, [post?.id]);

  useLayoutEffect(() => {
    if (!post) return;
    const unlockScroll = lockAiBackgroundScroll();
    const onKey = (event: KeyboardEvent) => {
      if (event.key !== 'Escape' || event.isComposing) return;
      event.preventDefault();
      event.stopPropagation();
      close();
    };
    window.addEventListener('keydown', onKey, true);
    return () => {
      window.removeEventListener('keydown', onKey, true);
      unlockScroll();
    };
  }, [post?.id]);

  useLayoutEffect(() => {
    if (!post) return;
    const root = sheetRoot.current;
    if (!root) return;
    const viewport = window.visualViewport;
    const input = promptInput.current;
    let restingHeight = Math.max(viewport?.height || 0, window.innerHeight);
    const updateViewport = () => {
      const height = viewport?.height || window.innerHeight;
      const focused = input === document.activeElement;
      if (!focused) restingHeight = Math.max(height, window.innerHeight);
      const keyboardOpen = focused && restingHeight - height > 100;
      setKeyboardOpen(keyboardOpen);
      const offsetTop = viewport?.offsetTop ?? 0;
      // Toolbar changes can leave a nonzero offset and an old height together.
      // Only a focused composer with a soft keyboard needs visual coordinates.
      const layout = keyboardOpen
        ? aiSheetLayout(window.innerHeight, height, offsetTop)
        : null;
      root.style.height = layout ? `${layout.rootHeight}px` : '';
      root.style.setProperty('--ai-sheet-height', layout ? `${layout.sheetHeight}px` : '92%');
      root.style.setProperty('--ai-viewport-inset', layout ? `${layout.bottomInset}px` : '0px');
    };
    // Keyboard dismissal can finish after the last visualViewport event.
    let settleTimer: number;
    const syncViewport = () => {
      updateViewport();
      window.clearTimeout(settleTimer);
      settleTimer = window.setTimeout(updateViewport, 350);
    };
    syncViewport();
    viewport?.addEventListener('resize', syncViewport);
    viewport?.addEventListener('scroll', syncViewport);
    window.addEventListener('resize', syncViewport);
    input?.addEventListener('blur', syncViewport);
    return () => {
      window.clearTimeout(settleTimer);
      viewport?.removeEventListener('resize', syncViewport);
      viewport?.removeEventListener('scroll', syncViewport);
      window.removeEventListener('resize', syncViewport);
      input?.removeEventListener('blur', syncViewport);
    };
  }, [post?.id]);

  useLayoutEffect(() => {
    if (post && promptInput.current) resizeAiPrompt(promptInput.current);
  }, [post?.id, prompt]);

  useEffect(() => {
    const input = promptInput.current;
    if (!post || !input) return;
    let width = input.clientWidth;
    const observer = new ResizeObserver(() => {
      if (input.clientWidth === width) return;
      width = input.clientWidth;
      resizeAiPrompt(input);
    });
    observer.observe(input);
    return () => observer.disconnect();
  }, [post?.id]);

  useEffect(() => {
    if(!keepAtBottom.current)return;
    const frame=window.requestAnimationFrame(()=>{const box=chatBox.current;if(box)box.scrollTop=box.scrollHeight;});
    return()=>window.cancelAnimationFrame(frame);
  }, [loading,messages]);

  useEffect(() => {
    if (!post) return;
    const session = sessionRef.current;
    return bindReaderSheetDrag({
      getSurface: () => sheetSurface.current,
      getOverlay: () => sheetOverlay.current,
      bottom: true,
      handleOnly: true,
      onClose: () => { if (sessionRef.current === session) close(); },
    });
  }, [post?.id]);

  function stop() {
    const session = sessionRef.current;
    if (!session?.turn || session.postId !== post?.id) return;
    const assistantId = session.turn.assistantId;
    cancelTurn(session);
    setMessages((current) => current.map((message) => message.id === assistantId ? { ...message, status: 'interrupted', errorMessage: t('已中断') } : message));
    setStatus('done');
  }

  function close() {
    const session = sessionRef.current;
    if (!session || session.postId !== post?.id) return;
    stop();
    disposeSession(session);
    onClose();
  }

  async function submit() {
    const session = sessionRef.current;
    if (!post || !session || session.postId !== post.id || !session.historyReady || !session.llm || session.turn || !prompt.trim()) return;
    if (!session.llm.configured) { setError(t('模型服务未连接，AI 解释暂不可用')); setStatus('error'); return; }
    const question = prompt;
    const requestId = crypto.randomUUID();
    const userId = `pending-user-${requestId}`;
    const assistantId = `pending-assistant-${requestId}`;
    const controller = new AbortController();
    const turn: AiTurn = { controller, requestId, assistantId };
    session.turn = turn; // Shared by button and Enter, before React can re-render.
    const current = () => isCurrent(session) && session.turn === turn;
    setMessages((messages) => [...messages,
      { id: userId, sequence: messages.length + 1, role: 'user', content: question, status: 'completed' },
      { id: assistantId, sequence: messages.length + 2, role: 'assistant', content: '', status: 'streaming' },
    ]);
    setPrompt(t(DEFAULT_AI_PROMPT));
    setPromptPristine(true);
    keepAtBottom.current=true;
    setError('');
    setStatus('streaming');
    let reader: ReadableStreamDefaultReader<Uint8Array> | undefined;
    try {
      const response = await fetch('/api/ai/explain', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ postId: Number(post.id), prompt: question, requestId }),
        signal: controller.signal,
      });
      if (!current()) { void response.body?.cancel().catch(() => {}); return; }
      if (!response.ok) {
        const data = await response.json().catch(() => ({})) as { error?: string };
        throw new Error(data.error || t('提交失败'));
      }
      if (!response.body) throw new Error(t('没有收到流式结果'));
      reader = response.body.getReader();
      const decoder = new TextDecoder();
      let buffer = '';
      while (current()) {
        const { done, value } = await reader.read();
        if (!current()) return;
        if (done) break;
        buffer += decoder.decode(value, { stream: true });
        const parsed = parseSseBuffer(buffer);
        buffer = parsed.rest;
        for (const event of parsed.events) {
          if (typeof event.error === 'string' && event.error) throw new Error(event.error);
          if (typeof event.delta === 'string' && event.delta) setMessages((messages) => messages.map((message) => message.id === assistantId ? { ...message, content: message.content + event.delta } : message));
          if (event.done === true) {
            setMessages((messages) => messages.map((message) => message.id === assistantId ? { ...message, status: 'completed', citations: event.citations } : message));
            setStatus('done');
            return;
          }
        }
      }
      if (!current()) return;
      setMessages((messages) => messages.map((message) => message.id === assistantId ? { ...message, status: 'interrupted', errorMessage: t('回答未完成') } : message));
      setStatus('done');
    } catch (caught) {
      if (!current()) return;
      const message = caught instanceof Error ? caught.message : t('提交失败');
      setMessages((messages) => messages.map((item) => item.id === assistantId ? { ...item, status: 'failed', errorMessage: message } : item));
      setError(message);
      setStatus('error');
    } finally {
      // An old stream's finally cannot release a newer turn's lock.
      if (session.turn === turn) session.turn = null;
      void reader?.cancel().catch(() => {});
    }
  }

  if (!post) return null;
  const modelLabel = modelName(llm.model);
  const streaming = status === 'streaming';
  const displayedContext = contextSnapshot || post.context;

  return createPortal(
    <div ref={sheetRoot} data-ai-sheet className="fixed inset-0 z-[90]" role="dialog" aria-modal="true" aria-labelledby="ai-explain-title">
      <button ref={sheetOverlay} type="button" className="absolute inset-0 touch-none bg-black/40 backdrop-blur-[2px]" aria-label={t('关闭 AI 浮层')} onClick={close} />
      {keyboardOpen && <div aria-hidden="true" className="pointer-events-none absolute inset-x-0 bottom-0 bg-card" style={{ height: 'var(--ai-viewport-inset, 0px)' }} />}
      <section ref={sheetSurface} className="absolute inset-x-0 flex flex-col overflow-hidden rounded-t-3xl border border-border bg-card shadow-2xl transition-none animate-in slide-in-from-bottom-4 duration-200" style={{ bottom: 'var(--ai-viewport-inset, 0px)', height: 'min(44rem, var(--ai-sheet-height, 92%))' }}>
        <header data-reader-sheet-handle className="shrink-0 touch-none border-b border-border/70">
          <div className="flex justify-center pt-2" aria-hidden="true"><span className="h-1.5 w-12 rounded-full bg-muted-foreground/30" /></div>
          <div className="flex items-center justify-between gap-3 px-5 pb-2 pt-3">
            <h2 id="ai-explain-title" className="text-base font-semibold">{t('AI 解释')}</h2>
            <button type="button" className="grid size-8 place-items-center rounded-full text-muted-foreground transition hover:bg-muted hover:text-foreground" aria-label={t('关闭')} onClick={close}><X className="size-4" /></button>
          </div>
        </header>
        <div ref={chatBox} className="min-h-0 flex-1 space-y-3 overflow-y-auto overscroll-y-none px-4 py-4 [overflow-anchor:none]" onScroll={(event)=>{const box=event.currentTarget;keepAtBottom.current=box.scrollHeight-box.scrollTop-box.clientHeight<72;}}>
          <div className="flex justify-start">
            <article className="max-w-[92%] overflow-hidden rounded-2xl border border-border bg-muted/45 text-post-foreground">
              <div className="border-b border-border/60 px-3 py-2 text-xs font-medium text-muted-foreground">{t('帖子')}</div>
              <div className="whitespace-pre-wrap break-words px-3 py-2.5 text-sm leading-6">{displayedContext}</div>
            </article>
          </div>
          {loading && <p className="py-3 text-center text-sm text-muted-foreground">{t('正在加载会话…')}</p>}
          {historyPhase === 'error' && <div role="alert" className="text-sm text-destructive">{t('无法加载会话：')}{historyError}<Button type="button" variant="outline" className="ml-2" onClick={() => { const session = sessionRef.current; if (session?.postId === post.id) void loadHistory(session); }}>{t('重试加载会话')}</Button></div>}
          {!loading && messages.map((message) => <div key={message.id} className={`flex ${message.role === 'user' ? 'justify-end' : 'justify-start'}`}>
              <div dir="auto" className={`max-w-[88%] whitespace-pre-wrap break-words rounded-2xl px-3 py-2 ${message.role === 'user' ? 'bg-primary text-primary-foreground' : 'border border-ai-border bg-ai-muted text-ai-foreground'}`}>
                {messageBody(message)}
                {message.status === 'streaming' && streaming && sessionRef.current?.turn?.assistantId === message.id && <span className="ai-response-progress" role="status" aria-label={t('正在生成回答')}>
                  <span className="sr-only">{t('正在生成回答')}</span>
                  <span aria-hidden="true" className="ai-response-dots"><span /><span /><span /></span>
                </span>}
                {message.status === 'streaming' && !streaming && <p className="mt-1 text-xs opacity-70">{t('回答尚未完成，请重新打开会话查看')}</p>}
                {message.status === 'interrupted' && <p className="mt-1 text-xs opacity-70">{t('回答已中断')}</p>}
                {message.status === 'failed' && <p className="mt-1 text-xs text-destructive">{t(message.errorMessage || '回答失败')}</p>}
              </div>
            </div>)}
          {error && !messages.some((message) => message.status === 'failed') && <p className="text-sm text-destructive">{error}</p>}
        </div>
        <footer className="shrink-0 border-t border-border bg-card px-4 pt-3" style={{ paddingBottom: keyboardOpen ? '12px' : 'max(12px, env(safe-area-inset-bottom, 0px) - 5px)' }}>
          {settingsPhase === 'loading' && <p className="mb-2 text-xs text-muted-foreground" role="status">{t('正在读取 AI 状态…')}</p>}
          {settingsPhase === 'error' && <div role="alert" className="mb-2 text-xs text-destructive">{t('无法读取 AI 状态：')}{settingsError}<Button type="button" variant="outline" className="ml-2" onClick={() => { const session = sessionRef.current; if (session?.postId === post.id) void loadSettings(session); }}>{t('重试读取 AI 状态')}</Button></div>}
          {settingsPhase === 'ready' && !llm.configured && <p className="mb-2 text-xs text-destructive">{t('模型服务未连接，AI 解释暂不可用')}</p>}
          <Textarea dir="auto" ref={promptInput} value={prompt} onFocus={()=>{if(promptPristine){setPrompt('');setPromptPristine(false);}}} onBlur={()=>setKeyboardOpen(false)} onChange={(event)=>{setPrompt(event.target.value);setPromptPristine(false);}} onKeyDown={(event)=>{if(event.key==='Enter'&&!event.shiftKey&&!event.nativeEvent.isComposing){event.preventDefault();void submit();}}} rows={1} maxLength={4000} aria-label={messages.length?t('继续提问'):t('提问')} className={`field-sizing-fixed max-h-32 min-h-10 resize-none overflow-y-auto rounded-2xl leading-5 ${promptPristine?'text-muted-foreground':''}`} />
          <div className="mt-2 flex items-center gap-3">
            <span className="min-w-0 flex-1 truncate text-xs text-muted-foreground" title={llm.model || modelLabel}>{modelLabel}</span>
            {keyboardOpen&&<button type="button" className="inline-flex h-9 shrink-0 items-center gap-1.5 rounded-lg px-2 text-sm text-muted-foreground transition hover:bg-muted hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring" aria-label={t('收起键盘')} onClick={()=>{promptInput.current?.blur();setKeyboardOpen(false);}}><Keyboard className="size-4" aria-hidden="true"/>{t('收起')}</button>}
            {streaming
              ? <Button type="button" variant="outline" onClick={stop}><Square />{t('中断')}</Button>
              : <Button type="button" onClick={() => void submit()} disabled={historyPhase !== 'ready' || settingsPhase !== 'ready' || !llm.configured || !prompt.trim()}>{t('提交')}</Button>}
          </div>
        </footer>
      </section>
    </div>,
    document.body,
  );
}
