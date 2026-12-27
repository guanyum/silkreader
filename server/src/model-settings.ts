import { createHash, randomUUID } from 'node:crypto'
import type { DatabaseSync } from 'node:sqlite'
import type { Hono } from 'hono'
import { bodyLimit } from 'hono/body-limit'
import {
  assignedTasks,
  initialSelection,
  modelKey,
  modelTasks,
  taskIds,
  validSelection,
  type Assignments,
  type ModelSettingsView,
  type Selection,
  type Service,
  type Task,
} from '../shared/ai-models.ts'
import { chatGPTAuthFile, ChatGPTResponseError, responsesJson } from './chatgpt-responses.ts'
import { prepareChatGPTBinding, credentialAvailable, readCredential } from './chatgpt-auth.mjs'
import { responseProviders, responseOptions, type ModelTarget } from './responses-provider.ts'
import { openKey, sealKey, type SealedKey } from './model-secrets.ts'
import { serverChatGPTModel } from './llm.ts'

type KeyProvider = Exclude<Service, 'chatgpt'>
type Config = Partial<Record<KeyProvider, SealedKey>> & {
  revision: string
  assignments: Assignments
  catalog: Selection[]
}

function catalogFrom(items: Selection[]) {
  return [...new Map(items.map((item) => [modelKey(item), item])).values()]
}

// Keep the existing DeepSeek binding stable and reject ciphertext copied to another service.
const binding = (provider: KeyProvider) => `silk/models/v1/${provider}/${responseProviders[provider].url}`
const hash = (value: unknown) => createHash('sha256').update(JSON.stringify(value)).digest('hex')
export class ModelInputError extends Error {}
function invalid(message: string): never {
  throw new ModelInputError(message)
}
export function modelMessage(error: unknown) {
  return error instanceof ChatGPTResponseError || error instanceof ModelInputError
    ? error.message
    : '验证失败，请检查授权、网络和密钥文件权限'
}

