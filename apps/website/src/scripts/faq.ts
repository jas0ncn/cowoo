// FAQ answers open and close with a height and fade transition. Without JavaScript, or when the
// visitor prefers reduced motion, the browser's own instant <details> toggle is used instead.
const OPEN_MS = 320
const CLOSE_MS = 240
const EASING = 'cubic-bezier(0.22, 1, 0.36, 1)'

const reducedMotion = matchMedia('(prefers-reduced-motion: reduce)')

function enhance(details: HTMLDetailsElement): void {
  const summary = details.querySelector('summary')
  const body = details.querySelector<HTMLElement>('.faq-a')
  if (!summary || !body || typeof body.animate !== 'function') return

  let running: Animation | null = null
  // `open` stays true while the answer collapses, so this tells a closing answer from an open one.
  let closing = false

  function settle(open: boolean): void {
    details.open = open
    details.classList.remove('closing')
    body!.style.overflow = ''
    running?.cancel() // drops the end frame that fill: 'forwards' kept in place
    running = null
    closing = false
  }

  summary.addEventListener('click', (event) => {
    if (reducedMotion.matches) return
    event.preventDefault()

    // A click on an open answer closes it. A click on a closed one, or on one that is still
    // collapsing, opens it.
    const closeNow = details.open && !closing

    // Start from wherever the answer is right now, so a click in mid-animation reverses smoothly.
    const startHeight = details.open ? body.getBoundingClientRect().height : 0
    const startOpacity = details.open ? Number(getComputedStyle(body).opacity) : 0
    running?.cancel()

    body.style.overflow = 'hidden'
    let endHeight = 0
    if (closeNow) {
      closing = true
      details.classList.add('closing')
    } else {
      closing = false
      details.classList.remove('closing')
      details.open = true
      endHeight = body.getBoundingClientRect().height // the answer's natural height, now rendered
    }

    const animation = body.animate(
      [
        { height: `${startHeight}px`, opacity: startOpacity },
        { height: `${endHeight}px`, opacity: closeNow ? 0 : 1 }
      ],
      { duration: closeNow ? CLOSE_MS : OPEN_MS, easing: EASING, fill: 'forwards' }
    )
    running = animation
    animation.onfinish = () => {
      if (running === animation) settle(!closeNow)
    }
  })
}

document.querySelectorAll<HTMLDetailsElement>('.faq details').forEach(enhance)
