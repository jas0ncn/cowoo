// The non-focusable overlay receives clicks without blurring the panel.
const overlayPress = 'cowoo:screen-snap-overlay-press'

export function notifyScreenSnapOverlayPress() {
  const channel = new BroadcastChannel(overlayPress)
  // oxlint-disable-next-line unicorn/require-post-message-target-origin -- BroadcastChannel is origin-scoped and accepts only the payload.
  channel.postMessage(null)
  channel.close()
}

export function listenForPickerDismissal(picker: HTMLElement, dismiss: () => void) {
  const outside = (event: PointerEvent) => {
    if (!event.composedPath().includes(picker)) dismiss()
  }
  const channel = new BroadcastChannel(overlayPress)
  channel.addEventListener('message', dismiss)
  document.addEventListener('pointerdown', outside, { capture: true })
  window.addEventListener('blur', dismiss)
  return () => {
    document.removeEventListener('pointerdown', outside, { capture: true })
    window.removeEventListener('blur', dismiss)
    channel.removeEventListener('message', dismiss)
    channel.close()
  }
}
