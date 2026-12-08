import type { ExternalSessionProjectGroupKind } from '@cowoo/shared'
import { Folder, FolderGit2, FolderKanban, Inbox } from 'lucide-react'
import { cn } from '@/lib/class-names'

const TIER_ICONS = {
  cowoo_project: FolderKanban,
  git_repo: FolderGit2,
  directory: Folder,
  ungrouped: Inbox
} as const

const TIER_CLASS = {
  cowoo_project: 'text-brand-text',
  git_repo: 'text-muted-foreground',
  directory: 'text-muted-foreground/80',
  ungrouped: 'text-muted-foreground/70'
} as const

export function ExternalGroupTierIcon({
  kind,
  pathMissing = false,
  className
}: {
  readonly kind: ExternalSessionProjectGroupKind
  readonly pathMissing?: boolean
  readonly className?: string
}) {
  const Icon = TIER_ICONS[kind]
  return (
    <Icon
      aria-hidden="true"
      className={cn(
        'shrink-0',
        TIER_CLASS[kind],
        pathMissing && kind === 'directory' && 'opacity-60',
        className
      )}
    />
  )
}
