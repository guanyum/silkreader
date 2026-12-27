export const services = {
  chatgpt: { label: 'ChatGPT 订阅', model: 'gpt-6-luna', efforts: ['low'] },
  openai: { label: 'OpenAI 官方 API', model: 'gpt-6-luna', efforts: ['none', 'low', 'medium', 'high', 'xhigh', 'max'] },
  deepseek: { label: 'DeepSeek 官方', model: 'deepseek-flash', efforts: ['none', 'low', 'high', 'max'] },
} as const

export const modelTasks = {
  category: '帖子分类',
  score: '帖子评分',
  translation: '帖子翻译',
  article: '网页翻译',
  conversation: 'AI 对话',
} as const
export type Service = keyof typeof services
export type Task = keyof typeof modelTasks
export type Effort = (typeof services)[Service]['efforts'][number]
export type Selection = { provider: Service; model: string; effort: Effort }
export type Assignments = Record<Task, Selection>
export const taskIds = Object.keys(modelTasks) as Task[]
export type ModelSettingsView = {
  revision: string
  assignments: Assignments
  catalog: Selection[]
  connections: Record<Service, { configured: boolean; lastFour?: string; locked?: boolean }>
}

// The same model at two effort levels is two different choices in the picker.
export function modelKey({ provider, model, effort }: Selection) {
  return `${provider}:${model}:${effort}`
}

export function assignedTasks(assignments: Assignments, key: string) {
  return taskIds.filter((task) => modelKey(assignments[task]) === key)
}

export function initialSelection(provider: Service): Selection {
  return { provider, model: services[provider].model, effort: 'low' }
}

export function isService(value: unknown): value is Service {
  return typeof value === 'string' && Object.hasOwn(services, value)
}

export function effortsFor(provider: Service, model: string): readonly Effort[] {
  if (provider === 'openai' && /^gpt-(?:6\.2-sol|6\.3-astra)(?:-|$)/i.test(model.trim()))
    return services.openai.efforts.filter(effort => effort !== 'none')
  return services[provider].efforts
}

export function validSelection(value: unknown): value is Selection {
  if (!value || typeof value !== 'object') return false
  const { provider, model, effort } = value as Selection
  return (
    Object.keys(value).every((key) => ['provider', 'model', 'effort'].includes(key)) &&
    isService(provider) &&
    typeof model === 'string' &&
    /^[A-Za-z0-9][A-Za-z0-9_.-]{0,99}$/.test(model) &&
    !/^(?:sk-|deepseek-(?:v4-)?flash-(?:low|high|max|none)$)/i.test(model) &&
    effortsFor(provider, model).includes(effort)
  )
}
