import type { TableRangeSelection } from '@cowoo/shared'
import { useTranslation } from 'react-i18next'
import type { WorkspaceFileTab } from '@/state/workspace-tool-tabs'
import { StudioInlineAskCard } from '../StudioInlineAskCard'
import { dispatchStudioSelection } from '../studio-dispatch'

export function CsvSelectionActionBar({
  tab,
  copied,
  archived,
  refineRef,
  buildSelectionRef,
  onCopy,
  onClear,
  onRefineChange
}: {
  tab?: WorkspaceFileTab
  copied: boolean
  archived: boolean
  refineRef: TableRangeSelection | null
  buildSelectionRef(): TableRangeSelection | null
  onCopy(): void
  onClear(): void
  onRefineChange(next: TableRangeSelection | null): void
}) {
  const { t } = useTranslation()

  function handleAddToComposer() {
    const ref = buildSelectionRef()
    if (!ref || !tab) return
    void dispatchStudioSelection({
      mode: 'composer',
      projectId: tab.projectId,
      threadId: tab.threadId,
      selection: { ref },
      instruction: ''
    }).then((res) => {
      if (res.ok) onClear()
    })
  }

  return (
    <>
      <div
        data-csv-selection-bar
        className="flex min-h-8 shrink-0 items-center justify-end gap-1 border-t border-border bg-background/95 px-2.5 py-1 text-xs"
      >
        <button
          type="button"
          className="rounded-md px-2 py-1 text-muted-foreground transition-colors hover:bg-accent hover:text-foreground"
          onClick={onCopy}
        >
          {t(copied ? 'common.copied' : 'common.copy')}
        </button>
        <button
          type="button"
          data-csv-clear-btn
          className="rounded-md px-2 py-1 text-muted-foreground transition-colors hover:bg-accent hover:text-foreground"
          onClick={onClear}
        >
          {t('studio.clear')}
        </button>
        {!archived && (
          <>
            <button
              type="button"
              data-csv-composer-btn
              className="rounded-md px-2.5 py-1 font-medium text-foreground transition-colors hover:bg-accent"
              onClick={handleAddToComposer}
            >
              {t('studio.addToComposer')}
            </button>
            <button
              type="button"
              data-csv-refine-btn
              className="rounded-md bg-brand px-2.5 py-1 font-medium text-primary-foreground transition-opacity hover:opacity-90"
              onClick={() => onRefineChange(buildSelectionRef())}
            >
              {t('studio.ask')}
            </button>
          </>
        )}
      </div>
      {refineRef && tab && !archived && (
        <div className="pointer-events-none absolute inset-x-4 bottom-11 z-30 flex justify-center">
          <StudioInlineAskCard
            projectId={tab.projectId}
            threadId={tab.threadId}
            selections={[{ ref: refineRef }]}
            onClose={() => onRefineChange(null)}
            onSent={() => {
              onRefineChange(null)
              onClear()
            }}
          />
        </div>
      )}
    </>
  )
}
