import { useLayoutEffect, useRef } from 'react'
import { useTranslation } from 'react-i18next'
import { WooAvatar } from '../WooAvatar'
import { flyWooStar } from './woo-flight'
import './woo-entrance.css'

export function WooEntrance({
  arriving,
  intro,
  question
}: {
  arriving: boolean
  intro: boolean
  question: string
}) {
  const { t } = useTranslation()
  const landing = useRef<HTMLDivElement>(null)
  const trail = useRef<SVGPathElement>(null)
  useLayoutEffect(() => {
    const star = landing.current?.querySelector<HTMLElement>('.woo-star')
    if (!star || !trail.current || window.matchMedia('(prefers-reduced-motion: reduce)').matches)
      return
    return flyWooStar(trail.current, star)
  }, [arriving])
  return (
    <div className={arriving ? 'woo-arrival text-center' : 'text-center'}>
      <div className="relative mx-auto flex w-fit items-center justify-center">
        {arriving && (
          <svg
            aria-hidden
            className="woo-trail pointer-events-none absolute top-[13%] -translate-y-1/2 overflow-visible"
            width="360"
            height="200"
            viewBox="-180 -100 360 200"
          >
            <path
              ref={trail}
              fill="none"
              stroke="currentColor"
              strokeWidth="2.5"
              strokeLinecap="round"
              strokeDasharray="0 10000"
            />
          </svg>
        )}
        <div ref={landing} className="woo-landing relative flex">
          <WooAvatar className={intro ? 'size-32' : 'size-20'} />
        </div>
      </div>
      <div
        key={intro ? 'intro' : question}
        className="woo-speech relative mx-auto mt-5 w-fit rounded-[1.6rem] border border-border/60 bg-card px-6 py-4 shadow-lg shadow-blue-500/5"
      >
        <h2 aria-live="polite" className="text-xl font-semibold tracking-tight">
          {intro ? t('woo.greeting') : question}
        </h2>
        {intro && (
          <p className="mx-auto mt-2 max-w-80 text-sm leading-relaxed text-muted-foreground">
            {t('wooSetup.intro')}
          </p>
        )}
      </div>
    </div>
  )
}
