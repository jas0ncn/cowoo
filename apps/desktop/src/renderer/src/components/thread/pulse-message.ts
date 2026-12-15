export function pulseMessage(container: HTMLElement, messageId: string) {
  let frame = 0
  let animation: Animation | undefined
  const expiry = performance.now() + 500
  const selector = `[data-message-id="${CSS.escape(messageId)}"]`
  function highlight() {
    const target = container.querySelector(selector)
    if (target) {
      animation = target.animate(
        [
          { backgroundColor: 'var(--brand-soft)', borderRadius: '12px' },
          { backgroundColor: 'transparent' }
        ],
        { duration: 1800, easing: 'ease-out' }
      )
    } else if (performance.now() < expiry) {
      frame = requestAnimationFrame(highlight)
    }
  }
  frame = requestAnimationFrame(highlight)
  return () => {
    cancelAnimationFrame(frame)
    animation?.cancel()
  }
}
