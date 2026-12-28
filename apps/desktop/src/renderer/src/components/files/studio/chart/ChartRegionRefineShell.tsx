import { displayWorkspacePath, isThreadArchived, type ImageRegionSelection } from '@cowoo/shared'
import { useState, type ReactNode } from 'react'
import { useTranslation } from 'react-i18next'
import { Button } from '@/components/ui/button'
import { useWorkspaceStore } from '@/state/workspace-store'
import type { WorkspaceFileTab } from '@/state/workspace-tool-tabs'
import { StudioInlineAskCard } from '../StudioInlineAskCard'
import { StudioSelectionFloatingBar } from '../StudioSelectionFloatingBar'
import { dispatchStudioSelection } from '../studio-dispatch'
import type { NormRect } from '../image/image-canvas-export'
import { ImageSelectionCanvas } from '../image/ImageSelectionCanvas'

export function ChartRegionRefineShell({
  tab,
  logicalPath,
  width,
  height,
  children
}: {
  tab?: WorkspaceFileTab
  logicalPath?: string
  width: number
  height: number
  children: ReactNode
}) {
  const { t } = useTranslation()
  const archived = useWorkspaceStore((s) =>
    tab?.threadId
      ? isThreadArchived(
          s.threadsByProject[tab.projectId]?.find((item) => item.id === tab.threadId)
        )
      : false
  )
  const [selectMode, setSelectMode] = useState(tab?.initialStudioMode === 'refine' && !archived)
  const [selection, setSelection] = useState<ImageRegionSelection | null>(null)
  const [asking, setAsking] = useState(false)

  const path = logicalPath ?? tab?.path ?? ''
  const fileName = path.split(/[\\/]/).pop() ?? 'chart.svg'

  function handleAddRect(bboxNorm: NormRect) {
    const w = Math.max(1, Math.round(width))
    const h = Math.max(1, Math.round(height))
    const bboxPx = {
      x: Math.round(bboxNorm.x * w),
      y: Math.round(bboxNorm.y * h),
      w: Math.max(1, Math.round(bboxNorm.w * w)),
      h: Math.max(1, Math.round(bboxNorm.h * h))
    }
    setSelection({
      id: crypto.randomUUID(),
      kind: 'image-region',
      artifactPath: path,
      displayPath: displayWorkspacePath(path),
      fileName,
      label: '#1',
      shape: 'rect',
      regionIndex: 1,
      bboxNorm,
      bboxPx,
      imageSize: { width: w, height: h }
    })
    setAsking(false)
  }

  function clear() {
    setSelection(null)
    setAsking(false)
  }

  async function addToComposer() {
    if (!selection || !tab) return
    const res = await dispatchStudioSelection({
      mode: 'composer',
      projectId: tab.projectId,
      threadId: tab.threadId,
      selection: { ref: selection },
      instruction: ''
    })
    if (res.ok) clear()
  }

  return (
    <div className="relative flex h-full min-h-0 flex-1 flex-col">
      {tab && !archived && (
        <div className="absolute top-10 right-3 z-20">
          <Button
            type="button"
            size="xs"
            data-chart-select-region
            variant={selectMode ? 'secondary' : 'ghost'}
            aria-pressed={selectMode}
            className="h-6 rounded-md border border-border bg-background/95 px-2 text-[11px] shadow-xs"
            onClick={() => {
              setSelectMode((v) => !v)
              if (selectMode) clear()
            }}
          >
            {t('studio.selectRegion')}
          </Button>
        </div>
      )}
      <div className="relative flex min-h-0 flex-1 flex-col">
        {children}
        {selectMode && !archived && (
          <ImageSelectionCanvas
            enabled
            regions={
              selection ? [{ id: selection.id, index: 1, bboxNorm: selection.bboxNorm }] : []
            }
            focusedId={selection?.id}
            onAddRect={handleAddRect}
            onRemoveRegion={clear}
          />
        )}
      </div>
      {selection && tab && !archived && (
        <div className="pointer-events-none absolute inset-x-4 bottom-3 z-30 flex justify-center">
          {asking ? (
            <StudioInlineAskCard
              projectId={tab.projectId}
              threadId={tab.threadId}
              selections={[{ ref: selection }]}
              onClose={() => setAsking(false)}
              onSent={clear}
            />
          ) : (
            <StudioSelectionFloatingBar
              onAsk={() => setAsking(true)}
              onAddToComposer={() => void addToComposer()}
              onClear={clear}
            />
          )}
        </div>
      )}
    </div>
  )
}
