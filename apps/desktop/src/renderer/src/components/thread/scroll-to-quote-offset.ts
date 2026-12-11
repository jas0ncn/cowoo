export function scrollToQuoteOffset(
  container: HTMLElement | null,
  messageId: string,
  offset: number
) {
  const body = container?.querySelector(`[data-quote-source="${CSS.escape(messageId)}"]`)
  if (!container || !body) return
  const walker = document.createTreeWalker(body, NodeFilter.SHOW_TEXT)
  let remaining = offset
  for (let node = walker.nextNode(); node; node = walker.nextNode()) {
    const length = node.textContent?.length ?? 0
    if (remaining > length || length === 0) {
      remaining -= length
      continue
    }
    const range = document.createRange()
    range.setStart(node, remaining)
    range.collapse(true)
    const rect = range.getBoundingClientRect()
    if (rect.height) {
      container.scrollBy({
        top: rect.top - container.getBoundingClientRect().top - container.clientHeight / 2,
        behavior: 'instant'
      })
    }
    return
  }
  body.scrollIntoView({ block: 'center', behavior: 'instant' })
}
