import type { GitChangeSection, GitDiffLineAttribution } from '@cowoo/shared'
import { Check } from 'lucide-react'
import { memo, useEffect, useRef, type RefObject } from 'react'
import { useTranslation } from 'react-i18next'
import { cn } from '@/lib/class-names'
import { useGitReviewAskStore } from '@/state/git-review-ask-store'
import type { DiffHunk } from './diff-patch-parser'
import { DiffSelectionPopover } from './DiffSelectionPopover'
import { GitDiffFloatingBar } from './GitDiffFloatingBar'
import { GitDiffHunkBlock } from './GitDiffHunkBlock'
import { GitDiffInlineAskCard } from './GitDiffInlineAskCard'
import { useDiffLineSelection } from './use-diff-line-selection'

interface GitDiffCodeViewProps {
  readonly active: boolean
  readonly projectId: string
  readonly threadId: string
  readonly repoId: string
  readonly repoName: string
  readonly path: string
  readonly section: GitChangeSection
  readonly hunks: readonly DiffHunk[]
  readonly lineAttributions: readonly GitDiffLineAttribution[] | undefined
  readonly mode: 'inline' | 'split'
  readonly hunkRefs: RefObject<(HTMLDivElement | null)[]>
  onJumpToLine(line: number): void
  onQuoteFile(): void
  onAskFile(): void
}

export const GitDiffCodeView = memo(function GitDiffCodeView({
  active,
  projectId,
  threadId,
  repoId,
  repoName,
  path,
  section,
  hunks,
  lineAttributions,
  mode,
  hunkRefs,
  onJumpToLine,
  onQuoteFile,
  onAskFile
}: GitDiffCodeViewProps) {
  const { t } = useTranslation()
  const viewport = useRef<HTMLDivElement>(null)
  const sel = useDiffLineSelection({
    projectId,
    threadId,
    repoId,
    repoName,
    path,
    section,
    hunks,
    lineAttributions
  })

  // Close scope-level Ask card once the user starts selecting specific diff lines.
  useEffect(() => {
    if (sel.selection) useGitReviewAskStore.getState().closeScopeAsk()
  }, [sel.selection])

  // When no diff lines are selected on the active Diff tab, ⌘K / ⌘L operate on the whole file.
  useEffect(() => {
    if (!active || sel.selection) return
    const onKeyDown = (event: KeyboardEvent) => {
      if (!(event.metaKey || event.ctrlKey)) return
      const target = event.target as HTMLElement | null
      if (
        target?.tagName === 'INPUT' ||
        target?.tagName === 'TEXTAREA' ||
        target?.isContentEditable
      ) {
        return
      }
      const key = event.key.toLowerCase()
      if (key === 'k') {
        event.preventDefault()
        onAskFile()
      } else if (key === 'l') {
        event.preventDefault()
        onQuoteFile()
      }
    }
    window.addEventListener('keydown', onKeyDown)
    return () => window.removeEventListener('keydown', onKeyDown)
  }, [active, sel.selection, onAskFile, onQuoteFile])

  const fileName = path.split('/').pop() ?? path
  const rangeLabel = sel.activeQuote
    ? sel.activeQuote.startLine === sel.activeQuote.endLine
      ? `L${sel.activeQuote.startLine}`
      : `L${sel.activeQuote.startLine}-${sel.activeQuote.endLine}`
    : ''
  const selectedLineCount = sel.selection
    ? Math.abs(sel.selection.endIdx - sel.selection.startIdx) + 1
    : 0
  const authorCount = sel.routingOptions.filter((o) => o.isAuthorMatch).length
  const hasSelectionDock = Boolean(sel.selection && sel.activeQuote)

  return (
    <div className="relative flex min-h-0 flex-1 flex-col overflow-hidden bg-background">
      {sel.addedToast && (
        <div className="pointer-events-none absolute top-2.5 right-3 z-20">
          <span className="inline-flex items-center gap-1 rounded-full border border-emerald-500/40 bg-popover/95 px-2.5 py-1 font-sans text-[11px] font-medium text-emerald-600 shadow-sm backdrop-blur-md dark:text-emerald-400">
            <Check className="size-3" />
            <span>
              {t('diff.addedToComposerToast', {
                target: sel.addedToast,
                defaultValue: 'Added to {{target}}'
              })}
            </span>
          </span>
        </div>
      )}

      <div
        ref={viewport}
        className={cn(
          'min-h-0 flex-1 overflow-auto font-mono text-[11.5px] leading-[1.55] outline-none',
          hasSelectionDock && (sel.inlineAskOpen ? 'pb-40' : 'pb-20')
        )}
      >
        {hunks.map((hunk, hunkIdx) => (
          <GitDiffHunkBlock
            key={`${hunk.index}-${hunk.header}`}
            projectId={projectId}
            hunkIdx={hunkIdx}
            hunk={hunk}
            lineAttributions={lineAttributions}
            mode={mode}
            selection={sel.selection?.hunkIndex === hunkIdx ? sel.selection : null}
            askedMarkers={sel.askedMarkers}
            setRef={(el) => {
              hunkRefs.current[hunkIdx] = el
            }}
            hunkLabel={t('diff.hunkProgress', {
              current: hunkIdx + 1,
              total: hunks.length,
              defaultValue: 'Hunk {{current}} / {{total}}'
            })}
            onJumpToLine={onJumpToLine}
            onLinePointerDown={sel.handleLinePointerDown}
            onLinePointerEnter={sel.handleLinePointerEnter}
            onTextSelectionMouseUp={sel.handleTextSelectionMouseUp}
          />
        ))}
      </div>

      {sel.selection && sel.activeQuote && (
        <DiffSelectionPopover
          viewport={viewport}
          selection={sel.selection}
          editing={sel.inlineAskOpen}
        >
          {!sel.inlineAskOpen ? (
            <GitDiffFloatingBar
              rangeLabel={rangeLabel}
              lineCount={selectedLineCount}
              primaryRoute={sel.activeOption}
              authorCount={authorCount}
              onOpenInlineAsk={() => sel.setInlineAskOpen(true)}
              onAddToComposer={sel.handleAddToComposer}
              onClear={sel.clearSelection}
            />
          ) : (
            <GitDiffInlineAskCard
              fileName={fileName}
              rangeLabel={rangeLabel}
              additions={sel.activeQuote.additions}
              deletions={sel.activeQuote.deletions}
              options={sel.routingOptions}
              selectedOptionKey={sel.activeOption?.key ?? ''}
              submitting={sel.submitting}
              onSelectOption={sel.setSelectedOptionKey}
              onCancel={sel.clearSelection}
              onSubmit={sel.handleSubmitInlineAsk}
            />
          )}
        </DiffSelectionPopover>
      )}
    </div>
  )
})
