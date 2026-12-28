import {
  useCallback,
  useEffect,
  useRef,
  useState,
  type MouseEvent as ReactMouseEvent,
  type PointerEvent as ReactPointerEvent,
  type RefObject
} from 'react'

function extractRowKeys(row: HTMLElement | null): string[] {
  if (!row) return []
  if (row.dataset.changeRowKind === 'file') {
    return row.dataset.changeRowKey ? [row.dataset.changeRowKey] : []
  }
  if (row.dataset.changeRowKind === 'folder') {
    return (row.dataset.changeRowKeys ?? '').split('\n').filter(Boolean)
  }
  return []
}

export function useChangesDragSelect(params: {
  readonly scrollRef: RefObject<HTMLDivElement | null>
  readonly selectedKeys: ReadonlySet<string>
  onApplyDragRange(
    startKeys: readonly string[],
    currentKeys: readonly string[],
    baseSelection: ReadonlySet<string> | null
  ): void
}) {
  const [dragging, setDragging] = useState(false)
  const suppressClickRef = useRef(false)
  const suppressTimerRef = useRef<number | null>(null)
  const selectedKeysRef = useRef(params.selectedKeys)
  selectedKeysRef.current = params.selectedKeys
  const applyRef = useRef(params.onApplyDragRange)
  applyRef.current = params.onApplyDragRange
  const cleanupRef = useRef<(() => void) | null>(null)

  useEffect(() => {
    return () => {
      cleanupRef.current?.()
      if (suppressTimerRef.current !== null) window.clearTimeout(suppressTimerRef.current)
    }
  }, [])

  const onPointerDown = useCallback(
    (event: ReactPointerEvent<HTMLDivElement>) => {
      if (event.button !== 0 || event.shiftKey) return
      const target = event.target as HTMLElement | null
      if (target?.closest('button')) return
      const startRow = target?.closest<HTMLElement>('[data-change-row-kind]') ?? null
      const startKeys = extractRowKeys(startRow)
      if (startKeys.length === 0) return

      cleanupRef.current?.()

      const startX = event.clientX
      const startY = event.clientY
      const additive = event.metaKey || event.ctrlKey
      const baseSelection = additive ? new Set(selectedKeysRef.current) : null
      let active = false
      let lastRow: HTMLElement | null = startRow

      const probeRow = (clientX: number, clientY: number): HTMLElement | null => {
        const box = params.scrollRef.current?.getBoundingClientRect()
        const x = box ? Math.min(Math.max(clientX, box.left + 20), box.right - 20) : clientX
        const y = box ? Math.min(Math.max(clientY, box.top + 4), box.bottom - 4) : clientY
        const direct =
          document.elementFromPoint(x, y)?.closest<HTMLElement>('[data-change-row-kind]') ?? null
        if (direct || !box) return direct
        return (
          document
            .elementFromPoint(box.left + box.width * 0.65, y)
            ?.closest<HTMLElement>('[data-change-row-kind]') ?? null
        )
      }

      const finish = () => {
        window.removeEventListener('pointermove', onMove)
        window.removeEventListener('pointerup', finish)
        window.removeEventListener('pointercancel', finish)
        cleanupRef.current = null
        if (active) {
          setDragging(false)
          suppressClickRef.current = true
          if (suppressTimerRef.current !== null) window.clearTimeout(suppressTimerRef.current)
          suppressTimerRef.current = window.setTimeout(() => {
            suppressClickRef.current = false
          }, 120)
        }
      }

      const onMove = (moveEvent: PointerEvent) => {
        if ((moveEvent.buttons & 1) === 0) {
          finish()
          return
        }
        const overRow = probeRow(moveEvent.clientX, moveEvent.clientY)
        const dist = Math.hypot(moveEvent.clientX - startX, moveEvent.clientY - startY)

        if (!active && (dist >= 5 || (overRow !== null && overRow !== startRow))) {
          active = true
          setDragging(true)
          window.getSelection()?.removeAllRanges()
        }
        if (!active) return

        const scroller = params.scrollRef.current
        if (scroller) {
          const rect = scroller.getBoundingClientRect()
          if (moveEvent.clientY < rect.top + 28) scroller.scrollTop -= 12
          else if (moveEvent.clientY > rect.bottom - 28) scroller.scrollTop += 12
        }

        const effectiveRow = overRow ?? lastRow
        if (!effectiveRow) return
        lastRow = effectiveRow
        const currentKeys = extractRowKeys(effectiveRow)
        if (currentKeys.length > 0) {
          applyRef.current(startKeys, currentKeys, baseSelection)
        }
      }

      window.addEventListener('pointermove', onMove)
      window.addEventListener('pointerup', finish)
      window.addEventListener('pointercancel', finish)
      cleanupRef.current = finish
    },
    [params.scrollRef]
  )

  const onClickCapture = useCallback((event: ReactMouseEvent<HTMLDivElement>) => {
    if (!suppressClickRef.current) return
    suppressClickRef.current = false
    event.preventDefault()
    event.stopPropagation()
  }, [])

  return { dragging, onPointerDown, onClickCapture }
}
