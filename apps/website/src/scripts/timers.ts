import { duration } from '../components/chat/duration'

// Live timers in the activity dock.
// Counting starts when the surrounding [data-reveal] block scrolls into view, or at page load for
// timers outside one, and only runs when motion is allowed. Otherwise the initial text stays.
const timers = document.querySelectorAll<HTMLElement>('[data-timer]')

if (timers.length > 0 && document.documentElement.classList.contains('motion')) {
  const pageStart = performance.now()
  setInterval(() => {
    const now = performance.now()
    for (const timer of timers) {
      const scope = timer.closest<HTMLElement>('[data-reveal]')
      const startedAt = scope ? Number(scope.dataset.visibleAt) : pageStart
      if (Number.isNaN(startedAt)) continue
      timer.textContent = duration(
        Number(timer.dataset.from ?? 0) + Math.floor((now - startedAt) / 1000)
      )
    }
  }, 1000)
}
