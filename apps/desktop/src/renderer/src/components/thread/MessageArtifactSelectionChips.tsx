import type { ArtifactSelectionRef } from '@cowoo/shared'
import { Code2, FileText, Film, Globe, Image as ImageIcon, Table2 } from 'lucide-react'
import { openArtifactSelection } from '@/components/artifacts/artifact-preview-tab'

function KindIcon({ kind }: { kind: ArtifactSelectionRef['kind'] }) {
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

export function MessageArtifactSelectionChips({
  projectId,
  threadId,
  selections
}: {
  projectId: string
  threadId: string
  selections: readonly ArtifactSelectionRef[]
}) {
  if (selections.length === 0) return null
  return (
    <div className="flex flex-wrap gap-1.5" data-message-artifact-selections>
      {selections.map((selection) => (
        <button
          key={selection.id}
          type="button"
          className="inline-flex max-w-full items-center gap-1.5 rounded-full border border-border/70 bg-background/80 px-2 py-0.5 text-[11px] text-foreground transition-colors hover:border-brand-text/50 hover:bg-background"
          title={`${selection.displayPath} · ${selection.label}`}
          onClick={() => openArtifactSelection(projectId, threadId, selection)}
        >
          <KindIcon kind={selection.kind} />
          <span className="max-w-32 truncate font-medium">{selection.fileName}</span>
          <span className="max-w-28 truncate font-mono text-[10px] text-muted-foreground">
            {selection.label}
          </span>
        </button>
      ))}
    </div>
  )
}
