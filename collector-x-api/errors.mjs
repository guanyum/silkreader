// Keep provider response bodies, URLs and credentials out of collector receipts.
export class ApiError extends Error {
  constructor(message, status = 0, retryAt = 0) {
    super(message)
    this.status = status
    this.retryAt = retryAt
  }
}

const failures = {
  400: ['invalid_request', 'X 拒绝了查询参数'],
  401: ['login_required', 'X 授权已失效'],
  402: ['quota_exhausted', 'X API 额度不足，请检查开发者账户余额'],
  403: ['forbidden', 'X 账号无权读取此内容'],
  404: ['target_missing', 'X 找不到此内容'],
  422: ['capture_rejected', 'X 返回的内容不完整'],
  429: ['rate_limited', 'X 请求受限，稍后重试'],
}
const statusByType = new Map([
  ['invalid-request', 400], ['unsupported-authentication', 401], ['credits-depleted', 402],
  ['client-forbidden', 403], ['missing-scopes', 403], ['not-authorized-for-resource', 403],
  ['resource-not-found', 404], ['rate-limit-exceeded', 429], ['usage-capped', 429],
])
export function httpError(status, retryAt) {
  return new ApiError(failures[status]?.[1] || 'X 请求失败 (' + status + ')', status, retryAt)
}

function problem(e) {
  return typeof e?.type === 'string' ? e.type.split('/').pop() : ''
}
function matches(e, resource, target) {
  if (!e || typeof e !== 'object') return false
  if (e.resource_type && e.resource_type !== resource && !(resource === 'tweet' && e.resource_type === 'post')) return false
  const id = e.resource_id ?? e.value
  if (target == null) return true
  return typeof id === 'string' && id.toLowerCase() === target.toLowerCase()
}

// A resource error on an expansion (a quoted post, author or media) must
// never be attributed to its parent. Application errors cover the request.
export function embeddedError(json, resource, target) {
  const errors = Array.isArray(json?.errors) ? json.errors : json?.type ? [json] : []
  if (!errors.length) return
  const global = errors.find(e => statusByType.has(problem(e)) &&
    !['not-authorized-for-resource', 'resource-not-found'].includes(problem(e)))
  const item = global || errors.find(e => matches(e, resource, target))
  const user = resource === 'user'
  const e = item || errors.find(e => e && !e.resource_id && !e.value &&
    (!e.resource_type || e.resource_type === resource))
  if (!e) return
  const status = statusByType.get(problem(e)) || 422
  const failure = httpError(status)
  failure.httpStatus = 200
  failure.reason = status === 422 ? 'api_error' : failures[status][0]
  failure.scoped = !global && !!target && !!item &&
    (e.resource_type === resource || (resource === 'tweet' && e.resource_type === 'post'))
  if (status === 422) failure.message = user ? 'X 返回作者查询错误' : 'X 返回无法识别的错误'
  if (user) {
    if (status === 403) failure.message = '无权读取该 X 作者'
    if (status === 404) failure.message = 'X 作者不存在'
    if (!global && (e.code === 63 || /\b(?:user|account) (?:is |has been )?suspended\b/i.test(String(e.title || '') + ' ' + String(e.detail || '')))) {
      failure.reason = 'suspended'
      failure.message = 'X 作者账号已被冻结'
      failure.status = 403
    }
  }
  // A generic 404, "not found", or "may have been deleted" is NOT proof.
  // Only accept an explicit statement for the exact top-level post ID.
  if (!user && failure.scoped && status === 404 && e.resource_id === target && /^[1-9]\d{0,24}$/.test(target) &&
      /^https:\/\/api\.(?:x|twitter)\.com\/2\/problems\/resource-not-found$/.test(e.type) &&
      errors.every(other => other === e || (other?.resource_id && other.resource_id !== target)) &&
      typeof e.detail === 'string' && new RegExp(
        '^(?:Tweet|Post) (?:with id: )?(?:\\[' + target + '\\]|' + target + ') (?:has been|was) deleted\\.?$', 'i',
      ).test(e.detail)) {
    failure.reason = 'deleted'
    failure.message = '目标帖已删除'
  }
  return failure
}

export function diagnosis(error, stage = 'lookup') {
  const httpStatus = error.httpStatus ?? (error.status || undefined)
  const reason = error.reason || failures[error.status]?.[0] ||
    (error.status >= 500 ? 'upstream_error' : error.status ? 'api_error' :
      ['TimeoutError','AbortError'].includes(error.name) ? 'timeout' : 'network_error')
  return { stage, reason, httpStatus, ...(error.scoped ? { scoped: true } : {}) }
}
