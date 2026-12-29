import { useEffect, useMemo, useState, useSyncExternalStore, type CSSProperties } from 'react'
import { createRoot } from 'react-dom/client'
import { Bookmark, CircleHelp, Inbox, Languages, X } from 'lucide-react'
import { applyLanguages, categoryLabel, languageLabel, languageSettings, subscribeLanguages, t } from '@/i18n'
import { languages, preferredLanguage, type Language } from '../shared/languages'
import { defaultPostCategories } from '../shared/post-categories'
import { categoryFilterOptions } from '@/lib/list-filters'
import { MobileCategoryFilter, categoryAccent } from '@/components/mobile-category-filter'
import { MasonryTimeline } from '@/components/masonry-timeline'
import { FavoriteKindFilter } from '@/components/favorite-button'
import { Dialog, DialogContent, DialogDescription, DialogTitle } from '@/components/ui/dialog'
import { Sheet, SheetContent, SheetTitle } from '@/components/ui/sheet'
import { Card } from './card'
import { Toolbar } from './toolbar'
import { demoPosts, type DemoPost } from './fixtures'
import { initial, allPosts, visiblePosts, withEdits, type Filters, type Edits } from './feed'
import { notice } from './labels'
import './demo.css'

async function setLanguage(language: Language) {
  await applyLanguages({ interfaceLanguage: language, translationLanguage: language })
  document.title = 'Silk Reader · ' + notice(language)[0]
}

