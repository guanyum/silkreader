import type { Collector } from '../components/collector-instances'

export type Membership = { instanceId: number; sourceId: number; enabled: boolean; manual: boolean; account: boolean }
export type AuthorPlatform = 'x' | 'youtube' | 'xyz'

export function matchesPlatform(instance: Collector, platform: AuthorPlatform) {
  if (instance.canReissue) return false
  if (platform === 'x')
    return instance.kind.startsWith('x-') && (instance.kind !== 'x-api' || !!instance.accountId)
  return instance.kind === (platform === 'xyz' ? 'xyz' : 'youtube-api')
}

// A previously installed collector may be temporarily offline, paused or downgraded.
// Existing memberships are editable locally. Only resolving a new handle needs the network.
export function subscriptionOptions(
  rows: Collector[],
  platform: AuthorPlatform,
  members: Membership[],
  verified: boolean,
) {
  return rows.flatMap((row) => {
    if (!matchesPlatform(row, platform)) return []
    const existing = members.find((m) => m.instanceId === row.id)
    const supported = row.capabilities.includes('subscribe_author')
    if (!supported && !existing) return []
    const available = platform !== 'x' || !!existing || verified || row.available
    const subscribed = existing?.manual === true && existing.enabled
    // Only channels and shows share the collection switch with the block list.
    const blocked = platform !== 'x' && existing?.enabled === false
    return [{ row, existing, subscribed, available, supported, blocked }]
  })
}

export function historyOptions(rows: Collector[], platform: AuthorPlatform, instanceId?: number) {
  return rows.filter(
    (row) =>
      matchesPlatform(row, platform) &&
      row.capabilities.includes('fetch_author_history') &&
      (platform !== 'xyz' || row.id === instanceId),
  )
}

export function xProfileUrl(handle: string, userId?: string) {
  const account = handle.replace(/^@/, '')
  return userId && (!account || account === userId)
    ? 'https://x.com/i/user/' + userId
    : 'https://x.com/' + account
}
