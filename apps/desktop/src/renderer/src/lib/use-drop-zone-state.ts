import { useRef, useState, useEffect, type DragEvent } from 'react'
export function useDropZoneState(drop: (data: DataTransfer) => void) {
  const depth = useRef(0)
  const [active, setActive] = useState(false)
  function reset() {
    depth.current = 0
    setActive(false)
  }
  useEffect(() => {
    window.addEventListener('dragend', reset)
    window.addEventListener('drop', reset, true)
    return () => {
      window.removeEventListener('dragend', reset)
      window.removeEventListener('drop', reset, true)
    }
  }, [])
  return {
    active,
    handlers: {
      onDragEnter(e: DragEvent) {
        if (!e.dataTransfer.types.includes('Files')) return
        e.preventDefault()
        depth.current++
        setActive(true)
      },
      onDragLeave() {
        if (--depth.current <= 0) reset()
      },
      onDragOver(e: DragEvent) {
        e.preventDefault()
        e.stopPropagation()
        e.dataTransfer.dropEffect = 'copy'
      },
      onDrop(e: DragEvent) {
        e.preventDefault()
        e.stopPropagation()
        reset()
        drop(e.dataTransfer)
      }
    }
  }
}
