import { useRef, useState } from 'react'
import { flushSync } from 'react-dom'

function moveFrom(element: HTMLElement, before: DOMRect) {
  const after = element.getBoundingClientRect()
  const dy = before.top + before.height / 2 - after.top - after.height / 2
  const scale = before.width / after.width
  return element.animate(
    [{ transform: `translateY(${dy}px) scale(${scale})` }, { transform: 'none' }],
    { duration: 520, easing: 'cubic-bezier(.22, 1, .36, 1)' }
  )
}

export function useWooStep() {
  const panel = useRef<HTMLDivElement>(null)
  const [step, setStep] = useState(-1)
  const [arriving, setArriving] = useState(true)
  const [moving, setMoving] = useState(false)
  async function goTo(target: number) {
    const root = panel.current
    if (!root || moving) return
    const avatar = root.querySelector<HTMLElement>('.woo-landing')
    const footer = root.querySelector<HTMLElement>('.woo-actions')
    const bubble = root.querySelector<HTMLElement>('.woo-speech')
    if (
      !avatar ||
      !footer ||
      !bubble ||
      window.matchMedia('(prefers-reduced-motion: reduce)').matches
    ) {
      setArriving(false)
      setStep(target)
      return
    }
    setMoving(true)
    const direction = target > step ? 1 : -1
    root.style.setProperty('--woo-direction', String(direction))
    const oldAvatar = avatar.getBoundingClientRect()
    const oldFooter = footer.getBoundingClientRect()
    const exit = { duration: 200, easing: 'ease-in', fill: 'forwards' } as const
    const switchingIntro = step === -1 || target === -1
    const hideActions = switchingIntro
      ? footer.animate([{ opacity: 1 }, { opacity: 0 }], exit)
      : undefined
    const close = bubble.animate(
      [
        { opacity: 1, transform: 'none' },
        { opacity: 0, transform: 'scale(.68) translateY(-8px)' }
      ],
      exit
    )
    root.querySelector('fieldset')?.animate(
      [
        { opacity: 1, translate: '0' },
        { opacity: 0, translate: `${-direction * 52}px` }
      ],
      exit
    )
    await close.finished.catch(() => {})
    if (!root.isConnected) {
      setMoving(false)
      return
    }
    flushSync(() => {
      setArriving(false)
      setStep(target)
    })
    if (hideActions) {
      hideActions.cancel()
      footer.animate(
        [
          { opacity: 0, translate: '0 8px' },
          { opacity: 1, translate: '0' }
        ],
        { duration: 320, delay: 150, fill: 'backwards' }
      )
    } else moveFrom(footer, oldFooter)
    const resize = moveFrom(avatar, oldAvatar)
    await resize.finished.catch(() => {})
    setMoving(false)
  }
  return { panel, step, goTo, arriving, moving }
}
