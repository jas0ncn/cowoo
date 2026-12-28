import type { DiffQuoteReference } from '@cowoo/shared'
import { ArrowUpRight, BookMarked, ChevronDown, ChevronRight, FileDiff, Folder } from 'lucide-react'
import { memo, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { cn } from '@/lib/class-names'
import { useUiShellStore } from '@/state/ui-shell-store'

const PREVIEW_LINE_LIMIT = 4

export const MessageDiffRefCards = memo(function MessageDiffRefCards({
  projectId,
  threadId,
  refs
}: {
  readonly projectId: string
  readonly threadId: string
  readonly refs: readonly DiffQuoteReference[]
}) {
  if (refs.length === 0) return null
  const collapseByDefault = refs.length > 1
  return (
    <div className="space-y-1.5">
      {refs.map((ref) => (
        <DiffQuoteCard
          key={ref.id}
          projectId={projectId}
          threadId={threadId}
          diffRef={ref}
          collapseByDefault={collapseByDefault}
        />
      ))}
    </div>
  )
})

function CardScopeIcon({ scope }: { readonly scope: DiffQuoteReference['scope'] }) {
  if (scope === 'repo') return <BookMarked className="size-3 shrink-0 text-muted-foreground" />
  if (scope === 'folder') return <Folder className="size-3 shrink-0 text-muted-foreground" />
  return <FileDiff className="size-3 shrink-0 text-muted-foreground" />
}

function DiffQuoteCard({
  projectId,
  threadId,
  diffRef,
  collapseByDefault
}: {
  readonly projectId: string
  readonly threadId: string
  readonly diffRef: DiffQuoteReference
  readonly collapseByDefault: boolean
}) {
  const { t } = useTranslation()
  const scope = diffRef.scope ?? 'line'
  const isGroup = scope === 'folder' || scope === 'repo' || scope === 'agent' || scope === 'commit'
  const isFileOrGroup = isGroup || scope === 'file'
  const [expanded, setExpanded] = useState(!collapseByDefault && scope === 'line')

  const rawLines =
    isGroup && diffRef.filePaths?.length
      ? diffRef.filePaths
      : diffRef.snippet.split('\n').filter((line, idx, arr) => idx < arr.length - 1 || line)
  const expandable = rawLines.length > 0 && (isFileOrGroup || rawLines.length > PREVIEW_LINE_LIMIT)
  const visibleLines = expanded
    ? rawLines
    : scope === 'line' && !collapseByDefault
      ? rawLines.slice(0, PREVIEW_LINE_LIMIT)
      : []

  const title =
    scope === 'commit'
      ? `${diffRef.repoName}@${diffRef.commitShortSha ?? ''} ${diffRef.commitSubject ?? ''}`.trim()
      : scope === 'line' || scope === 'file'
        ? `${diffRef.label ?? diffRef.path.split('/').pop() ?? diffRef.path}${diffRef.commitShortSha ? ` @${diffRef.commitShortSha}` : ''}`
        : (diffRef.label ?? diffRef.repoName)
  const meta =
    scope === 'line'
      ? diffRef.startLine === diffRef.endLine
        ? `L${diffRef.startLine}`
        : `L${diffRef.startLine}-${diffRef.endLine}`
      : scope === 'file'
        ? t('diff.wholeFile', 'Whole file')
        : t('diff.fileCount', {
            count: diffRef.fileCount ?? diffRef.filePaths?.length ?? 1,
            defaultValue: '{{count}} files'
          })

  return (
    <div className="overflow-hidden rounded-lg border border-border/80 bg-background/85 text-xs">
      <div
        className={cn(
          'flex items-center justify-between gap-2 bg-muted/60 px-2.5 py-1',
          visibleLines.length > 0 && 'border-b border-border/70'
        )}
      >
        <button
          type="button"
          onClick={() => expandable && setExpanded((prev) => !prev)}
          className="flex min-w-0 items-center gap-1.5 font-mono text-[11px] text-foreground"
        >
          {expandable ? (
            expanded ? (
              <ChevronDown className="size-3 shrink-0 text-muted-foreground" />
            ) : (
              <ChevronRight className="size-3 shrink-0 text-muted-foreground" />
            )
          ) : null}
          <CardScopeIcon scope={scope} />
          <span className="truncate" title={`${diffRef.repoName}/${diffRef.path}`}>
            {title}
          </span>
          <span className="shrink-0 font-sans text-[10.5px] text-muted-foreground">{meta}</span>
        </button>
        <div className="flex shrink-0 items-center gap-1.5 font-mono text-[10.5px]">
          {diffRef.additions > 0 && (
            <span className="text-emerald-600 dark:text-emerald-400">+{diffRef.additions}</span>
          )}
          {diffRef.deletions > 0 && (
            <span className="text-rose-600 dark:text-rose-400">-{diffRef.deletions}</span>
          )}
          <button
            type="button"
            onClick={() => {
              useUiShellStore.getState().openTool({
                kind: 'git-diff',
                projectId,
                threadId: diffRef.originThreadId ?? threadId,
                repoId: diffRef.repoId,
                repoName: diffRef.repoName,
                path: diffRef.path,
                section: diffRef.section,
                ...(diffRef.commitSha
                  ? {
                      commitSha: diffRef.commitSha,
                      commitShortSha: diffRef.commitShortSha,
                      commitSubject: diffRef.commitSubject
                    }
                  : {})
              })
            }}
            className="inline-flex items-center gap-0.5 font-sans text-[11px] font-medium text-brand-text hover:underline"
          >
            <span>{t('diff.jumpToDiff', 'Locate')}</span>
            <ArrowUpRight className="size-3" />
          </button>
        </div>
      </div>

      {visibleLines.length > 0 && (
        <div className="max-h-48 overflow-auto py-1 font-mono text-[11px] leading-[1.5]">
          {visibleLines.map((line, idx) => (
            <div
              key={idx}
              className={cn(
                'whitespace-pre px-2.5',
                !isGroup &&
                  line.startsWith('+') &&
                  'bg-emerald-500/10 text-emerald-900 dark:text-emerald-200',
                !isGroup &&
                  line.startsWith('-') &&
                  'bg-rose-500/10 text-rose-900 dark:text-rose-200',
                (isGroup || (!line.startsWith('+') && !line.startsWith('-'))) &&
                  'text-muted-foreground'
              )}
            >
              {line || ' '}
            </div>
          ))}
        </div>
      )}
    </div>
  )
}
