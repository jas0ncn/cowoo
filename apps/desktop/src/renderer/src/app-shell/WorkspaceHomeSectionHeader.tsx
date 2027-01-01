import type { ReactNode } from 'react'

export const WORKSPACE_HOME_GROUP_PANEL_CLASS =
  'flex flex-col gap-0.5 rounded-xl border border-border/75 bg-muted/40 p-1'

interface WorkspaceHomeSectionHeaderProps {
  readonly title: string
  readonly count?: number
  readonly action?: ReactNode
}

export function WorkspaceHomeSectionHeader({
  title,
  count,
  action
}: WorkspaceHomeSectionHeaderProps) {
  return (
    <div className="mb-2 flex min-h-6 items-center justify-between gap-2">
      <div className="flex min-w-0 items-center gap-1.5">
        <h2 className="truncate text-xs font-medium text-muted-foreground">{title}</h2>
        {count != null && count > 0 && (
          <span className="shrink-0 text-[11px] leading-none font-medium tabular-nums text-muted-foreground/75">
            {count}
          </span>
        )}
      </div>
      {action}
    </div>
  )
}
