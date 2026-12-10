// Scroll reveals: add .is-visible once a [data-reveal] block nears the viewport.
const reveals = document.querySelectorAll<HTMLElement>('[data-reveal]')

if (document.documentElement.classList.contains('motion') && 'IntersectionObserver' in window) {
  const observer = new IntersectionObserver(
    (entries) => {
      for (const entry of entries) {
        if (!entry.isIntersecting) continue
        entry.target.classList.add('is-visible')
        // Timers inside the block start counting from this moment (see timers.ts).
        ;(entry.target as HTMLElement).dataset.visibleAt = String(performance.now())
        observer.unobserve(entry.target)
      }
    },
    { rootMargin: '0px 0px -12% 0px', threshold: 0 }
  )
  reveals.forEach((element) => observer.observe(element))
} else {
  reveals.forEach((element) => element.classList.add('is-visible'))
}
