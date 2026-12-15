import { observeAvatar } from '../../../desktop/src/renderer/src/components/avatar/avatar-motion'

const reducedMotion = window.matchMedia('(prefers-reduced-motion: reduce)')
const avatars = document.querySelectorAll<HTMLSpanElement>('.agent-avatar')

avatars.forEach((avatar, index) => {
  // Stagger blink phases across instances so same-tone avatars do not blink in lockstep.
  avatar.style.setProperty('--blink-delay', `-${((index * 1.13 + 0.37) % 6.4).toFixed(2)}s`)
  observeAvatar(avatar)
})

document.addEventListener('click', (event) => {
  if (reducedMotion.matches) return
  const avatar = (event.target as Element | null)?.closest<HTMLSpanElement>('.agent-avatar')
  if (!avatar) return

  avatar.firstElementChild?.animate(
    [1, 0.82, 1.13, 0.94, 1.03, 1].map((y) => ({
      transform: `scale(${1 / Math.sqrt(y)},${y})`,
      easing: 'ease-in-out'
    })),
    520
  )
})
