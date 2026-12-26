import { t } from '../i18n.ts';
'use client';

import { useEffect, useState } from 'react';
import { RotateCcw, ShieldCheck, Sparkles } from 'lucide-react';
import { Button } from '@/components/ui/button';

type ReviewPost = { id: number; authorName: string | null; authorHandle: string | null; bodyRichJson: string; category: string; status: 'review' | 'filtered'; filterStage: string | null; filterType: string | null; filterReason: string | null; publishedAt: string | null };

export function ReviewPanel({ initialTab = 'review' }: { initialTab?: 'review' | 'filtered' }) {
  const [tab, setTab] = useState<'review' | 'filtered'>(initialTab);
  const [posts, setPosts] = useState<ReviewPost[]>([]);

  useEffect(() => {
    setTab(initialTab);
  }, [initialTab]);

  useEffect(() => {
    void fetch(`/api/posts?status=${tab}`).then(async (response) => (await response.json()) as { posts?: ReviewPost[] }).then((data) => setPosts(data.posts ?? [])).catch(() => setPosts([]));
  }, [tab]);

  async function decide(id: number, status: 'visible' | 'filtered') {
    const response = await fetch('/api/posts', { method: 'PATCH', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ id, status }) });
    if (response.ok) setPosts((items) => items.filter((item) => item.id !== id));
  }

  return <div className="min-h-screen bg-card">
    <header className="border-b border-border px-7 py-6"><h1 className="text-xl font-semibold tracking-tight">{t('过滤复核')}</h1><p className="mt-1 text-sm text-muted-foreground">{t('检查边界内容并修正过滤结果')}</p>
      <div className="mt-5 flex gap-2"><button onClick={() => { setPosts([]); setTab('review'); }} className={`rounded-full px-3 py-1.5 text-sm ${tab === 'review' ? 'bg-primary text-primary-foreground' : 'bg-muted text-muted-foreground'}`}>{t('待复核')}</button><button onClick={() => { setPosts([]); setTab('filtered'); }} className={`rounded-full px-3 py-1.5 text-sm ${tab === 'filtered' ? 'bg-primary text-primary-foreground' : 'bg-muted text-muted-foreground'}`}>{t('已过滤')}</button></div>
    </header>
    <section>
      {posts.length === 0 && <div className="grid min-h-80 place-items-center text-center"><div><ShieldCheck className="mx-auto size-8 text-success" /><h2 className="mt-4 font-semibold">{tab === 'review' ? t('没有待处理内容') : t('没有已过滤内容')}</h2><p className="mt-1 text-sm text-muted-foreground">{tab === 'review' ? t('新的边界内容会自动出现在这里。') : t('被规则或 Luna 过滤的内容会出现在这里。')}</p></div></div>}
      {posts.map((post) => { const body = JSON.parse(post.bodyRichJson) as { text?: string }; return <article key={post.id} className="border-b border-border px-7 py-5">
        <div className="flex items-center gap-2 text-sm"><span className="font-semibold">{post.authorName ?? post.authorHandle ?? t('未知作者')}</span><span className="text-muted-foreground">{post.authorHandle}</span><span className="ml-auto rounded-md bg-category-muted px-2 py-1 text-xs text-category-foreground">{post.category}</span></div>
        <p className="mt-3 whitespace-pre-wrap text-[1rem] leading-7">{body.text}</p>
        <div className="mt-4 rounded-xl bg-ai-muted px-3 py-2.5 text-sm text-muted-foreground"><div className="flex items-center gap-2 font-medium text-ai-foreground"><Sparkles className="size-3.5" />{post.filterStage === 'rule' ? t('规则过滤') : t('Luna 判断')}{post.filterType ? ` · ${post.filterType}` : ''}</div><p className="mt-1">{post.filterReason ?? t('未提供原因')}</p></div>
        <div className="mt-4 flex justify-end gap-2"><Button variant="outline" size="sm" onClick={() => void decide(post.id, 'visible')}><RotateCcw />{t('恢复到时间线')}</Button>{tab === 'review' && <Button size="sm" onClick={() => void decide(post.id, 'filtered')}><ShieldCheck />{t('确认过滤')}</Button>}</div>
      </article>; })}
    </section>
  </div>;
}
