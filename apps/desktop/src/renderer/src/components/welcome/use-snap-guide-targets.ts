import { useLayoutEffect, useRef, useState } from 'react'

export function useSnapGuideTargets() {
  const stage = useRef<HTMLDivElement>(null)
  const [targets, setTargets] = useState({
    toolbar: { left: 28, top: 52, width: 304, height: 28 },
    error: { left: 28, top: 88, width: 304, height: 56 }
  })

  useLayoutEffect(() => {
    const root = stage.current!
    const toolbar = root.querySelector<HTMLElement>('[data-snap-target="toolbar"]')!
    const error = root.querySelector<HTMLElement>('[data-snap-target="error"]')!
    function measure() {
      const bounds = root.getBoundingClientRect()
      if (!bounds.width || !bounds.height) return
      // Undo the dialog's entrance zoom before positioning the frame in local pixels.
      const sx = root.offsetWidth / bounds.width
      const sy = root.offsetHeight / bounds.height
      function rect(element: HTMLElement) {
        const box = element.getBoundingClientRect()
        return {
          left: (box.left - bounds.left) * sx - 1,
          top: (box.top - bounds.top) * sy - 1,
          width: box.width * sx + 2,
          height: box.height * sy + 2
        }
      }
      setTargets({ toolbar: rect(toolbar), error: rect(error) })
    }
    const observer = new ResizeObserver(measure)
    for (const el of [root, toolbar, error]) observer.observe(el)
    measure()
    return () => observer.disconnect()
  }, [])
  return { stage, targets }
}
