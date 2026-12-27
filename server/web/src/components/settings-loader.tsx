import { lazy, Suspense, type ComponentProps, type ReactNode } from 'react'
import { t } from '../i18n'
import { Button } from './ui/button'

type Settings = typeof import('./settings-entry')
type Props = { children: (settings: Settings) => ReactNode }

// A release can replace the chunk while an old timeline is still open.
// Reload the document on explicit retry to obtain the current asset URLs.
function LoadFailure() {
  return (
    <div role="alert" className="grid justify-items-center gap-3 px-6 py-12 text-center text-sm">
      {t('暂时无法读取设置，请重新读取。')}
      <Button variant="outline" onClick={() => window.location.reload()}>{t('重新加载')}</Button>
    </div>
  )
}

const Content = lazy<(props: Props) => ReactNode>(() => import('./settings-entry').then(
  settings => ({ default: ({ children }: Props) => children(settings) }),
  () => ({ default: LoadFailure }),
))

export function SettingsContent({ children }: Props) {
  return (
    <Suspense fallback={<p role="status" className="py-12 text-center text-sm text-muted-foreground">{t('正在读取设置…')}</p>}>
      <Content>{children}</Content>
    </Suspense>
  )
}

export function SettingsPanel(props: ComponentProps<Settings['SettingsPanel']>) {
  return <SettingsContent>{({ SettingsPanel: Panel }) => <Panel {...props} />}</SettingsContent>
}
