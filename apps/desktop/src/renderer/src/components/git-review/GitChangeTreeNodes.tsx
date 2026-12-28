import { FoldContent } from '@/components/ui/fold-content'
import type { GitStatusFile } from '@cowoo/shared'
import { ChevronRight, CornerDownLeft, Folder, MessageSquare } from 'lucide-react'
import { Fragment, memo, useMemo, useState } from 'react'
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
}

export const GitChangeTreeNodes = memo(function GitChangeTreeNodes({
  nodes,
  ...handlers
}: TreeNodesProps) {
  return (
    <ul className="space-y-0.5">
      {nodes.map((node) =>
        node.kind === 'folder' ? (
          <FolderRow key={node.id} node={node} {...handlers} />
        ) : (
          <GitChangeFileRow
            key={node.id}
            file={node.file}
            name={node.name}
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
    <ul className="space-y-0.5">
      {files.map((file) => (
        <GitChangeFileRow
          key={`${file.section}:${file.path}`}
          file={file}
          name={file.path.split('/').pop() ?? file.path}
          showParent
          {...handlers}
        />
      ))}
    </ul>
  )
})

const FolderRow = memo(function FolderRow({
  node,
  ...handlers
}: GitChangeRowHandlers & {
  readonly node: GitChangeFolderNode
}) {
  const { t } = useTranslation()
  const [expanded, setExpanded] = useState(true)
  const folderFiles = useMemo(() => collectFolderFiles(node), [node])
  const folderRowKeys = useMemo(
    () => folderFiles.map((f) => `${handlers.repoId}:${f.section}:${f.path}`).join('\n'),
    [folderFiles, handlers.repoId]
  )
  const allSelected =
    folderFiles.length > 0 &&
    folderFiles.every((f) => handlers.selectedFileKeys?.has(`${f.section}:${f.path}`) === true)

  return (
    <li>
      <div
        role="button"
        tabIndex={0}
        data-change-row-kind="folder"
        data-change-row-keys={folderRowKeys}
        aria-expanded={expanded}
        aria-selected={allSelected || undefined}
        title={node.path}
        onMouseDown={(e) => {
          if (e.shiftKey) e.preventDefault()
        }}
        onClick={(e) => {
          if (e.shiftKey) {
            handlers.onSelectFolder?.(folderFiles, 'range')
            return
          }
          if (e.metaKey || e.ctrlKey || handlers.hasMultiSelection) {
            handlers.onSelectFolder?.(folderFiles, 'toggle')
            return
          }
          setExpanded((prev) => !prev)
        }}
        onKeyDown={(e) => {
          if (e.key === 'Enter' || e.key === ' ') {
            e.preventDefault()
            setExpanded((prev) => !prev)
          }
        }}
        className={cn(
          'group flex h-7 w-full items-center justify-between gap-1 rounded-md px-1.5 text-left text-xs text-foreground outline-none transition-colors focus-visible:ring-1 focus-visible:ring-ring',
          allSelected ? 'bg-brand-soft/65 font-medium' : 'hover:bg-accent/70'
        )}
      >
        <span className="flex min-w-0 items-center gap-1">
          <button
            type="button"
            aria-label={expanded ? t('common.collapse', 'Collapse') : t('common.expand', 'Expand')}
            onClick={(e) => {
              e.stopPropagation()
              setExpanded((prev) => !prev)
            }}
            className="inline-flex size-3.5 shrink-0 items-center justify-center rounded text-muted-foreground hover:text-foreground"
          >
            <ChevronRight
              className={cn(
                'size-3 shrink-0 text-muted-foreground motion-safe:transition-transform',
                expanded && 'rotate-90'
              )}
            />
          </button>
          <Folder className="size-3.5 shrink-0 text-muted-foreground" />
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
                  handlers.onQuoteFolder?.(node.path, folderFiles)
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
                  handlers.onAskFolder?.(node.path, folderFiles)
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
      <FoldContent open={expanded}>
        <div className="ml-2 border-l border-border/80 pl-1.5">
          <GitChangeTreeNodes nodes={node.children} {...handlers} />
        </div>
      </FoldContent>
    </li>
  )
})
