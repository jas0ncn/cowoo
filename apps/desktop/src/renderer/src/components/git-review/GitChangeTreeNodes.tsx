import type { GitStatusFile } from '@cowoo/shared'
import { ChevronRight, CornerDownLeft, MessageSquare } from 'lucide-react'
import { Fragment, memo, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { cn } from '@/lib/class-names'
import {
  collectFolderFiles,
  gitStatusDotClass,
  type GitChangeFolderNode,
  type GitChangeTreeNode
} from './git-change-tree'
import { GitChangeFileRow, type GitChangeRowHandlers } from './GitChangeFileRow'

interface TreeNodesProps extends GitChangeRowHandlers {
  readonly nodes: readonly GitChangeTreeNode[]
  readonly depth: number
}

export const GitChangeTreeNodes = memo(function GitChangeTreeNodes({
  nodes,
  depth,
  ...handlers
}: TreeNodesProps) {
  return (
    <ul className="space-y-px">
      {nodes.map((node) =>
        node.kind === 'folder' ? (
          <FolderRow key={node.id} node={node} depth={depth} {...handlers} />
        ) : (
          <GitChangeFileRow
            key={node.id}
            file={node.file}
            name={node.name}
            depth={depth}
            showParent={false}
            {...handlers}
          />
        )
      )}
    </ul>
  )
})

export const GitChangeFlatList = memo(function GitChangeFlatList({
  files,
  ...handlers
}: GitChangeRowHandlers & { readonly files: readonly GitStatusFile[] }) {
  return (
    <ul className="space-y-px">
      {files.map((file) => (
        <GitChangeFileRow
          key={`${file.section}:${file.path}`}
          file={file}
          name={file.path.split('/').pop() ?? file.path}
          depth={0}
          showParent
          {...handlers}
        />
      ))}
    </ul>
  )
})

const FolderRow = memo(function FolderRow({
  node,
  depth,
  ...handlers
}: GitChangeRowHandlers & {
  readonly node: GitChangeFolderNode
  readonly depth: number
}) {
  const { t } = useTranslation()
  const [expanded, setExpanded] = useState(true)

  return (
    <li>
      <div
        role="button"
        tabIndex={0}
        aria-expanded={expanded}
        title={node.path}
        style={{ paddingLeft: `${depth * 11 + 6}px` }}
        onClick={() => setExpanded((prev) => !prev)}
        onKeyDown={(e) => {
          if (e.key === 'Enter' || e.key === ' ') {
            e.preventDefault()
            setExpanded((prev) => !prev)
          }
        }}
        className="group flex h-[22px] w-full items-center justify-between gap-1 rounded-sm pr-1 text-left text-[12px] text-foreground outline-none hover:bg-accent focus-visible:ring-1 focus-visible:ring-ring"
      >
        <span className="flex min-w-0 items-center gap-1">
          <ChevronRight
            className={cn(
              'size-3 shrink-0 text-muted-foreground transition-transform',
              expanded && 'rotate-90'
            )}
          />
          <span className="truncate">
            {node.segments.map((seg, idx) => (
              <Fragment key={`${seg}-${idx}`}>
                {idx > 0 && <span className="mx-0.5 text-muted-foreground/50">/</span>}
                <span>{seg}</span>
              </Fragment>
            ))}
          </span>
        </span>
        <span className="flex shrink-0 items-center gap-0.5">
          <span className="hidden items-center gap-0.5 group-hover:inline-flex group-focus-within:inline-flex">
            {handlers.onQuoteFolder && (
              <button
                type="button"
                title={t('diff.quoteFolder', 'Add folder changes to composer')}
                aria-label={t('diff.quoteFolder', 'Add folder changes to composer')}
                onClick={(e) => {
                  e.stopPropagation()
                  handlers.onQuoteFolder?.(node.path, collectFolderFiles(node))
                }}
                className="inline-flex size-4 items-center justify-center rounded text-muted-foreground hover:bg-background hover:text-foreground"
              >
                <CornerDownLeft className="size-3" />
              </button>
            )}
            {handlers.onAskFolder && (
              <button
                type="button"
                title={t('diff.askFolder', 'Ask about folder changes')}
                aria-label={t('diff.askFolder', 'Ask about folder changes')}
                onClick={(e) => {
                  e.stopPropagation()
                  handlers.onAskFolder?.(node.path, collectFolderFiles(node))
                }}
                className="inline-flex size-4 items-center justify-center rounded text-muted-foreground hover:bg-background hover:text-foreground"
              >
                <MessageSquare className="size-3" />
              </button>
            )}
          </span>
          <span
            className={cn('mx-1 size-1.5 shrink-0 rounded-full', gitStatusDotClass(node.status))}
          />
        </span>
      </div>
      {expanded && <GitChangeTreeNodes nodes={node.children} depth={depth + 1} {...handlers} />}
    </li>
  )
})
