const link = document.querySelector<HTMLAnchorElement>('.pronunciation')

if (link) {
  const audio = new Audio()
  audio.preload = 'none'
  audio.src = link.href
  link.addEventListener('click', (event) => {
    if (event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return
    event.preventDefault()
    audio.currentTime = 0
    audio.play().catch(() => window.location.assign(link.href))
  })
}
