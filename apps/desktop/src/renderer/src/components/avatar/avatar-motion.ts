const visible = new Set<HTMLElement>()
let observer: IntersectionObserver | undefined
let count = 0
let frame = 0
let pointerX = 0
let pointerY = 0

function reset(element: HTMLElement) {
  element.removeAttribute('data-tracking')
  element.style.removeProperty('--x')
  element.style.removeProperty('--y')
}

function update() {
  frame = 0

  // Finish layout reads before writing transforms. Large message histories stay out of this loop.
  const bounds = Array.from(visible, (element) => ({
    element,
    rect: element.getBoundingClientRect()
  }))

  for (const { element, rect } of bounds) {
    const x = pointerX - rect.left - rect.width / 2
    const y = pointerY - rect.top - rect.height / 2
    const woo = element.dataset.shape === 'woo'
    const reach = woo ? Math.max(340, rect.width * 6) : Math.max(100, rect.width * 3)
    const range = woo ? reach * 0.48 : rect.width

    if (x * x + y * y > reach * reach) {
      if (element.hasAttribute('data-tracking')) reset(element)
      continue
    }

    element.toggleAttribute('data-tracking', true)
    element.style.setProperty('--x', String(Math.tanh(x / range)))
    element.style.setProperty('--y', String(Math.tanh(y / range)))
  }
}

function move(event: PointerEvent) {
  if (!visible.size || event.pointerType === 'touch') return
  if (window.matchMedia('(prefers-reduced-motion: reduce)').matches) return leave()

  pointerX = event.clientX
  pointerY = event.clientY
  if (!frame) frame = requestAnimationFrame(update)
}

function leave() {
  cancelAnimationFrame(frame)
  frame = 0
  visible.forEach(reset)
}

export function observeAvatar(element: HTMLSpanElement | null) {
  if (!element || window.matchMedia('(prefers-reduced-motion: reduce)').matches) return

  if (!observer) {
    observer = new IntersectionObserver((entries) => {
      for (const entry of entries) {
        const node = entry.target as HTMLElement
        node.toggleAttribute('data-visible', entry.isIntersecting)
        if (entry.isIntersecting && node.dataset.activity === 'idle') visible.add(node)
        else {
          visible.delete(node)
          reset(node)
        }
      }
    })
    document.addEventListener('pointermove', move, { passive: true })
    document.documentElement.addEventListener('pointerleave', leave)
    window.addEventListener('blur', leave)
  }

  count++
  observer.observe(element)

  return () => {
    observer?.unobserve(element)
    visible.delete(element)
    reset(element)
    if (--count) return

    leave()
    observer?.disconnect()
    observer = undefined
    document.removeEventListener('pointermove', move)
    document.documentElement.removeEventListener('pointerleave', leave)
    window.removeEventListener('blur', leave)
  }
}
