const LOCALE_STORAGE_KEY = 'cowoo.locale'

// Nav hairline appears once the page scrolls.
const nav = document.querySelector<HTMLElement>('.nav')
if (nav) {
  const update = () => nav.classList.toggle('scrolled', window.scrollY > 8)
  update()
  addEventListener('scroll', update, { passive: true })
}

// Language switcher: close on outside click or Escape, and remember an explicit choice so the
// root page does not redirect a visitor who picked English on purpose.
const switcher = document.querySelector<HTMLDetailsElement>('[data-lang-switcher]')
if (switcher) {
  document.addEventListener('click', (event) => {
    if (!switcher.contains(event.target as Node)) switcher.open = false
  })
  switcher.addEventListener('keydown', (event) => {
    if (event.key !== 'Escape') return
    switcher.open = false
    switcher.querySelector('summary')?.focus()
  })
  switcher.addEventListener('click', (event) => {
    const link = (event.target as Element).closest<HTMLAnchorElement>('a[data-locale-path]')
    if (!link) return
    try {
      localStorage.setItem(LOCALE_STORAGE_KEY, link.dataset.localePath ?? '')
    } catch {
      // Storage can be blocked; the link still navigates.
    }
  })
}

// Card spotlight follows the pointer.
document.addEventListener(
  'pointermove',
  (event) => {
    const card = (event.target as Element).closest<HTMLElement>('[data-spot]')
    if (!card) return
    const rect = card.getBoundingClientRect()
    card.style.setProperty('--mx', `${event.clientX - rect.left}px`)
    card.style.setProperty('--my', `${event.clientY - rect.top}px`)
  },
  { passive: true }
)
