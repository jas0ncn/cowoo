import { useTranslation } from 'react-i18next'
import type { useSidebarResize } from './use-sidebar-resize'

export function RightSidebarHandle({
  width: widthPercent,
  startResize,
  resize
}: ReturnType<typeof useSidebarResize>) {
  const { t } = useTranslation()
  return (
    <div
      role="separator"
      tabIndex={0}
      aria-label={t('sidebar.resizeRight')}
      aria-orientation="vertical"
      aria-valuemin={0}
      aria-valuemax={100}
      aria-valuenow={Math.round(widthPercent)}
      onMouseDown={startResize}
      onKeyDown={(event) => {
        if (event.key !== 'ArrowLeft' && event.key !== 'ArrowRight') return
        event.preventDefault()
        resize(
          event.currentTarget.parentElement!.getBoundingClientRect().width +
            (event.key === 'ArrowLeft' ? 16 : -16)
        )
      }}
      className="titlebar-no-drag absolute inset-y-0 right-full z-40 w-[var(--workspace-gutter)] cursor-col-resize outline-none"
    />
  )
}
