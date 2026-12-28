import type { DiffQuoteReference } from '@cowoo/shared'
import type { EditorView } from '@codemirror/view'
import { BookMarked, FileDiff, Folder, X } from 'lucide-react'
import { memo, useEffect, type RefObject } from 'react'
import { useTranslation } from 'react-i18next'
import { EMPTY_DIFF_REFS, useComposerDiffRefsStore } from '@/state/composer-diff-refs'
import { useUiShellStore } from '@/state/ui-shell-store'

function RefScopeIcon({ scope }: { readonly scope: DiffQuoteReference['scope'] }) {
  if (scope === 'repo') return <BookMarked className="size-3 shrink-0" />
  if (scope === 'folder') return <Folder className="size-3 shrink-0" />
  return <FileDiff className="size-3 shrink-0" />
}

export const ComposerDiffRefStrip = memo(function ComposerDiffRefStrip({
  projectId,
  threadId,
  draftKey,
  editor,
  hidden
}: {
  readonly projectId: string
  readonly threadId: string
  readonly draftKey: string
  readonly editor: RefObject<EditorView | null>
  readonly hidden: boolean
}) {
  const { t } = useTranslation()
  const refs = useComposerDiffRefsStore((s) => s.refsByDraft[draftKey] ?? EMPTY_DIFF_REFS)
  const focusTarget = useComposerDiffRefsStore((s) => s.focusTarget)

  useEffect(() => {
    if (focusTarget?.draftKey === draftKey) editor.current?.focus()
  }, [focusTarget, draftKey, editor])

  if (hidden || refs.length === 0) return null

  return (
    <div className="mb-2 flex max-h-24 flex-wrap items-center gap-1.5 overflow-y-auto px-0.5">
      {refs.map((ref) => {
        const scope = ref.scope ?? 'line'
        const name =
          scope === 'commit'
            ? `${ref.repoName}@${ref.commitShortSha ?? ''}`
            : scope === 'line' || scope === 'file'
              ? (ref.label ?? ref.path.split('/').pop() ?? ref.path)
              : (ref.label ?? ref.repoName)
        const shaSuffix = scope !== 'commit' && ref.commitShortSha ? `@${ref.commitShortSha}` : ''
        const meta =
          scope === 'line'
            ? ref.startLine === ref.endLine
              ? `L${ref.startLine}`
              : `L${ref.startLine}-${ref.endLine}`
            : scope === 'file'
              ? t('diff.wholeFile', 'Whole file')
              : t('diff.fileCount', {
                  count: ref.fileCount ?? ref.filePaths?.length ?? 1,
                  defaultValue: '{{count}} files'
                })
        return (
          <div
            key={ref.id}
            className="inline-flex max-w-full items-center gap-1 rounded-md border border-brand/35 bg-brand-soft px-2 py-0.5 text-[11px] text-brand-text"
          >
            <button
              type="button"
              title={`${ref.repoName}${ref.commitShortSha ? `@${ref.commitShortSha}` : ''}/${ref.path} ${meta}`}
              onClick={() => {
                useUiShellStore.getState().openTool({
                  kind: 'git-diff',
                  projectId,
                  threadId: ref.originThreadId ?? threadId,
                  repoId: ref.repoId,
                  repoName: ref.repoName,
                  path: ref.path,
                  section: ref.section,
                  ...(ref.commitSha
                    ? {
                        commitSha: ref.commitSha,
                        commitShortSha: ref.commitShortSha,
                        commitSubject: ref.commitSubject
                      }
                    : {})
                })
              }}
              className="inline-flex min-w-0 items-center gap-1 font-mono hover:underline"
            >
              <RefScopeIcon scope={scope} />
              <span className="truncate">
                {name}
                {shaSuffix}
              </span>
              <span className="shrink-0 font-sans text-[10.5px] opacity-85">{meta}</span>
              {ref.additions > 0 && (
                <span className="shrink-0 text-emerald-600 dark:text-emerald-400">
                  +{ref.additions}
                </span>
              )}
              {ref.deletions > 0 && (
                <span className="shrink-0 text-rose-600 dark:text-rose-400">-{ref.deletions}</span>
              )}
            </button>
            <button
              type="button"
              aria-label={t('diff.removeRef', 'Remove diff reference')}
              onClick={() => useComposerDiffRefsStore.getState().removeDiffRefs(draftKey, [ref.id])}
              className="ml-0.5 inline-flex size-4 shrink-0 items-center justify-center rounded hover:bg-background/60"
            >
              <X className="size-3" />
            </button>
          </div>
        )
      })}
    </div>
  )
})
