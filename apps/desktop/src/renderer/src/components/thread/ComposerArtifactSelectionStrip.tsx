import type { ArtifactSelectionRef } from '@cowoo/shared'
import { Code2, FileText, Film, Globe, Image as ImageIcon, Table2, X } from 'lucide-react'
import { useTranslation } from 'react-i18next'
import { openArtifactSelection } from '@/components/artifacts/artifact-preview-tab'
import { Button } from '@/components/ui/button'
import {
  EMPTY_ARTIFACT_SELECTIONS,
  useComposerArtifactRefsStore
} from '@/state/composer-artifact-refs'
import { useWorkspaceStore } from '@/state/workspace-store'

function SelectionKindIcon({ kind }: { kind: ArtifactSelectionRef['kind'] }) {
  switch (kind) {
    case 'image-region':
      return <ImageIcon className="size-3 shrink-0 text-brand-text" />
    case 'video-range':
      return <Film className="size-3 shrink-0 text-brand-text" />
    case 'table-range':
      return <Table2 className="size-3 shrink-0 text-brand-text" />
    case 'html-element':
      return <Globe className="size-3 shrink-0 text-brand-text" />
    case 'text-range':
      return <Code2 className="size-3 shrink-0 text-brand-text" />
    case 'file':
      return <FileText className="size-3 shrink-0 text-brand-text" />
  }
}

export function ComposerArtifactSelectionStrip({
  draftKey,
  submitting
}: {
  draftKey: string
  submitting: boolean
}) {
  const { t } = useTranslation()
  const items = useComposerArtifactRefsStore(
    (s) => s.refsByDraft[draftKey] ?? EMPTY_ARTIFACT_SELECTIONS
  )
  const removeSelections = useComposerArtifactRefsStore((s) => s.removeSelections)
  const projectId = useWorkspaceStore((s) => s.activeProjectId)
  const threadId = useWorkspaceStore((s) => s.activeThreadId)

  if (items.length === 0) return null

  return (
    <div
      data-composer-artifact-strip
      className="flex flex-wrap items-center gap-1.5 border-b border-border/60 px-2.5 py-1.5"
    >
      {items.map((item) => (
        <div
          key={item.ref.id}
          data-artifact-selection-pill={item.ref.kind}
          className="inline-flex max-w-full items-center gap-1.5 rounded-full border border-border bg-muted/70 py-0.5 pr-1 pl-1.5 text-[11px] text-foreground transition-colors hover:border-brand-text/40"
        >
          <button
            type="button"
            className="inline-flex min-w-0 items-center gap-1.5 text-left"
            title={`${item.ref.displayPath} · ${item.ref.label}`}
            onClick={() => {
              if (projectId) openArtifactSelection(projectId, threadId, item.ref)
            }}
          >
            {item.previewUrl ? (
              <img
                src={item.previewUrl}
                alt={item.ref.fileName}
                className="size-5 shrink-0 rounded-sm object-cover ring-1 ring-border"
              />
            ) : (
              <SelectionKindIcon kind={item.ref.kind} />
            )}
            <span className="max-w-28 truncate font-medium">{item.ref.fileName}</span>
            <span className="max-w-24 truncate font-mono text-[10px] text-muted-foreground">
              {item.ref.label}
            </span>
          </button>
          <Button
            type="button"
            variant="ghost"
            size="icon-xs"
            disabled={submitting}
            className="size-4 rounded-full p-0 text-muted-foreground hover:text-foreground"
            aria-label={t('common.remove', 'Remove')}
            onClick={() => removeSelections(draftKey, [item.ref.id])}
          >
            <X className="size-2.5!" />
          </Button>
        </div>
      ))}
    </div>
  )
}
