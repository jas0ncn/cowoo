export function ArtifactsDrawerResizeHandle({
  width,
  resize,
  label
}: {
  width: number
  resize(width: number): void
  label: string
}) {
  return (
    <div
      role="separator"
      tabIndex={0}
      aria-label={label}
      aria-orientation="vertical"
      aria-valuemin={260}
      aria-valuemax={440}
      aria-valuenow={width}
      className="absolute inset-y-0 right-0 z-10 w-1.5 touch-none cursor-col-resize hover:bg-brand-soft"
      onPointerDown={(event) => {
        event.preventDefault()
        event.currentTarget.setPointerCapture(event.pointerId)
      }}
      onPointerMove={(event) => {
        if (event.currentTarget.hasPointerCapture(event.pointerId))
          resize(event.clientX - event.currentTarget.parentElement!.getBoundingClientRect().left)
      }}
      onKeyDown={(event) => {
        if (event.key !== 'ArrowLeft' && event.key !== 'ArrowRight') return
        event.preventDefault()
        resize(width + (event.key === 'ArrowRight' ? 16 : -16))
      }}
    />
  )
}
