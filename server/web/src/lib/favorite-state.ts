export type FavoriteKind = 'regular' | 'later';
export type FavoriteFilter = 'all' | FavoriteKind;

export function matchesFavorite(post: {favorite: boolean; favoriteKind?: FavoriteKind}, filter: FavoriteFilter = 'all') {
  return post.favorite && (filter === 'all' || filter === (post.favoriteKind ?? 'regular'));
}
