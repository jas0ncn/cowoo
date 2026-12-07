import { Check } from 'lucide-react'
import { useEffect, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { useGitReviewAskStore } from '@/state/git-review-ask-store'
import { dispatchDiffInlineQuestion } from './diff-selection-dispatch'
import { GitDiffInlineAskCard, type AskCardFileTag } from './GitDiffInlineAskCard'

export function GitDiffScopeAskDock() {
  const { t } = useTranslation()
  const pendingAsk = useGitReviewAskStore((s) => s.pendingAsk)
  const addedToast = useGitReviewAskStore((s) => s.addedToast)
  const closeScopeAsk = useGitReviewAskStore((s) => s.closeScopeAsk)
  const [selectedKey, setSelectedKey] = useState('')
  const [submitting, setSubmitting] = useState(false)

  useEffect(() => {
    setSelectedKey(pendingAsk?.routingOptions[0]?.key ?? '')
  }, [pendingAsk])

  if (!pendingAsk && !addedToast) return null

  const activeOption =
    pendingAsk?.routingOptions.find((o) => o.key === selectedKey) ?? pendingAsk?.routingOptions[0]

  let fileName = ''
  let rangeLabel = ''
  let additions = 0
  let deletions = 0
  let fileTags: AskCardFileTag[] | undefined

  if (pendingAsk) {
    for (const q of pendingAsk.quotes) {
      additions += q.additions
      deletions += q.deletions
    }
    if (pendingAsk.quotes.length === 1) {
      const only = pendingAsk.quotes[0]!
      const scope = only.scope ?? 'file'
      if (scope === 'file') {
        fileName = only.label ?? only.path.split('/').pop() ?? only.path
        rangeLabel = t('diff.wholeFile', 'Whole file')
      } else {
        fileName = only.label ?? only.repoName
        const count = only.fileCount ?? only.filePaths?.length ?? 1
        rangeLabel = t('diff.fileCount', { count, defaultValue: '{{count}} files' })
      }
    } else {
      fileName = t('diff.fileCount', {
        count: pendingAsk.quotes.length,
        defaultValue: '{{count}} files'
      })
      fileTags = pendingAsk.quotes.map((q) => ({
        key: q.id,
        label: q.label ?? q.path.split('/').pop() ?? q.path,
        additions: q.additions,
        deletions: q.deletions
      }))
    }
  }

  return (
    <>
      {addedToast && (
        <div className="pointer-events-none absolute top-11 right-3 z-40">
          <span className="inline-flex items-center gap-1 rounded-full border border-emerald-500/40 bg-popover/95 px-2.5 py-1 font-sans text-[11px] font-medium text-emerald-600 shadow-sm backdrop-blur-md dark:text-emerald-400">
            <Check className="size-3" />
            <span>
              {t('diff.addedToComposerToast', {
                target: addedToast,
                defaultValue: 'Added to {{target}}'
              })}
            </span>
          </span>
        </div>
      )}

      {pendingAsk && (
        <div className="workspace-scope-ask-dock pointer-events-none absolute inset-x-4 bottom-3.5 z-40 flex justify-center">
          <GitDiffInlineAskCard
            fileName={fileName}
            rangeLabel={rangeLabel}
            additions={additions}
            deletions={deletions}
            fileTags={fileTags}
            options={pendingAsk.routingOptions}
            selectedOptionKey={activeOption?.key ?? ''}
            submitting={submitting}
            onSelectOption={setSelectedKey}
            onCancel={closeScopeAsk}
            onSubmit={async (question) => {
              if (!activeOption) return
              setSubmitting(true)
              try {
                await dispatchDiffInlineQuestion(
                  pendingAsk.projectId,
                  activeOption,
                  pendingAsk.quotes,
                  question
                )
                closeScopeAsk()
              } finally {
                setSubmitting(false)
              }
            }}
          />
        </div>
      )}
    </>
  )
}
