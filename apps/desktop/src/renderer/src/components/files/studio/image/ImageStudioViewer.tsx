import { isThreadArchived, type ArtifactRevisionSummary } from '@cowoo/shared'
import { Minus, Plus, RotateCw } from 'lucide-react'
import { useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { Button } from '@/components/ui/button'
import { useWorkspaceStore } from '@/state/workspace-store'
import type { WorkspaceFileTab } from '@/state/workspace-tool-tabs'
import { FileUnavailable } from '../../WorkspaceImage'
import { ImageBeforeAfterSlider } from '../ImageBeforeAfterSlider'
import { StudioInlineAskCard } from '../StudioInlineAskCard'
import { ImageSelectionCanvas } from './ImageSelectionCanvas'
import { ImageSelectionTray } from './ImageSelectionTray'
import { useImageStudio } from './use-image-studio'

export function ImageStudioViewer({
  tab,
  logicalPath,
  reloadToken,
  artifactId,
  preferredAgentId,
  comparingRev,
  onCloseCompare
}: {
  tab: WorkspaceFileTab
  logicalPath: string
  reloadToken: number
  artifactId?: string
  preferredAgentId?: string | null
  comparingRev: ArtifactRevisionSummary | null
  onCloseCompare(): void
}) {
  const { t } = useTranslation()
  const archived = useWorkspaceStore((s) =>
    tab.threadId
      ? isThreadArchived(
          s.threadsByProject[tab.projectId]?.find((item) => item.id === tab.threadId)
        )
      : false
  )
  const imgRef = useRef<HTMLImageElement>(null)
  const [zoom, setZoom] = useState(1)
  const [rotation, setRotation] = useState(0)
  const studio = useImageStudio({ tab, logicalPath, reloadToken, imgRef })

  if (studio.failed) return <FileUnavailable name={logicalPath} />
  if (!studio.imageUrl)
    return <p className="p-4 text-xs text-muted-foreground">{t('files.loading')}</p>

  if (comparingRev && tab.threadId && artifactId) {
    return (
      <ImageBeforeAfterSlider
        threadId={tab.threadId}
        artifactId={artifactId}
        revision={comparingRev}
        afterUrl={studio.imageUrl}
        alt={studio.fileName}
        archived={archived}
        onClose={onCloseCompare}
      />
    )
  }

  return (
    <div className="relative flex min-h-0 flex-1 flex-col overflow-hidden bg-muted/20">
      <div className="relative min-h-0 flex-1 overflow-auto">
        <div className="grid min-h-full place-items-center p-6">
          <div
            className="relative inline-block origin-center transition-transform duration-100"
            style={{ transform: `scale(${zoom}) rotate(${rotation}deg)` }}
          >
            <img
              ref={imgRef}
              src={studio.imageUrl}
              alt={studio.fileName}
              draggable={false}
              className="block max-h-[68vh] max-w-full rounded-sm object-contain shadow-xs"
              onError={() => studio.setFailed(true)}
            />
            <ImageSelectionCanvas
              enabled={!archived}
              regions={studio.regions}
              focusedId={studio.focusedId}
              onAddRect={(bbox) => void studio.addRect(bbox)}
              onFocusRegion={studio.setFocusedId}
              onRemoveRegion={studio.removeRegion}
            />
          </div>
        </div>

        <div className="absolute right-3 bottom-3 z-20 flex items-center gap-0.5 rounded-full border border-border bg-background/90 px-1.5 py-0.5 text-[11px] shadow-xs backdrop-blur-xs">
          <Button
            variant="ghost"
            size="icon-xs"
            onClick={() => setZoom((z) => Math.max(0.25, z - 0.25))}
          >
            <Minus />
          </Button>
          <button
            type="button"
            className="px-1 font-mono text-[10px] text-muted-foreground hover:text-foreground"
            onClick={() => setZoom(1)}
          >
            {Math.round(zoom * 100)}%
          </button>
          <Button
            variant="ghost"
            size="icon-xs"
            onClick={() => setZoom((z) => Math.min(4, z + 0.25))}
          >
            <Plus />
          </Button>
          <Button variant="ghost" size="icon-xs" onClick={() => setRotation((r) => (r + 90) % 360)}>
            <RotateCw />
          </Button>
        </div>

        {studio.askSelections && !archived && (
          <div className="pointer-events-none absolute inset-x-4 bottom-3 z-30 flex justify-center">
            <StudioInlineAskCard
              projectId={tab.projectId}
              threadId={tab.threadId}
              selections={studio.askSelections}
              preferredAgentId={preferredAgentId}
              onClose={() => studio.setAskSelections(null)}
              onSent={() => studio.clearRegions()}
            />
          </div>
        )}
      </div>

      {!archived && (
        <ImageSelectionTray
          regions={studio.regions}
          focusedId={studio.focusedId}
          onFocus={studio.setFocusedId}
          onRemove={studio.removeRegion}
          onClear={studio.clearRegions}
          onAddToComposer={() => void studio.addAllToComposer()}
          onAsk={() => void studio.openAskCard()}
        />
      )}
    </div>
  )
}
