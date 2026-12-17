import { useEffect, useState } from 'react'

const frames = [
  { beat: 0, phase: 'shortcut', duration: 1200 },
  { beat: 1, phase: 'toolbar', duration: 750 },
  { beat: 1, phase: 'card', duration: 950 },
  { beat: 2, phase: 'locked', duration: 1300 },
  { beat: 3, phase: 'typing', duration: 800 },
  { beat: 3, phase: 'reply', duration: 1600 },
  { beat: 4, phase: 'hold', duration: 1200 }
] as const
const stillFrames = [0, 2, 3, 5, 6]

export function useScreenSnapGuideLoop() {
  const [motion] = useState(() => window.matchMedia('(prefers-reduced-motion: reduce)'))
  const [reduced, setReduced] = useState(motion.matches)
  const [manual, setManual] = useState<number>()
  const [index, setIndex] = useState(0)
  const [hidden, setHidden] = useState(document.hidden)

  useEffect(() => {
    function update() {
      setReduced(motion.matches)
      setManual(undefined)
    }
    motion.addEventListener('change', update)
    return () => motion.removeEventListener('change', update)
  }, [motion])

  useEffect(() => {
    if (reduced || manual !== undefined) return
    let remaining: number = frames[index]!.duration
    let started = 0
    let timer: ReturnType<typeof setTimeout> | undefined
    function refresh() {
      setHidden(document.hidden)
      if (document.hidden) {
        if (timer !== undefined) remaining -= performance.now() - started
        clearTimeout(timer)
        timer = undefined
      } else if (timer === undefined) {
        started = performance.now()
        timer = setTimeout(() => setIndex((index + 1) % frames.length), remaining)
      }
    }
    refresh()
    document.addEventListener('visibilitychange', refresh)
    return () => {
      clearTimeout(timer)
      document.removeEventListener('visibilitychange', refresh)
    }
  }, [index, manual, reduced])

  const frame = frames[reduced ? 6 : (manual ?? index)]!
  function inspect(beat: number) {
    if (reduced) return
    if (manual !== undefined && frame.beat === beat) {
      setIndex(frames.findIndex((item) => item.beat === beat))
      setManual(undefined)
    } else {
      setManual(stillFrames[beat])
    }
  }

  return { ...frame, hidden, reduced, paused: manual !== undefined, inspect }
}
