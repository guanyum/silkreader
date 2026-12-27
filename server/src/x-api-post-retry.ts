import type { DatabaseSync } from 'node:sqlite'

const messages = {
  login_required:'X 授权失效，等待重新授权', quota_exhausted:'X API 额度不足',
  rate_limited:'X API 请求受限', forbidden:'X API 无权访问', invalid_request:'X API 拒绝了查询参数',
  timeout:'X API 请求超时', network_error:'X API 网络异常', upstream_error:'X API 服务暂不可用',
  target_missing:'X 未找到目标资源', deleted:'目标帖已确认删除', missing:'响应中缺少目标帖',
  dependency_missing:'依赖的帖子或资料缺失', response_parse_failed:'返回数据格式异常',
  invalid_id:'帖子 ID 格式错误', capture_rejected:'内容不完整', suspended:'账号已被冻结',
  api_error:'X API 查询失败',
}
const stages = { lookup:'查询原帖', repost:'补齐转发原帖', author:'补齐作者资料' }
type Reason = keyof typeof messages
type Stage = keyof typeof stages
type History = { failures:number; unavailable:number; retry_at:string|null; stopped:string|null }
const delays = [10,60,360,1440]

// Only a typed problem for the requested post may establish its visibility.
// A failed shared request, an unrelated expansion or an old untyped receipt
// carries no evidence that the target was deleted.
export function apiPostFailure(id:string, input:unknown) {
  const d = input as Record<string,unknown> | undefined
  const valid = d?.targetXPostId === id && typeof d.stage==='string' && Object.hasOwn(stages,d.stage)
  const stage = valid ? d.stage as Stage : 'lookup'
  const httpStatus = valid && typeof d.httpStatus==='number' && Number.isInteger(d.httpStatus) &&
    d.httpStatus>=100 && d.httpStatus<=599 ? d.httpStatus : undefined
  let reason:Reason = valid && typeof d.reason==='string' && Object.hasOwn(messages,d.reason) ? d.reason as Reason : 'api_error'
  const scoped = valid && d.scoped===true && httpStatus===200
  if (reason==='deleted' && !(stage==='lookup' && scoped)) reason='api_error'
  const unavailable = stage==='lookup' && scoped && (reason==='target_missing'||reason==='forbidden')
  const dependency = stage!=='lookup' && scoped && ['target_missing','forbidden','suspended'].includes(reason)
  const structure = dependency || (httpStatus===200 && ['missing','dependency_missing','capture_rejected','response_parse_failed'].includes(reason)) ||
    (reason==='invalid_id' && !/^[1-9]\d{0,24}$/.test(id))
  return {stage, reason, httpStatus, scoped, unavailable, structure}
}

export function apiRetryPlan(failure:ReturnType<typeof apiPostFailure>, history:History|undefined,
  stamp:string, manual:boolean, cooldown=0) {
  let { failures, unavailable, retry_at, stopped } = history ?? {failures:0,unavailable:0,retry_at:null,stopped:null}
  const now = Date.parse(stamp)
  if (failure.reason==='deleted') stopped='deleted'
  if (!manual && !stopped) {
    const content = failure.unavailable || failure.structure
    if (content) {
      failures++
      unavailable = failure.unavailable ? unavailable+1 : 0
    }
    if (unavailable>=3 || failures>delays.length) stopped='exhausted'
    else {
      const minutes = failure.unavailable ? 1440 : content ? delays[failures-1] : 10
      retry_at = new Date(Math.max(now+minutes*60000, cooldown)).toISOString()
    }
  }
  return {failures, unavailable, retry_at:stopped ? null : retry_at, stopped}
}

// The caller holds the same write transaction as the task and event update.
// The queue has only one active slot per post. Budgets belong to an account.
export function recordApiPostFailure(db:DatabaseSync, iid:number, id:string, input:unknown, stamp:string, manual:boolean) {
  const failure=apiPostFailure(id,input)
  const history=db.prepare('SELECT * FROM x_api_post_retry WHERE collector_instance_id=? AND x_post_id=?')
    .get(iid,id) as History|undefined
  const instance=db.prepare('SELECT x_cooldown_until FROM collector_instances WHERE id=?').get(iid)
  const plan=apiRetryPlan(failure,history,stamp,manual,Number(instance?.x_cooldown_until)||0)
  db.prepare(`INSERT INTO x_api_post_retry(collector_instance_id,x_post_id,failures,unavailable,retry_at,stopped)
    VALUES(?,?,?,?,?,?) ON CONFLICT(collector_instance_id,x_post_id) DO UPDATE SET
    failures=excluded.failures,unavailable=excluded.unavailable,retry_at=excluded.retry_at,stopped=excluded.stopped`)
    .run(iid,id,plan.failures,plan.unavailable,plan.retry_at,plan.stopped)
  const status=plan.stopped || 'failed'
  const detail=JSON.stringify({postXId:id,instanceId:iid,stage:failure.stage,reason:failure.reason,
    httpStatus:failure.httpStatus,scoped:failure.scoped,manual,failures:plan.failures,unavailable:plan.unavailable,
    nextAttemptAt:plan.retry_at,status})
  const fields=['帖子 '+id,stages[failure.stage],messages[failure.reason]]
  if (failure.httpStatus) fields.push('HTTP '+failure.httpStatus)
  fields.push('累计内容失败 '+plan.failures+' 次')
  if (plan.stopped) fields.push(plan.stopped==='deleted'?'停止自动补抓':'已达重试上限，停止自动补抓')
  else if (plan.retry_at && failure.reason!=='login_required') fields.push('下次可重试 '+plan.retry_at.slice(0,16).replace('T',' ')+' UTC')
  return {status,detail,message:fields.join(' · '),failures:plan.failures}
}
