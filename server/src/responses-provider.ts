import type { Service, Selection } from '../shared/ai-models.ts'

// A target is a snapshot for one batch/turn. Credentials never enter its JSON representation.
export type ModelTarget = Selection & { file: string; credential?: () => string }
const openAIResponses = {
  url: 'https://api.openai.com/v1/responses',
  compaction: true,
  searchTools: (_model: string) => [{ type: 'web_search', external_web_access: true }],
  store: false,
}
export const responseProviders = {
  chatgpt: { ...openAIResponses, label: 'ChatGPT' },
  openai: { ...openAIResponses, label: 'OpenAI' },
  deepseek: {
    label: 'DeepSeek',
    url: 'https://api.deepseek.com/responses',
    compaction: false,
    searchTools: (model: string) =>
      /^deepseek-(?:v\d+(?:\.\d+)?-)?pro(?:-|$)/i.test(model)
        ? [{ type: 'web_search' }]
        : [{ type: 'deepseek_web_search' }, { type: 'deepseek_read_url' }],
  },
} satisfies Record<Service, unknown>

export function responseOptions(target: ModelTarget) {
  return {
    file: target.file,
    provider: target.provider,
    model: target.model,
    accessToken: target.credential?.(),
  }
}
