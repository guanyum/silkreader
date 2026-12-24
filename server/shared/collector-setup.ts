export const collectorKinds = ['x-api', 'youtube-api', 'xyz'] as const
export type CollectorKind = (typeof collectorKinds)[number]
export type Placement = 'same' | 'other'

export const collectionIntervals: readonly number[] = [15, 30, 60]
export function collectionInterval(value: unknown) {
  return collectionIntervals.find((n) => value === n || value === String(n))
}

// Only an origin belongs in a downloadable dotenv file. Never interpolate
// unvalidated input, userinfo, a query string, or a browser URL fragment.
export function serverAddress(address: unknown, placement: unknown) {
  if (placement !== 'same' && placement !== 'other') throw Error('请选择安装位置')
  if (typeof address !== 'string' || !/^https?:\/\/[^\s/?#@\\]+\/?$/i.test(address.trim()))
    throw Error('请填写 Server 根地址，不包含账号、路径或参数')
  let url: URL
  try {
    url = new URL(address.trim())
  } catch {
    throw Error('请检查 Server 地址')
  }
  const host = url.hostname.toLowerCase().replace(/\.$/, '')
  const local =
    host === 'localhost' ||
    host.endsWith('.localhost') ||
    /^127\.\d+\.\d+\.\d+$/.test(host) ||
    host === '[::1]' ||
    /^\[::ffff:7f[\da-f]{2}:/.test(host)
  if (host === '0.0.0.0' || host === '[::]' || !host || (placement === 'other' && local))
    throw Error('请填写采集机能访问的 Server 地址')
  if (url.hostname !== '127.0.0.1' && url.protocol !== 'https:')
    throw Error('同机可使用 http://127.0.0.1，其他地址请使用 HTTPS')
  return url.origin
}

export const tokenKeys = {
  'x-api': 'COLLECTOR_X_API_TOKEN',
  'youtube-api': 'COLLECTOR_YOUTUBE_API_TOKEN',
  xyz: 'COLLECTOR_XYZ_TOKEN',
}
export function envFile(kind: CollectorKind, address: string, placement: Placement, token: string) {
  const key = 'SILK_SERVER_URL'
  const lines = [key + '=' + serverAddress(address, placement), tokenKeys[kind] + '=' + token]
  if (kind === 'youtube-api') lines.push('COLLECTOR_YOUTUBE_API_KEY=')
  if (kind === 'xyz') {
    if (placement === 'other') lines.push('COLLECTOR_XYZ_STATE_DIR=./state')
    lines.push('# COLLECTOR_XYZ_CHROMIUM_PATH=')
  }
  return lines.join('\n') + '\n'
}
