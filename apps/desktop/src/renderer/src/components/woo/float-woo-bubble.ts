export function floatWooBubble(root: HTMLElement | null, messageId: string) {
  if (!root || window.matchMedia('(prefers-reduced-motion: reduce)').matches) return

  // The first send replaces the welcome screen before the virtual row mounts.
  const selector = `[data-message-id="${CSS.escape(messageId)}"] .chat-content`
  const deadline = performance.now() + 400
  function play() {
    if (!root?.isConnected || performance.now() > deadline) return
    const bubble = root.querySelector(selector)
    if (!bubble) {
      requestAnimationFrame(play)
      return
    }

    bubble.animate(
      [
        { translate: '0 24px', scale: 0.985, opacity: 0.2 },
        { translate: '0 0', scale: 1, opacity: 1 }
      ],
      { duration: 320, easing: 'cubic-bezier(0.2, 0.8, 0.3, 1)' }
    )
  }
  play()
}