function Demo() {
  const { interfaceLanguage: lang } = useSyncExternalStore(subscribeLanguages, languageSettings)
  const [label, description] = notice(lang)
  const [about, setAbout] = useState(false)
  const [path, setPath] = useState(location.pathname)
  const [filters, setFilters] = useState(initial)
  const [searchBack, setSearchBack] = useState<Filters | null>(null)
  const [edits, setEdits] = useState<Edits>({})
  const [switching, setSwitching] = useState(false)
  const data = useMemo(() => demoPosts(lang), [lang])
  const posts = data.map(p => withEdits(p, edits))
  const all = data.flatMap(p => [p, ...(p.replies ?? [])])
  const selected = all.find(p => path === '/posts/' + p.xPostId)
  const list = visiblePosts(posts, filters)
  const scope = visiblePosts(posts, { ...filters, category: '全部' })
  const categories = categoryFilterOptions(defaultPostCategories, scope, filters.category)
  const percentages = Object.fromEntries(categories.slice(1).map(name => {
    const n = scope.filter(p => p.category === name).length
    return [name, Number((100 * n / (scope.length || 1)).toFixed(1)) + '%']
  }))

  useEffect(() => {
    const pop = () => setPath(location.pathname)
    window.addEventListener('popstate', pop)
    return () => window.removeEventListener('popstate', pop)
  }, [])

  function show(post: DemoPost) {
    history.pushState({ fromDemo: true }, '', '/posts/' + post.xPostId)
    setPath(location.pathname)
  }
  function closeDetail() {
    if (history.state?.fromDemo) history.back()
    else {
      history.replaceState(null, '', '/')
      setPath('/')
    }
  }
  function change(next: Partial<Filters>) {
    setFilters(current => ({ ...current, ...next }))
    window.scrollTo(0, 0)
  }
  function navigate(next: Filters) {
    setSearchBack(null)
    change(next)
  }
  function search(show: boolean, query = '') {
    if (show) {
      setSearchBack(searchBack ?? filters)
      change({ ...allPosts, saved: query ? null : filters.saved, query })
    } else navigate(searchBack ?? initial)
  }
  function card(post: DemoPost, detail = false) {
    return <Card key={post.id} post={detail ? withEdits(post, edits) : post} edit={edits[post.id]}
      update={edit => setEdits(current => ({ ...current, [post.id]: { ...current[post.id], ...edit } }))}
      open={detail ? undefined : () => show(post)}
      author={detail ? undefined : () => search(true, post.handle)} />
  }
  const navigation = <>
    <button className="demo-nav" aria-current={!filters.saved && filters.category === '全部' ? 'page' : undefined}
      onClick={() => navigate(initial)}>
      <Inbox /><span className="hidden md:block">{t('全部')}</span><span className="md:hidden">{t('时间线')}</span>
      <span className="demo-count" aria-hidden="true">{visiblePosts(posts, initial).length}</span>
    </button>
    <button className="demo-nav" aria-current={filters.saved ? 'page' : undefined}
      onClick={() => navigate({ ...allPosts, saved: 'all' })}><Bookmark />{t('收藏')}</button>
  </>
  const info = <button className="demo-nav" onClick={() => setAbout(true)}>
    <Languages /><span>{t('页面语言')}</span>
  </button>
  return <div className="mx-auto grid min-h-dvh max-w-[1440px] grid-cols-[220px_minmax(0,1fr)] max-xl:grid-cols-[200px_minmax(0,1fr)] max-md:block"
    style={{ '--accent-color': categoryAccent(filters.category) } as CSSProperties}>
    <aside className="sticky top-0 flex h-dvh flex-col border-e border-sidebar-border bg-sidebar px-4 py-5 max-md:hidden">
      <button className="mb-9 flex items-center gap-3 px-2 text-start" onClick={() => setAbout(true)}>
        <img src="/favicon-thread.png" alt="" className="size-10 shrink-0" />
        <span className="min-w-0"><strong className="block font-semibold tracking-tight">Silk Reader</strong>
          <span className="block text-xs text-muted-foreground">{label}</span></span>
      </button>
      <nav aria-label={t('主导航')} className="space-y-1">{navigation}</nav>
      <div className="min-h-0 flex-1 overflow-y-auto">
        <h2 className="mt-8 mb-3 px-3 text-xs font-medium uppercase tracking-wider text-muted-foreground">{t('分类')}</h2>
        {categories.slice(1).map(name => <button key={name} onClick={() => change({ category: filters.category === name ? '全部' : name })}
          aria-pressed={filters.category === name}
          className="flex w-full items-center gap-3 rounded-lg px-3 py-2 text-sm text-muted-foreground hover:bg-sidebar-accent aria-pressed:bg-sidebar-accent aria-pressed:text-foreground">
          <span className="size-3 shrink-0 rounded-full" style={{ background: categoryAccent(name) }} />
          <span className="truncate" title={categoryLabel(name)}>{categoryLabel(name)}</span><span className="ms-auto text-xs">{percentages[name]}</span>
        </button>)}
      </div>
      {info}
    </aside>
    <main className="min-w-0 bg-card pb-[calc(4rem+env(safe-area-inset-bottom))] md:pb-0">
      <Toolbar value={filters} change={change} searching={Boolean(searchBack)} search={search} />
      {filters.saved && <FavoriteKindFilter value={filters.saved} onChange={saved => change({ saved })} />}
      <MobileCategoryFilter storage={null} side="right" categories={categories} percentages={percentages}
        value={filters.category} onCategoryChange={category => change({ category })} />
      <div data-reader-list-surface>
        {list.length ? <MasonryTimeline>{list.map(p => card(p))}</MasonryTimeline> :
          <div className="grid justify-items-center gap-3 px-5 py-20 text-center">
            <h2 className="font-semibold">{t('没有找到匹配内容')}</h2>
            <button className="rounded-full bg-primary px-4 py-2 text-sm text-white" onClick={() => navigate(allPosts)}>
              {t('取消筛选')}
            </button>
          </div>}
      </div>
    </main>
    <nav data-reader-mobile-nav aria-label={t('主导航')}
      className="fixed inset-x-0 bottom-0 z-40 flex border-t bg-card pb-[env(safe-area-inset-bottom)] md:hidden">
      {navigation}
      <button className="demo-nav" onClick={() => setAbout(true)}><CircleHelp />{label}</button>
    </nav>
    <Dialog open={about} onOpenChange={setAbout}>
      <DialogContent>
        <DialogTitle className="flex items-center gap-2 pe-6">
          <img src="/favicon-thread.png" alt="" className="size-8" />Silk Reader
        </DialogTitle>
        <DialogDescription><strong>{label}</strong><br />{description}</DialogDescription>
        <label className="flex items-center justify-between gap-4 font-medium">{t('页面语言')}
          <select className="max-w-1/2 rounded-lg bg-muted px-2 py-2 text-base" value={lang} disabled={switching}
            onChange={async e => {
              setSwitching(true)
              try { await setLanguage(e.target.value as Language) } finally { setSwitching(false) }
            }}>
            {languages.map(l => <option key={l} value={l}>{languageLabel(l, l)}</option>)}
          </select>
        </label>
      </DialogContent>
    </Dialog>
    <Sheet open={!!selected} onOpenChange={next => { if (!next) closeDetail() }}>
      <SheetContent side="bottom" data-post-detail-overlay showCloseButton={false}
        className="mx-auto max-h-[90dvh] max-w-2xl gap-0 rounded-t-3xl bg-card pb-[env(safe-area-inset-bottom)]">
        <div className="flex items-center justify-between border-b px-4 py-2">
          <SheetTitle>{t('帖子详情')}</SheetTitle>
          <button aria-label={t('关闭')} className="grid size-9 place-items-center" onClick={closeDetail}><X size={19} /></button>
        </div>
        {selected && <div className="overflow-y-auto overscroll-contain">
          {card(selected, true)}
          {selected.replies?.map(reply => card(reply, true))}
        </div>}
      </SheetContent>
    </Sheet>
  </div>
}

setLanguage(preferredLanguage(navigator.languages)).then(() => {
  createRoot(document.getElementById('root')!).render(<Demo />)
})
