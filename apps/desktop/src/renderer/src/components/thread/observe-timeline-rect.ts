import type { VirtualizerOptions } from '@tanstack/react-virtual'

// The scroll surface extends under the composer, but only its unobscured parent counts for reading.
export function timelineViewport(scroller: HTMLElement) {
  return scroller.parentElement ?? scroller
}

export const observeTimelineRect: VirtualizerOptions<
  HTMLDivElement,
  HTMLDivElement
>['observeElementRect'] = (virtualizer, updateRect) => {
  const element = virtualizer.scrollElement
  if (!element) return
  const viewport = timelineViewport(element)
  const panel = viewport.parentElement
  let previousHeight = 0
  let previousOverlap = 0

  function measure() {
    const height = viewport.clientHeight
    if (!height || !element) return
    const overlap =
      panel && element.hasAttribute('data-under-composer')
        ? Math.max(0, panel.clientHeight - height)
        : 0
    const keepAtBottom =
      height < previousHeight &&
      element.scrollHeight - element.scrollTop - previousHeight - previousOverlap <= 1
    previousHeight = height
    previousOverlap = overlap
    element.style.setProperty('--timeline-overlap', `${overlap}px`)
    updateRect({ width: element.clientWidth, height })
    if (keepAtBottom) virtualizer.scrollToEnd({ behavior: 'instant' })
  }

  measure()
  const observer = new ResizeObserver(measure)
  observer.observe(viewport)
  if (panel) observer.observe(panel)
  return () => observer.disconnect()
}
