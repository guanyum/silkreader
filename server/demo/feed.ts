import { matchesFavorite, type FavoriteFilter, type FavoriteKind } from '../web/src/lib/favorite-state.ts'
import { defaultListFilters, type DateRange } from '../web/src/lib/list-filters.ts'
import type { DemoPost } from './fixtures.ts'

export type Filters = {
  category: string
  saved: FavoriteFilter | null
  unread: boolean
  min: number
  range: DateRange
  sort: 'latest' | 'score'
  query: string
  media: 'all' | 'images' | 'video'
}

export const initial: Filters = {
  category: '全部', saved: null, unread: defaultListFilters.onlyUnread,
  min: defaultListFilters.qualityMin, range: defaultListFilters.dateRange,
  sort: 'latest', query: '', media: 'all',
}

export const allPosts: Filters = { ...initial, unread: false, range: 'all', min: 0 }
export type Edits = Record<string, { unread?: boolean; bookmark?: FavoriteKind | null; original?: boolean }>

export function withEdits(post: DemoPost, edits: Edits) {
  const edit = edits[post.id]
  if (!edit) return post
  const kind = edit.bookmark === undefined ? (post.favorite ? post.favoriteKind ?? 'regular' : null) : edit.bookmark
  return { ...post, favorite: Boolean(kind), favoriteKind: kind ?? undefined, unread: edit.unread ?? post.unread }
}

export function visiblePosts(posts: DemoPost[], filters: Filters) {
  const query = filters.query.trim().toLowerCase()
  const hours = filters.range === 'all' ? Infinity : parseInt(filters.range, 10) * 24
  return posts.filter(p =>
    (!filters.saved || matchesFavorite(p, filters.saved)) &&
    (filters.category === '全部' || filters.category === p.category) &&
    (!filters.unread || p.unread) && (p.qualityScore ?? 0) >= filters.min && p.ageHours < hours &&
    (filters.media === 'all' || (filters.media === 'video' ? p.video : p.media.length)) &&
    (!query || [p.author, p.handle, p.text, p.translation].some(s => s?.toLowerCase().includes(query)))
  ).sort((a,b) => (filters.sort === 'score' && (b.qualityScore ?? 0) - (a.qualityScore ?? 0)) || a.ageHours - b.ageHours)
}
