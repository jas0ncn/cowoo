import { useCallback, useEffect, useRef, useState, type DragEvent } from 'react'
import { hasSessionDragData } from '@/state/session-drag-data'
import { useComposerAttachmentsStore } from '@/state/composer-attachments-store'
import { extractDroppedFiles } from './composer-attachment-ingest'

function isOsFileDrag(dataTransfer: DataTransfer | null): boolean {
  if (!dataTransfer) return false
  return !hasSessionDragData(dataTransfer) && Array.from(dataTransfer.types).includes('Files')
}

export function useWorkspaceFileDrop(params: {
  readonly draftKey: string | null
  readonly enabled: boolean
  readonly isSending: boolean
  onDropFiles(candidates: ReturnType<typeof extractDroppedFiles>): void
}) {
  const { draftKey, enabled, isSending, onDropFiles } = params
  const isSubmitting = useComposerAttachmentsStore((s) =>
    draftKey ? Boolean(s.submittingByDraft[draftKey]) : false
  )
  const canAccept = enabled && !isSending && !isSubmitting
  const [fileDragOver, setFileDragOver] = useState(false)
  const dragDepthRef = useRef(0)

  const resetDrag = useCallback(() => {
    dragDepthRef.current = 0
    setFileDragOver(false)
  }, [])

  useEffect(() => {
    resetDrag()
  }, [draftKey, resetDrag])

  useEffect(() => {
    const onDragEnd = () => resetDrag()
    const onBlur = () => resetDrag()
    window.addEventListener('dragend', onDragEnd)
    window.addEventListener('blur', onBlur)
    return () => {
      window.removeEventListener('dragend', onDragEnd)
      window.removeEventListener('blur', onBlur)
    }
  }, [resetDrag])

  const onDragEnterCapture = useCallback(
    (event: DragEvent<HTMLElement>) => {
      if (!isOsFileDrag(event.dataTransfer)) return
      event.preventDefault()
      event.stopPropagation()
      if (!canAccept) {
        event.dataTransfer.dropEffect = 'none'
        return
      }
      dragDepthRef.current += 1
      setFileDragOver(true)
      event.dataTransfer.dropEffect = 'copy'
    },
    [canAccept]
  )

  const onDragOverCapture = useCallback(
    (event: DragEvent<HTMLElement>) => {
      if (!isOsFileDrag(event.dataTransfer)) return
      event.preventDefault()
      event.stopPropagation()
      event.dataTransfer.dropEffect = canAccept ? 'copy' : 'none'
    },
    [canAccept]
  )

  const onDragLeaveCapture = useCallback((event: DragEvent<HTMLElement>) => {
    if (!isOsFileDrag(event.dataTransfer)) return
    event.preventDefault()
    event.stopPropagation()
    dragDepthRef.current = Math.max(0, dragDepthRef.current - 1)
    if (dragDepthRef.current === 0) setFileDragOver(false)
  }, [])

  const onDropCapture = useCallback(
    (event: DragEvent<HTMLElement>) => {
      if (!isOsFileDrag(event.dataTransfer)) return
      event.preventDefault()
      event.stopPropagation()
      resetDrag()
      if (!canAccept) return
      const candidates = extractDroppedFiles(event.dataTransfer)
      if (candidates.length > 0) onDropFiles(candidates)
    },
    [canAccept, onDropFiles, resetDrag]
  )

  return {
    fileDragOver: canAccept && fileDragOver,
    dropHandlers: {
      onDragEnterCapture,
      onDragOverCapture,
      onDragLeaveCapture,
      onDropCapture
    }
  }
}
