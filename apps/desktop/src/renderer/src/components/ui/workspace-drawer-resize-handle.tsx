import { MAX_WORKSPACE_DRAWER_WIDTH, MIN_WORKSPACE_DRAWER_WIDTH } from './workspace-drawer-layout'

export function WorkspaceDrawerResizeHandle({
  width,
  resize,
  label
}: {
  readonly width: number
  resize(width: number): void
  readonly label: string
}) {
  return (
    <div
      role="separator"
      tabIndex={0}
      aria-label={label}
      aria-orientation="vertical"
      aria-valuemin={MIN_WORKSPACE_DRAWER_WIDTH}
      aria-valuemax={MAX_WORKSPACE_DRAWER_WIDTH}
      aria-valuenow={width}
      className="absolute inset-y-0 right-0 z-10 w-1.5 touch-none cursor-col-resize outline-none hover:bg-brand-soft"
      onPointerDown={(event) => {
        event.preventDefault()
        event.currentTarget.setPointerCapture(event.pointerId)
      }}
      onPointerMove={(event) => {
        if (event.currentTarget.hasPointerCapture(event.pointerId)) {
          resize(event.clientX - event.currentTarget.parentElement!.getBoundingClientRect().left)
        }
      }}
      onKeyDown={(event) => {
        if (event.key !== 'ArrowLeft' && event.key !== 'ArrowRight') return
        event.preventDefault()
        resize(width + (event.key === 'ArrowRight' ? 16 : -16))
      }}
    />
  )
}
