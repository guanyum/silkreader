import type { Collector } from './collector-instances'

export type InstanceReview = {
  id: number
  shown?: Collector
  revision: number
  update?: { next?: Collector; changes: string[]; dismissed?: boolean }
}

export type CheckReason = 'background' | 'manual' | { savedId: number }

// Only changes that replace settings or identity require a decision.
function changes(before?: Collector, after?: Collector): string[] {
  if (!before || !after) return before === after ? [] : [after ? '实例已恢复' : '实例已移除']
  const result: string[] = []
  const changed = (...keys: (keyof Collector)[]) => keys.some((k) => before[k] !== after[k])
  if (changed('authStatus', 'accountId', 'handle')) result.push('账号授权')
  if (changed('subscriptions', 'subscriptionRevision')) result.push('订阅')
  if (changed('enabled', 'scheduled', 'canReissue')) result.push('采集状态')
  if (changed('name', 'intervalMinutes', 'serverUrl', 'placement')) result.push('实例配置')
  if (changed('configured', 'appRevision', 'pendingApp', 'allowAppSecret')) result.push('应用配置')
  return result
}

// The X API application report lives on the socket. Losing it on disconnect
// does not remove the credentials or invalidate the last known revision.
function keepAppReport(next?: Collector, previous?: Collector) {
  if (next?.kind !== 'x-api' || next.configured !== undefined || previous?.configured === undefined) return next
  const { configured, appRevision, pendingApp, allowAppSecret } = previous
  return { ...next, configured, appRevision, pendingApp, allowAppSecret }
}

// A heartbeat alone must not replace the view. Even with a pending or
// dismissed configuration change, task progress and deletion safety stay live.
function withRuntime(shown?: Collector, next?: Collector) {
  if (!shown || !next) return shown
  const { online, lastSeen, pending, latest, lastError, canDelete } = next
  if (
    shown.online === online && !!shown.lastSeen === !!lastSeen &&
    shown.pending === pending && shown.lastError === lastError && shown.canDelete === canDelete &&
    shown.latest?.id === latest?.id && shown.latest?.status === latest?.status &&
    shown.latest?.finishedAt === latest?.finishedAt
  ) return shown
  return { ...shown, online, lastSeen, pending, latest, lastError, canDelete }
}

export function checkInstance(
  review: InstanceReview,
  next: Collector | undefined,
  reason: CheckReason,
): InstanceReview {
  const { id, revision, update } = review
  if ((typeof reason === 'object' && reason.savedId === id) || (review.shown?.canReissue && review.shown.enabled && next))
    return { id, revision, shown: next }
  next = keepAppReport(next, update?.next ?? review.shown)
  // The first report after opening an offline instance establishes a baseline.
  const previous = keepAppReport(review.shown, next)
  const fields = changes(previous, next)
  const shown = withRuntime(previous, next)
  if (!fields.length) {
    if (!update && shown === review.shown) return review
    return { id, revision, shown: next }
  }
  if (update && !changes(update.next, next).length && (!update.dismissed || reason !== 'manual')) {
    return shown === review.shown ? review : { ...review, shown, update: { ...update, next } }
  }
  return { id, revision, shown, update: { next, changes: fields } }
}

export function resolveUpdate(review: InstanceReview, accept: boolean): InstanceReview {
  if (!review.update) return review
  if (!accept) return { ...review, update: { ...review.update, dismissed: true } }
  return { id: review.id, revision: review.revision + 1, shown: review.update.next }
}
