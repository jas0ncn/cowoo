const entryMs = 600
const orbitMs = 1250
const duration = entryMs + orbitMs
const orbit = 'A 100 72 0 0 1 0 144 A 100 72 0 0 1 0 0'

export function flyWooStar(trail: SVGPathElement, star: HTMLElement) {
  const start = -window.innerWidth / 2 - 20
  const entry = `M ${start} 104 C ${start * 0.62} -48 ${start * 0.28} 0 0 0`
  trail.setAttribute('d', entry)
  const approach = trail.getTotalLength()
  trail.setAttribute('d', entry + ' ' + orbit)
  const total = trail.getTotalLength()
  const loop = total - approach

  // Match the entry's final speed to the orbit's initial speed on every window width.
  const joinSpeed = (1.4 * loop) / orbitMs
  function distance(ms: number) {
    if (ms < entryMs) {
      const remaining = 1 - Math.max(0, ms) / entryMs
      return approach * (1 - remaining ** 2) - joinSpeed * entryMs * remaining * (1 - remaining)
    }
    const t = Math.min(1, (ms - entryMs) / orbitMs)
    return approach + loop * (1.4 * t - 0.1 * t ** 2 - 0.3 * t ** 4)
  }

  // Sample once. The tail follows the same path a few frames behind the star.
  const positions: Keyframe[] = []
  const strokes: Keyframe[] = []
  for (let ms = 0; ms <= duration; ms += 10) {
    const head = distance(ms)
    const tail = distance(ms - 86)
    const { x, y } = trail.getPointAtLength(head)
    positions.push({ transform: `translate(${x}px, ${y}px)` })
    strokes.push({ strokeDashoffset: -tail, strokeDasharray: `${head - tail} ${total}` })
  }
  star.style.animation = 'none'
  const flight = star.animate(positions, duration)
  const light = trail.animate(strokes, duration)
  flight.onfinish = () => star.style.removeProperty('animation')
  return () => {
    flight.cancel()
    light.cancel()
    star.style.removeProperty('animation')
  }
}
