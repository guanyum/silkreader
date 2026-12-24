import type { DatabaseSync } from 'node:sqlite'

type SyncResult = { failed?: boolean; reauth?: boolean; connected?: boolean }

// Older collectors reported connected whenever a credential was present,
// even when the same round failed. Never interpret such a report as consent.
export function youtubeAccountStatus(result: SyncResult) {
  if (result.failed === true) return result.reauth === true ? 'reauth' : 'sync_failed'
  return result.connected === true ? 'authorized' : 'optional'
}

export function readYoutubeAccount(db: DatabaseSync, key: string) {
  const row = db.prepare('SELECT value_json FROM app_settings WHERE key=?').get(key)
  if (!row) return null
  const result = JSON.parse(String(row.value_json))
  const status = youtubeAccountStatus(result)
  return {
    status,
    connected: status === 'authorized',
    failed: status === 'reauth' || status === 'sync_failed',
    count: Number(result.count) || 0,
    checkedAt: result.checkedAt,
  }
}
