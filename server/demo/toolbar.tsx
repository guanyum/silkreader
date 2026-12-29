import { ChevronDown, Funnel, Image, Play, Search, Sparkles, X } from 'lucide-react'
import type { ReactNode } from 'react'
import { t } from '@/i18n'
import { Switch } from '@/components/ui/switch'
import { DropdownMenu, DropdownMenuTrigger, DropdownMenuContent, DropdownMenuRadioGroup, DropdownMenuRadioItem } from '@/components/ui/dropdown-menu'
import { listFilterChipClass, listFilterHeaderClass, listFilterUnreadClass } from '@/lib/toolbar-layout'
import type { Filters } from './feed'

function Choice<T extends string>({ name, value, options, children, choose, icon = false }: {
  name: string; value: T; options: [T, ReactNode][]; children: ReactNode; choose: (value: T) => void; icon?: boolean
}) {
  return <DropdownMenu>
    <DropdownMenuTrigger aria-label={name} title={name} className={icon
      ? 'grid size-8 shrink-0 place-items-center rounded-full text-[var(--accent-color)] hover:bg-muted'
      : listFilterChipClass + ' bg-[var(--accent-color)] text-white shadow-sm'}>
      {children}{!icon && <ChevronDown size={14} />}
    </DropdownMenuTrigger>
    <DropdownMenuContent className="w-max min-w-20 rounded-xl">
      <DropdownMenuRadioGroup value={value} onValueChange={next => choose(next as T)}>
        {options.map(([id, label]) => <DropdownMenuRadioItem key={id} closeOnClick value={id}
          className="min-h-9 cursor-pointer rounded-lg font-medium">{label}</DropdownMenuRadioItem>)}
      </DropdownMenuRadioGroup>
    </DropdownMenuContent>
  </DropdownMenu>
}

export function Toolbar({ value, change, searching, search }: {
  value: Filters; change: (next: Partial<Filters>) => void; searching: boolean; search: (show: boolean) => void
}) {
  const score = (n: number) => n === 0 ? t('不限') : n === 10 ? '10' : n + '–10'
  const sort = { latest: t('最新'), score: t('分数') + ' ↓' }
  const mediaIcon = { all: Funnel, images: Image, video: Play }
  const Icon = mediaIcon[value.media]
  return <header className={listFilterHeaderClass + ' sticky top-0 z-20 min-h-11 bg-card'}>
    {searching ? <>
      <Search className="ms-2 size-4 text-muted-foreground" />
      <input autoFocus type="search" className="min-w-0 flex-1 bg-transparent px-2 outline-none" value={value.query}
        aria-label={t('搜索帖子')} placeholder={t('搜索正文、译文或作者')}
        onKeyDown={e => { if (e.key === 'Escape') search(false) }}
        onChange={e => change({ query: e.target.value })} />
      <button aria-label={t('关闭')} className="p-2" onClick={() => search(false)}><X size={18} /></button>
    </> : <>
      <div className="flex min-w-0 items-center gap-1.5 overflow-x-auto [scrollbar-width:none] max-sm:gap-[3px]">
        <label className={listFilterUnreadClass + ' cursor-pointer'}>
          <Switch size="sm" aria-label={t('只显示未读')} checked={value.unread}
            style={{ backgroundColor: value.unread ? 'var(--accent-color)' : undefined }}
            onCheckedChange={unread => change({ unread })} />
          {t('未读')}
        </label>
        <Choice name={t('筛选质量分数')} value={String(value.min)}
          options={[0, 6, 7, 8, 9, 10].map(n => [String(n), score(n)])}
          choose={n => change({ min: Number(n) })}><Sparkles size={15} />{score(value.min)}</Choice>
        <Choice name={t('选择聚合排序方式')} value={value.sort}
          options={[['latest', sort.latest], ['score', sort.score]]}
          choose={sort => change({ sort })}>{sort[value.sort]}</Choice>
        <Choice name={t('按帖子时间筛选')} value={value.range}
          options={[['1d', '1d'], ['5d', '5d'], ['30d', '30d'], ['all', t('全部')]]}
          choose={range => change({ range })}>{value.range === 'all' ? t('全部') : value.range}</Choice>
        <Choice icon name={t('内容筛选')} value={value.media}
          options={[['all', t('全部')], ['images', t('图片')], ['video', t('视频')]]}
          choose={media => change({ media })}><Icon size={17} /></Choice>
      </div>
      <button aria-label={t('搜索帖子')} className="ms-auto grid size-8 shrink-0 place-items-center text-muted-foreground" onClick={() => search(true)}>
        <Search size={18} />
      </button>
    </>}
  </header>
}
