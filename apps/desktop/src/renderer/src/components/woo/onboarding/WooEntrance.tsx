import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { WooAvatar } from '../WooAvatar'
import star from '../woo-star.svg'
import './woo-entrance.css'

const flight = {
  dur: '2.1s',
  calcMode: 'spline',
  keyTimes: '0;1',
  keySplines: '0.17 0.6 0.58 1',
  fill: 'freeze'
}

function arrivalPath() {
  const start = -window.innerWidth / 2 - 20
  return `M ${start} 56 C ${start * 0.62} -96 ${start * 0.28} -48 0 -48 A 118 56 0 0 1 0 64 A 118 56 0 0 1 0 -48`
}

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
  // Keep the flight continuous if the window resizes during the introduction.
  const [path] = useState(arrivalPath)
  return (
    <div className={arriving ? 'woo-arrival text-center' : 'text-center'}>
      <div className="relative mx-auto flex w-fit items-center justify-center">
        {arriving && (
          <svg
            aria-hidden
            className="woo-trail pointer-events-none absolute overflow-visible"
            width="360"
            height="200"
            viewBox="-180 -100 360 200"
          >
            <path
              d={path}
              fill="none"
              stroke="currentColor"
              strokeWidth="2.5"
              strokeLinecap="round"
              pathLength="1"
              strokeDasharray="0.057 1"
            >
              <animate {...flight} attributeName="stroke-dashoffset" values="0.057;-0.943" />
            </path>
            <image href={star} x="-16" y="-16" width="32" height="32">
              <animateMotion {...flight} path={path} keyPoints="0;1" />
            </image>
          </svg>
        )}
        <div className="woo-landing relative flex">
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
