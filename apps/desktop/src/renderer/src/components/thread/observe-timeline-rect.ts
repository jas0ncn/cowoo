import { observeElementRect, type VirtualizerOptions } from '@tanstack/react-virtual'

export const observeTimelineRect: VirtualizerOptions<
  HTMLDivElement,
  HTMLDivElement
>['observeElementRect'] = (virtualizer, updateRect) => {
  const element = virtualizer.scrollElement
  let previousHeight: number | undefined
  return observeElementRect(virtualizer, (rect) => {
    // Composer growth can shrink the viewport without changing any message heights.
    const keepAtBottom =
      element &&
      previousHeight !== undefined &&
      rect.height < previousHeight &&
      element.scrollHeight - element.scrollTop - previousHeight <= 1
    previousHeight = rect.height
    updateRect(rect)
    if (keepAtBottom) {
      virtualizer.scrollToEnd({ behavior: 'instant' })
    }
  })
}
