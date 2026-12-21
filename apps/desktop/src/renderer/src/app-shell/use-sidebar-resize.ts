import { create, useStore } from 'zustand'
import { useCallback, useEffect, useRef, useState, type MouseEvent as ReactMouseEvent } from 'react'

const MIN_SIDEBAR_WIDTH = 220
const MAX_SIDEBAR_WIDTH = 380
const LEFT_WIDTH_KEY = 'cowoo.leftSidebar.width'
const RIGHT_PERCENT_KEY = 'cowoo.rightSidebar.widthPercent'
const WOO_PERCENT_KEY = 'cowoo.wooSidebar.widthPercent'
export const MIN_RIGHT_WIDTH = 280
function createPanelWidth(key: string, fallback: number) {
  const percent = Number(localStorage.getItem(key))
  return create<{ percent: number }>(() => ({
    percent: percent > 0 && percent <= 100 ? percent : fallback
  }))
}
const useRightPercent = createPanelWidth(RIGHT_PERCENT_KEY, 42)
const useWooPercent = createPanelWidth(WOO_PERCENT_KEY, 28)
const savedWidth = Number(localStorage.getItem(LEFT_WIDTH_KEY))
const useLeftWidth = create<{ width: number }>(() => ({
  width:
    Number.isFinite(savedWidth) && savedWidth > 0
      ? Math.min(MAX_SIDEBAR_WIDTH, Math.max(MIN_SIDEBAR_WIDTH, savedWidth))
      : 256
}))

export function useSidebarResize(side: 'left' | 'right' | 'woo' = 'left') {
  const right = side !== 'left'
  const percentStore = side === 'woo' ? useWooPercent : useRightPercent
  const leftWidth = useLeftWidth((s) => (right ? 0 : s.width))
  const rightPercent = useStore(percentStore, (s) => (right ? s.percent : 0))
  const width = right ? rightPercent : leftWidth
  const resizingRef = useRef(false)
  const grabOffset = useRef(0)
  const persistWidth = useCallback(() => {
    if (right)
      localStorage.setItem(
        side === 'woo' ? WOO_PERCENT_KEY : RIGHT_PERCENT_KEY,
        String(percentStore.getState().percent)
      )
    else localStorage.setItem(LEFT_WIDTH_KEY, String(useLeftWidth.getState().width))
  }, [right, side, percentStore])
  const resize = useCallback(
    (requested: number) => {
      if (right) {
        const percent = Math.min(
          100,
          (Math.max(MIN_RIGHT_WIDTH, requested) / window.innerWidth) * 100
        )
        percentStore.setState({ percent })
      } else {
        const nextWidth = Math.min(MAX_SIDEBAR_WIDTH, Math.max(MIN_SIDEBAR_WIDTH, requested))
        useLeftWidth.setState({ width: nextWidth })
      }
      if (!resizingRef.current) persistWidth()
    },
    [right, persistWidth, percentStore]
  )
  const [isResizing, setIsResizing] = useState(false)

  useEffect(() => {
    const stopResize = () => {
      if (!resizingRef.current) {
        return
      }
      resizingRef.current = false
      persistWidth()
      setIsResizing(false)
      document.body.style.cursor = ''
      document.body.style.userSelect = ''
    }

    const handleMouseMove = (event: MouseEvent) => {
      if (!resizingRef.current) {
        return
      }
      event.preventDefault()
      resize(right ? window.innerWidth - event.clientX - grabOffset.current : event.clientX)
    }

    window.addEventListener('mousemove', handleMouseMove)
    window.addEventListener('mouseup', stopResize)
    window.addEventListener('blur', stopResize)
    return () => {
      stopResize()
      window.removeEventListener('mousemove', handleMouseMove)
      window.removeEventListener('mouseup', stopResize)
      window.removeEventListener('blur', stopResize)
    }
  }, [persistWidth, resize, right])

  const startResize = useCallback((event: ReactMouseEvent<HTMLElement>) => {
    event.preventDefault()
    window.getSelection()?.removeAllRanges()
    grabOffset.current = event.currentTarget.getBoundingClientRect().right - event.clientX
    resizingRef.current = true
    setIsResizing(true)
    document.body.style.cursor = 'col-resize'
    document.body.style.userSelect = 'none'
  }, [])

  return { width, isResizing, startResize, resize }
}
