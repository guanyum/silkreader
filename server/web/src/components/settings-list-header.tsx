import { Plus } from 'lucide-react'
import type { ComponentType, ReactNode } from 'react'

type HeaderProps = {
  icon: ComponentType<{ className?: string }>
  title: ReactNode
  titleId?: string
} & (
  | { action: string; secondaryAction?: ReactNode; disabled?: boolean; onAdd: () => void }
  | { status?: ReactNode }
)

export function SettingsListHeader({ icon: Icon, title, titleId, ...trailing }: HeaderProps) {
  const canAdd = 'action' in trailing
  return (
    <div className={`flex flex-wrap items-center justify-between gap-2 ${canAdd ? 'mb-3' : 'mb-2'}`}>
      <h2 id={titleId} className="flex min-w-0 max-w-full items-center gap-2 [overflow-wrap:anywhere] text-base font-semibold">
        <Icon className="size-5 shrink-0" />
        {title}
      </h2>
      {canAdd && trailing.secondaryAction && <div className="ml-auto shrink-0 text-sm">{trailing.secondaryAction}</div>}
      {canAdd ? (
        <button
          type="button"
          className="ml-auto flex min-h-9 max-w-full [overflow-wrap:anywhere] items-center gap-1 rounded-[0.6rem] bg-primary px-3 py-2 text-sm font-semibold text-primary-foreground disabled:opacity-55"
          disabled={trailing.disabled}
          onClick={trailing.onAdd}
        >
          <Plus size={16} />
          {trailing.action}
        </button>
      ) : trailing.status}
    </div>
  )
}
