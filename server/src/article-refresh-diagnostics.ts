import schema from '../shared/post-fetch-diagnostic-schema.json';

type Diagnostic = { version: number; stage: string; reason: string; errorType: string;
  httpStatus?: number; responseCount?: number; parseErrorCount?: number; attempt?: number; exitCode?: number;
  systemCode?: string; signal?: string; responseStatuses?: number[]; frames?: {file:string;line:number;column:number}[] };

// Collector diagnostics are untrusted input. Accept only fixed vocabulary and bounded numbers.
export function articleRefreshDiagnostic(input: unknown, fallbackStage = 'unknown'): Diagnostic {
  const value = input && typeof input === 'object' ? input as Record<string, unknown> : {};
  const result: Diagnostic = {version:1,
    stage: typeof value.stage === 'string' && schema.stages.includes(value.stage) ? value.stage : schema.stages.includes(fallbackStage) ? fallbackStage : 'unknown',
    reason: typeof value.reason === 'string' && schema.reasons.includes(value.reason) ? value.reason : 'unknown',
    errorType: typeof value.errorType === 'string' && schema.errorTypes.includes(value.errorType) ? value.errorType : 'unknown'};
  for (const [key,max] of Object.entries({httpStatus:599,responseCount:1_000_000,parseErrorCount:1_000_000,attempt:2,exitCode:255})) {
    const n=value[key];if(typeof n==='number'&&Number.isSafeInteger(n)&&n>=(key==='httpStatus'?100:0)&&n<=max)Object.assign(result,{[key]:n});
  }
  if(typeof value.systemCode==='string'&&schema.systemCodes.includes(value.systemCode))result.systemCode=value.systemCode;
  if(typeof value.signal==='string'&&schema.signals.includes(value.signal))result.signal=value.signal;
  if(Array.isArray(value.responseStatuses))result.responseStatuses=value.responseStatuses.filter((n):n is number=>typeof n==='number'&&Number.isInteger(n)&&n>=100&&n<=599).slice(0,5);
  if(Array.isArray(value.frames))result.frames=value.frames.filter(x=>x&&schema.files.includes(x.file)&&Number.isInteger(x.line)&&x.line>0&&x.line<=1_000_000&&Number.isInteger(x.column)&&x.column>0&&x.column<=100_000).slice(0,3).map(({file,line,column})=>({file,line,column}));
  return result;
}

// The API can return an error for the requested post in a successful HTTP
// response. Keep that HTTP status and accept only a bounded, API-specific reason.
const apiMessages = {
  invalid_request: 'X API 拒绝了文章查询参数',
  login_required: '原采集器的 X 账号授权已失效',
  quota_exhausted: 'X API 额度不足，请检查开发者账户余额',
  forbidden: 'X API 无权读取此文章',
  target_missing: 'X API 未找到原帖',
  rate_limited: 'X API 请求受限，请稍后重试',
  upstream_error: 'X API 服务暂时异常，请稍后重试',
  timeout: 'X API 文章请求超时，请稍后重试',
  network_error: 'X API 文章请求网络异常，请稍后重试',
  response_parse_failed: '无法解析 X API 返回的文章数据',
  capture_rejected: 'X API 未返回可验证的文章全文',
  api_error: 'X API 文章查询失败',
}
type ApiReason = keyof typeof apiMessages
const apiStatuses: Partial<Record<number, ApiReason>> = {
  400: 'invalid_request', 401: 'login_required', 402: 'quota_exhausted', 403: 'forbidden',
  404: 'target_missing', 408: 'timeout', 422: 'capture_rejected', 429: 'rate_limited',
}

export function xApiArticleFailure(input: unknown) {
  const { httpStatus, stage } = articleRefreshDiagnostic(input)
  const supplied = (input as {reason?: unknown} | null)?.reason
  // Older API collectors reported network_error even for 402, 403 and 429.
  const reason: ApiReason = httpStatus && httpStatus >= 400
    ? apiStatuses[httpStatus] ?? (httpStatus >= 500 ? 'upstream_error' : 'api_error')
    : typeof supplied === 'string' && Object.hasOwn(apiMessages, supplied) ? supplied as ApiReason : 'api_error'
  const diagnostic: Diagnostic = {
    version: 1, stage: stage === 'response_wait' || stage === 'response_parse' ? stage : 'unknown',
    reason, errorType: 'unknown', httpStatus,
  }
  return { message: apiMessages[reason], diagnostic }
}
