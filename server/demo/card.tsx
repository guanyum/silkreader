import { useState } from 'react'
import { Archive, ArchiveRestore, Bot, ChevronRight, Languages, MessageCircle, Play, Sparkles } from 'lucide-react'
import { Avatar, CollapsiblePostBody, DensityText, PostMedia, SourceAttribution } from '@/App'
import { FavoriteButton } from '@/components/favorite-button'
import { PostCategoryBadge } from '@/components/post-category-badge'
import { Dialog, DialogContent, DialogTitle } from '@/components/ui/dialog'
import { translatedBody, translatedBodyClassName, translationCardClasses } from '@/lib/translation-display'
import { t } from '@/i18n'
import type { DemoPost } from './fixtures'
import type { Edits } from './feed'

type Props = {
  post: DemoPost
  edit?: Edits[string]
  update: (edit: Edits[string]) => void
  open?: () => void
  author?: () => void
}

const action = 'inline-flex size-8 items-center justify-center rounded-full hover:bg-muted hover:text-primary'

export function Card({ post, open, author, edit, update }: Props) {
  const [expanded, setExpanded] = useState(false)
  const [explain, setExplain] = useState(false)
  const [lightbox, setLightbox] = useState<string>()
  const detail = !open
  const translated = Boolean(post.translation && !edit?.original)
  const body = {
    text: translatedBody(post.text, post.translation, true, translated),
    className: translatedBodyClassName(post.translation, true, translated,
      'mt-1.5 text-base leading-[1.2] text-post-foreground', 'mt-2.5 text-base leading-[1.2]'),
    density: 'medium' as const,
  }
  const byline = <>
    <strong className="truncate font-semibold">{post.author}</strong>
    <span className="min-w-0 truncate text-muted-foreground" dir="ltr">{post.handle}</span>
  </>
  const authorLabel = t('查看 {author} 的全部帖子', { author: post.author })
  return <article data-demo-post={post.id}
    className="timeline-card-root relative border-b bg-card px-6 py-3 text-sm max-sm:px-4">
    <div className="timeline-card-row reader-video-row flex gap-3.5">
      {post.unread && <span className="timeline-card-indicator absolute start-2 top-7 size-1.5 rounded-full bg-primary" />}
      {author ? <button className="reader-edge-avatar relative z-10 shrink-0 self-start rounded-full"
        aria-label={authorLabel} onClick={author}><Avatar post={post} /></button> : <Avatar post={post} />}
      <div className="min-w-0 flex-1">
        <div className="flex items-center gap-2">
          {author ? <button className="relative z-10 flex min-w-0 gap-2 hover:underline" aria-label={authorLabel}
            onClick={author}>{byline}</button> : byline}
          {open && <button className="shrink-0 text-muted-foreground hover:underline" onClick={open}
            aria-label={t('查看详情') + ' · ' + post.author}>·　{post.time}</button>}
          {open && post.replies && <button className="relative z-10 ms-auto flex items-center gap-1 text-muted-foreground"
            aria-label={t('展开跟帖')} onClick={open}><MessageCircle size={14} />{post.replies.length}</button>}
        </div>
        {open ? <div className="cursor-pointer" onClick={() => {
          if (!window.getSelection()?.toString()) open()
        }}>
          <CollapsiblePostBody {...body} expanded={expanded} onToggle={() => setExpanded(!expanded)} />
        </div> : <DensityText {...body} />}
        <PostMedia post={post} detail={detail} onOpen={index => setLightbox(post.media[index].url)} />
        {post.video && <button className="relative z-10 mt-3 block w-full overflow-hidden rounded-2xl border bg-black"
          onClick={() => setLightbox(post.video?.src)} aria-label={t('播放视频')}>
          <img loading="lazy" src={post.video.poster} alt="" className="w-full opacity-85" />
          <span className="absolute inset-0 m-auto grid size-12 place-items-center rounded-full bg-black/70 text-white">
            <Play size={24} fill="currentColor" />
          </span>
        </button>}
        {detail && <div className="mt-3 text-sm text-muted-foreground">{post.fullTime}</div>}
        <div className="relative z-10 mt-2 flex items-center gap-1 text-muted-foreground">
          <div className="flex min-w-0 flex-1 items-center gap-1.5 overflow-hidden">
            <PostCategoryBadge choices={[]} value={post.category} saving={false} onChange={() => {}} />
            <span className="inline-flex shrink-0 items-center gap-0.5 text-xs font-medium" title={post.scoreReason}>
              <Sparkles size={13} />{post.qualityScore}
            </span>
            <SourceAttribution source={post.source} />
          </div>
          <div className="post-card-actions post-list-actions">
            <button className={action} aria-label={t('用 AI 解释')} aria-expanded={explain} onClick={() => setExplain(!explain)}>
              <Bot size={16} />
            </button>
            {post.translation && <button className={action + (translated ? ' text-primary' : '')} aria-pressed={translated}
              aria-label={translated ? t('收起原帖翻译') : t('显示原帖翻译')} onClick={() => update({ original: translated })}>
              <Languages size={16} />
            </button>}
            <FavoriteButton favorite={post.favorite} kind={post.favoriteKind} pending={false}
              className={action} onSelect={bookmark => update({ bookmark })} />
            <span data-post-share>
              <button className={action} aria-label={post.unread ? t('标记帖子已读') : t('未读')}
                onClick={() => update({ unread: !post.unread })}>
                {post.unread ? <Archive size={16} /> : <ArchiveRestore size={16} />}
              </button>
            </span>
            {open && <button className={action} onClick={open} aria-label={t('帖子详情')}>
              <ChevronRight className="rtl:rotate-180" size={16} />
            </button>}
          </div>
        </div>
        {explain && <section className={translationCardClasses + ' relative z-10 mt-2 leading-relaxed'}>
          <strong className="mb-1 flex items-center gap-1"><Bot size={15} />{t('AI 解释')}</strong>
          <p dir="auto">{post.explanation}</p>
        </section>}
        {detail && <section className={translationCardClasses + ' mt-3 leading-relaxed'}>
          <strong className="mb-1 flex items-center gap-1"><Sparkles size={15} />{t('评分说明')}</strong>
          <p dir="auto">{post.scoreReason}</p>
        </section>}
      </div>
    </div>
    <Dialog open={Boolean(lightbox)} onOpenChange={next => { if (!next) setLightbox(undefined) }}>
      <DialogContent className="w-fit max-w-[96vw] overflow-hidden bg-black p-0 text-white sm:max-w-[92vw]">
        <DialogTitle className="sr-only">{post.author}</DialogTitle>
        {lightbox && (post.video
          ? <video autoPlay controls playsInline className="max-h-[85dvh] max-w-full" src={lightbox} />
          : <img className="max-h-[88dvh] max-w-full" src={lightbox} alt={post.text} />)}
      </DialogContent>
    </Dialog>
  </article>
}
