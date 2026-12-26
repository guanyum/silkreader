import type { ModelSettingsView } from './ai-models.ts'
export type SetupStep = 1 | 2 | 3 | 4
export type SetupSource = {
  id: number
  name: string
  kind: string
  reason: string
  subscriptions: number
}
export type SetupCapture = {
  state: 'running' | 'failed' | 'success'
  checked: number
  inserted: number
  failed: number
  message: string
  runId?: number
}
export type SetupStatus = { languages?: import('./languages.ts').LanguageSettings } & (
  | { required: false }
  | {
      required: true
      step: SetupStep
      configured: boolean
      models?:ModelSettingsView
      model: string
      categories: string[]
      sources: SetupSource[]
      capture?: SetupCapture
    }
)
