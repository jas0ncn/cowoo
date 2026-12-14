export function bindViewportWheel(
  node: HTMLDivElement,
  zoomBy: (factor: number, x: number, y: number) => void,
  pan: (x: number, y: number) => void
) {
  function wheel(event: WheelEvent) {
    event.preventDefault()
    const unit = event.deltaMode === 1 ? 16 : event.deltaMode === 2 ? node.clientHeight : 1
    if (event.metaKey || event.ctrlKey) {
      const rect = node.getBoundingClientRect()
      zoomBy(
        Math.exp((-event.deltaY * unit) / 180),
        event.clientX - rect.left,
        event.clientY - rect.top
      )
    } else {
      pan(-event.deltaX * unit, -event.deltaY * unit)
    }
  }
  node.addEventListener('wheel', wheel, { passive: false })
  return () => node.removeEventListener('wheel', wheel)
}