export class ModelSettings {
  private readonly db: DatabaseSync
  private readonly env: NodeJS.ProcessEnv
  private busy = false
  private oauth?: { id: string; flow: Awaited<ReturnType<typeof prepareChatGPTBinding>> }
  private readonly maintenanceConfig?: Config
  constructor(
    db: DatabaseSync,
    env: NodeJS.ProcessEnv = process.env,
    { maintenance = false, setup = false } = {},
  ) {
    this.db = db
    this.env = env
    // Convert the old partial map once. Even a previously unused model stays available.
    const stored = this.stored()
    if (stored && !Object.hasOwn(stored.assignments, 'default')) return
    if (!stored && setup) return
    let upgraded: Config
    if (stored) {
      const old = stored.assignments as Partial<Assignments> & { default: Selection }
      const assignments = Object.fromEntries(taskIds.map((id) => [id, old[id] ?? old.default])) as Assignments
      upgraded = {
        ...stored,
        assignments,
        catalog: catalogFrom([...(stored.catalog ?? []), old.default, ...Object.values(assignments)]),
      }
    } else upgraded = this.legacySettings()
    // Maintenance starts the reader against a read-only SQLite connection.
    if (maintenance) this.maintenanceConfig = upgraded
    else this.write(upgraded)
  }
  private stored(): Config | undefined {
    const row = this.db.prepare("SELECT value_json FROM app_settings WHERE key='ai_models'").get()
    return row && JSON.parse(String(row.value_json))
  }
  private read(): Config {
    return this.maintenanceConfig ?? this.stored() ?? this.legacySettings()
  }
  private legacySettings(): Config {
    const legacy = this.db
      .prepare("SELECT value_json FROM app_settings WHERE key='article_translation_settings'")
      .get()
    let article: unknown
    try {
      article = JSON.parse(String(legacy?.value_json)).model
    } catch {
      /* No override. */
    }
    const original = initialSelection('chatgpt')
    const foreground = { ...original, model: serverChatGPTModel(this.env) }
    // Before model settings existed, post jobs always used Luna. Only two
    // explicit article IDs were supported by the old reader.
    const assignments: Assignments = {
      category: original,
      score: original,
      translation: original,
      article:
        article === 'gpt-6-luna' || article === 'gpt-5.6-sol' ? { ...original, model: article } : foreground,
      conversation: foreground,
    }
    return { assignments, catalog: catalogFrom(Object.values(assignments)), revision: hash(assignments) }
  }
  private write(config: Config) {
    this.db
      .prepare(
        `INSERT INTO app_settings(key,value_json,updated_at) VALUES('ai_models',?,?)
       ON CONFLICT(key) DO UPDATE SET value_json=excluded.value_json,updated_at=excluded.updated_at`,
      )
      .run(JSON.stringify({ ...config, revision: randomUUID() }), new Date().toISOString())
  }
  private keyStatus(config: Config, provider: KeyProvider) {
    const key = config[provider]
    if (!key) return { configured: false }
    try {
      openKey(key, binding(provider), this.env)
      return { configured: true, lastFour: key.lastFour, locked: false }
    } catch {
      return { configured: false, lastFour: key.lastFour, locked: true }
    }
  }
  view(): ModelSettingsView {
    const config = this.read()
    const { revision, assignments, catalog } = config
    return {
      revision,
      assignments,
      catalog,
      connections: {
        chatgpt: { configured: credentialAvailable(chatGPTAuthFile(this.env)) },
        openai: this.keyStatus(config, 'openai'),
        deepseek: this.keyStatus(config, 'deepseek'),
      },
    }
  }
  selection(task: Task) {
    return this.read().assignments[task]
  }
  private resolve(selection: Selection, config: Config, apiKey?: string): ModelTarget {
    const { provider } = selection
    if (provider === 'chatgpt') return { ...selection, file: chatGPTAuthFile(this.env) }
    const key = config[provider]
    const env = this.env
    return {
      ...selection,
      file: '',
      credential: () => {
        if (apiKey) return apiKey
        if (key)
          try {
            return openKey(key, binding(provider), env)
          } catch {
            throw new ChatGPTResponseError('MODEL_AUTH', '无法解锁 API Key，请恢复主密钥或重新绑定')
          }
        throw new ChatGPTResponseError('MODEL_AUTH', '请在设置中连接 ' + responseProviders[provider].label)
      },
    }
  }
  target(task: Task) {
    const config = this.read()
    return this.resolve(config.assignments[task], config)
  }
  status(task: Task) {
    const target = this.target(task)
    const { provider: agent, model } = target
    let configured = false
    try {
      configured = target.credential ? !!target.credential() : credentialAvailable(target.file)
    } catch {
      /* Locked. */
    }
    return { model, agent, configured }
  }
  identity(selection: Selection) {
    try {
      if (selection.provider === 'chatgpt') {
        const credential = readCredential(chatGPTAuthFile(this.env))
        return hash([
          credential.clientId,
          credential.subject,
          selection.model,
          ...(selection.effort === 'low' ? [] : [selection.effort]),
        ])
      }
      const key = this.read()[selection.provider]
      if (!key) return ''
      openKey(key, binding(selection.provider), this.env)
      return hash([selection, key.tag])
    } catch {
      return ''
    }
  }
  async connect() {
    if (this.busy) invalid('正在验证模型，请稍后再试')
    this.oauth = { id: randomUUID(), flow: await prepareChatGPTBinding(chatGPTAuthFile(this.env)) }
    return { id: this.oauth.id, authorizeUrl: this.oauth.flow.authorizeUrl }
  }
  private editable(revision: unknown, initialize = false) {
    if (this.busy) invalid('正在验证模型，请稍后再试')
    const config = this.read()
    if ((!initialize || revision !== undefined) && revision !== config.revision)
      invalid('设置已更新，请重新打开后编辑')
    return config
  }
  // Assignment and removal never accept credentials or call the upstream model.
  change(input: Record<string, unknown>) {
    const config = this.editable(input.revision)
    const { action, task, key } = input
    const fields = ['action', 'revision', 'key', action === 'assign' ? 'task' : 'replacements']
    if (Object.keys(input).some((k) => !fields.includes(k))) invalid('请只选择已配置的模型')
    const selection = config.catalog.find((item) => modelKey(item) === key)
    if (action === 'removeModel') {
      if (!selection) invalid('找不到该模型')
      if (config.catalog.length === 1) invalid('需保留一个可用模型，请先添加其他模型')
      const affected = assignedTasks(config.assignments, modelKey(selection))
      const { replacements = {} } = input
      if (
        !replacements ||
        typeof replacements !== 'object' ||
        Array.isArray(replacements) ||
        Object.keys(replacements).length !== affected.length ||
        !affected.every((id) => Object.hasOwn(replacements, id))
      )
        invalid('请为所有关联场景分别选择替代模型')
      // Validate the exact set of affected tasks before committing the entire settings row once.
      config.catalog = config.catalog.filter((item) => item !== selection)
      for (const id of affected) {
        const replacement = config.catalog.find(
          (item) => modelKey(item) === (replacements as Record<string, unknown>)[id],
        )
        if (!replacement || !this.identity(replacement)) invalid('请选择已连接的其他模型')
        config.assignments[id] = replacement
      }
    } else if (action === 'assign') {
      if (typeof task !== 'string' || !Object.hasOwn(modelTasks, task)) invalid('无效任务')
      if (!selection || !this.identity(selection)) invalid('请选择已连接的可用模型')
      config.assignments[task as Task] = selection
    } else invalid('操作无效')
    this.write(config)
  }
  async save(input: Record<string, unknown>, initialize = false) {
    const config = this.editable(input.revision, initialize)
    const selected =
      initialize && input.selection === undefined ? config.assignments.conversation : input.selection
    if (!validSelection(selected)) invalid('请检查具体模型 ID 和思考强度')
    const previous = config.catalog.findIndex((item) => modelKey(item) === input.previousKey)
    if (!initialize) {
      if (input.task !== undefined) invalid('保存模型时不能更改场景')
      if (input.previousKey !== undefined && previous < 0) invalid('找不到该模型')
      if (previous >= 0 && config.catalog[previous].provider !== selected.provider)
        invalid('更换服务请添加新模型')
      if (config.catalog.some((item, i) => i !== previous && modelKey(item) === modelKey(selected)))
        invalid('该模型和思考强度已添加')
    }
    if (
      input.apiKey !== undefined &&
      (selected.provider === 'chatgpt' ||
        typeof input.apiKey !== 'string' ||
        !/^[!-~]{12,512}$/.test(input.apiKey))
    )
      invalid('API Key 格式无效')
    if (input.callback && selected.provider !== 'chatgpt') invalid('授权方式不匹配')
    this.busy = true
    try {
      const before = this.identity(selected)
      const key = input.apiKey as string | undefined
      const target = this.resolve(selected, config, key)
      const verify = async (accessToken?: string) => {
        const { result } = await responsesJson(
          {
            ...responseOptions(target),
            ...(accessToken ? { accessToken } : {}),
            timeoutMs: 30000,
            requestBody: {
              instructions: '连接测试，只返回 ok 为 true。',
              input: [{ role: 'user', content: '检查 Silk 连接' }],
              reasoning: { effort: selected.effort },
            },
          },
          {
            type: 'object',
            properties: { ok: { type: 'boolean' } },
            required: ['ok'],
            additionalProperties: false,
          },
        )
        if (
          (result as { ok?: unknown })?.ok !== true ||
          this.read().revision !== config.revision ||
          before !== this.identity(selected)
        )
          throw new ChatGPTResponseError('MODEL_CHECK', '模型未通过连接测试或配置已变更，请重试')
      }
      if (input.callback) {
        const auth = this.oauth
        if (
          !auth ||
          auth.id !== input.id ||
          typeof input.callback !== 'string' ||
          input.callback.length > 8192
        )
          invalid('请重新发起 ChatGPT 授权')
        const url = URL.parse(input.callback)
        if (!url || !auth.flow.accepts(url)) invalid('回调地址不匹配或已过期，请重新授权')
        this.oauth = undefined
        await auth.flow.finish(url, verify)
      } else {
        if (!key && !before) invalid('请先连接模型服务或重新绑定凭据')
        await verify()
      }
      if (key && selected.provider !== 'chatgpt')
        config[selected.provider] = sealKey(key, binding(selected.provider), this.env)
      if (initialize) {
        config.assignments = Object.fromEntries(taskIds.map((id) => [id, selected])) as Assignments
        config.catalog = [selected]
      } else if (previous < 0) config.catalog.push(selected)
      else {
        for (const id of assignedTasks(config.assignments, modelKey(config.catalog[previous])))
          config.assignments[id] = selected
        config.catalog[previous] = selected
      }
      this.write(config)
    } finally {
      this.busy = false
    }
  }
}

export function installModelSettings(app: Hono, models: ModelSettings, wake: () => void) {
  const route = '/api/ai/models'
  app.use(route, bodyLimit({ maxSize: 16384 }))
  app.get(route, (c) => {
    c.header('Cache-Control', 'no-store')
    return c.json(models.view())
  })
  app.post(route, async (c) => {
    c.header('Cache-Control', 'no-store')
    const input = await c.req.json().catch(() => null)
    if (!input || typeof input !== 'object') return c.json({ error: '请求无效' }, 400)
    try {
      if (input.action === 'connect') return c.json(await models.connect())
      if (input.action === 'assign' || input.action === 'removeModel') models.change(input)
      else if (input.action === 'saveModel') await models.save(input)
      else invalid('操作无效')
      if (input.action !== 'removeModel' || Object.keys(input.replacements ?? {}).length) wake()
      return c.json(models.view())
    } catch (error) {
      return c.json({ error: modelMessage(error) }, 400)
    }
  })
}
