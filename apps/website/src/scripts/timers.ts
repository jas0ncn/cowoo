// Live timers on running agent messages, like the Stop / dots / timer status in the desktop app.
// Counting starts when the surrounding [data-reveal] block scrolls into view, or at page load for
// timers outside one, and only runs when motion is allowed. Otherwise the initial text stays.
const timers = document.querySelectorAll<HTMLElement>('[data-timer]')

// Same format as formatDuration() in the desktop app's step-summary-formatter.ts.
function format(total: number): string {
  if (total < 60) return `${total}s`
  const minutes = Math.floor(total / 60)
  const rest = total % 60
  return rest > 0 ? `${minutes}m ${rest}s` : `${minutes}m`
}

if (timers.length > 0 && document.documentElement.classList.contains('motion')) {
  const pageStart = performance.now()
  setInterval(() => {
    const now = performance.now()
    for (const timer of timers) {
      const scope = timer.closest<HTMLElement>('[data-reveal]')
      const startedAt = scope ? Number(scope.dataset.visibleAt) : pageStart
      if (Number.isNaN(startedAt)) continue
      timer.textContent = format(
        Number(timer.dataset.from ?? 0) + Math.floor((now - startedAt) / 1000)
      )
    }
  }, 1000)
}
