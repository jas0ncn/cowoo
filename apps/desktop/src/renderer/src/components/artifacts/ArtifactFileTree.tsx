import {
  THREAD_WORKSPACE_TREE_PREFIX,
  type Agent,
  type ArtifactFileTreeNode,
  type ThreadArtifact
} from '@cowoo/shared'
import { ChevronRight, Folder } from 'lucide-react'
import { useState, type MouseEvent } from 'react'
import { useTranslation } from 'react-i18next'
import { FoldContent } from '@/components/ui/fold-content'
import { cn } from '@/lib/class-names'
import { ArtifactCompactRow } from './ArtifactCompactRow'
import type { ArtifactActorLabel } from './artifact-labels'

interface TreeInteractionProps {
  agents: readonly Agent[]
  activePath?: string | null
  archived: boolean
  selecting: boolean
  selected: ReadonlySet<string>
  actorLabel: ArtifactActorLabel
  onOpen(artifact: ThreadArtifact, event: MouseEvent, pin: boolean): void
  onDismiss(artifact: ThreadArtifact): void
  onReference(artifacts: readonly ThreadArtifact[], ask: boolean): void
}

export function ArtifactFileTree({
  nodes,
  ...interaction
}: { nodes: readonly ArtifactFileTreeNode[] } & TreeInteractionProps) {
  const [collapsed, setCollapsed] = useState<ReadonlySet<string>>(() => new Set())

  function toggleFolder(path: string) {
    setCollapsed((current) => {
      const next = new Set(current)
      if (next.has(path)) next.delete(path)
      else next.add(path)
      return next
    })
  }

  return (
    <ArtifactFileTreeNodes
      nodes={nodes}
      collapsed={collapsed}
      onToggle={toggleFolder}
      {...interaction}
    />
  )
}

function ArtifactFileTreeNodes({
  nodes,
  collapsed,
  onToggle,
  agents,
  activePath,
  archived,
  selecting,
  selected,
  actorLabel,
  onOpen,
  onDismiss,
  onReference
}: {
  nodes: readonly ArtifactFileTreeNode[]
  collapsed: ReadonlySet<string>
  onToggle(path: string): void
} & TreeInteractionProps) {
  const { t } = useTranslation()

  return (
    <ul>
      {nodes.map((node) => {
        if (node.kind === 'file') {
          const { artifact } = node
          return (
            <li key={artifact.id}>
              <ArtifactCompactRow
                artifact={artifact}
                agents={agents}
                showActor
                actorLabel={actorLabel}
                active={activePath === artifact.logicalPath}
                selecting={selecting}
                selected={selected.has(artifact.id)}
                archived={archived}
                onOpen={(event, pin) => onOpen(artifact, event, pin)}
                onDismiss={() => onDismiss(artifact)}
                onReference={(ask) => onReference([artifact], ask)}
              />
            </li>
          )
        }

        const open = !collapsed.has(node.path)
        const label = node.segments
          .map((segment) =>
            segment === THREAD_WORKSPACE_TREE_PREFIX ? t('files.threadWorkspace') : segment
          )
          .join('/')

        return (
          <li key={node.path}>
            <button
              type="button"
              aria-expanded={open}
              data-artifact-tree-folder={node.path}
              title={label}
              className="grid h-7 w-full grid-cols-[0.75rem_0.875rem_minmax(0,1fr)] items-center gap-1 rounded-md px-1.5 text-left text-xs transition-colors hover:bg-accent/70"
              onClick={() => onToggle(node.path)}
            >
              <ChevronRight
                className={cn(
                  'size-3 shrink-0 text-muted-foreground motion-safe:transition-transform',
                  open && 'rotate-90'
                )}
              />
              <Folder className="size-3.5 shrink-0 text-muted-foreground" />
              <span className="truncate">{label}</span>
            </button>
            <FoldContent open={open}>
              <div className="ml-2 border-l border-border/80 pl-1.5">
                <ArtifactFileTreeNodes
                  nodes={node.children}
                  collapsed={collapsed}
                  onToggle={onToggle}
                  agents={agents}
                  activePath={activePath}
                  archived={archived}
                  selecting={selecting}
                  selected={selected}
                  actorLabel={actorLabel}
                  onOpen={onOpen}
                  onDismiss={onDismiss}
                  onReference={onReference}
                />
              </div>
            </FoldContent>
          </li>
        )
      })}
    </ul>
  )
}
