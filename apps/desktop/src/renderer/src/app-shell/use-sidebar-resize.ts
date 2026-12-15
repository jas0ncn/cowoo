import { create } from 'zustand'
import { useCallback, useEffect, useRef, useState, type MouseEvent as ReactMouseEvent } from 'react'

const MIN_SIDEBAR_WIDTH = 220
const MAX_SIDEBAR_WIDTH = 380
const LEFT_WIDTH_KEY = 'cowoo.leftSidebar.width'
const savedWidth = Number(localStorage.getItem(LEFT_WIDTH_KEY))
const useLeftWidth = create<{ width: number }>(() => ({
  width:
    Number.isFinite(savedWidth) && savedWidth > 0
      ? Math.min(MAX_SIDEBAR_WIDTH, Math.max(MIN_SIDEBAR_WIDTH, savedWidth))
      : 256
}))

export function useSidebarResize(side: 'left' | 'right' = 'left') {
  const right = side === 'right'
  const leftWidth = useLeftWidth((s) => (right ? 0 : s.width))
  const [rightWidth, setRightWidth] = useState(() =>
    Math.max(360, Math.round(window.innerWidth * 0.42))
  )
  const width = right ? rightWidth : leftWidth
  const resizingRef = useRef(false)
  const grabOffset = useRef(0)
  const resize = useCallback(
    (requested: number) => {
      if (right) setRightWidth(Math.max(280, requested))
      else {
        const nextWidth = Math.min(MAX_SIDEBAR_WIDTH, Math.max(MIN_SIDEBAR_WIDTH, requested))
        useLeftWidth.setState({ width: nextWidth })
        if (!resizingRef.current) localStorage.setItem(LEFT_WIDTH_KEY, String(nextWidth))
      }
    },
    [right]
  )
  const [isResizing, setIsResizing] = useState(false)

  useEffect(() => {
    const stopResize = () => {
      if (!resizingRef.current) {
        return
      }
      resizingRef.current = false
      if (!right) localStorage.setItem(LEFT_WIDTH_KEY, String(useLeftWidth.getState().width))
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
  }, [resize, right])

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
