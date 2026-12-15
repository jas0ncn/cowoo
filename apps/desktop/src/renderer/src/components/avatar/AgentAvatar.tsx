import {
  AVATAR_COLOR_KEYS,
  AVATAR_SHAPES,
  type AvatarAppearance,
  readAvatarAppearance,
  type Agent
} from '@cowoo/shared'
import { memo, type CSSProperties } from 'react'
import { cn } from '@/lib/class-names'
import { observeAvatar } from './avatar-motion'
import './agent-avatar.css'

const AVATAR_TONES = {
  sky: 'text-[oklch(0.5_0.16_247)] dark:text-[oklch(0.78_0.14_247)]',
  strawberry: 'text-[oklch(0.5_0.16_21)] dark:text-[oklch(0.78_0.14_21)]',
  mango: 'text-[oklch(0.5_0.16_70)] dark:text-[oklch(0.78_0.14_70)]',
  mint: 'text-[oklch(0.5_0.16_168)] dark:text-[oklch(0.78_0.14_168)]',
  grape: 'text-[oklch(0.5_0.16_306)] dark:text-[oklch(0.78_0.14_306)]',
  tangerine: 'text-[oklch(0.5_0.16_45)] dark:text-[oklch(0.78_0.14_45)]',
  lagoon: 'text-[oklch(0.5_0.16_219)] dark:text-[oklch(0.78_0.14_219)]',
  raspberry: 'text-[oklch(0.5_0.16_351)] dark:text-[oklch(0.78_0.14_351)]',
  lemon: 'text-[oklch(0.5_0.16_96)] dark:text-[oklch(0.78_0.14_96)]',
  blueberry: 'text-[oklch(0.5_0.16_275)] dark:text-[oklch(0.78_0.14_275)]',
  peach: 'text-[oklch(0.5_0.16_33)] dark:text-[oklch(0.78_0.14_33)]',
  apple: 'text-[oklch(0.5_0.16_139)] dark:text-[oklch(0.78_0.14_139)]'
} satisfies Record<(typeof AVATAR_COLOR_KEYS)[number], string>

type AvatarAgent = Pick<Agent, 'id' | 'name' | 'scope'> & Partial<Pick<Agent, 'config'>>

export function agentToneClass(agent: AvatarAgent) {
  const { tone } = readAvatarAppearance(agent.config?.avatar, agent.id)
  return AVATAR_TONES[AVATAR_COLOR_KEYS[tone]!]
}

export function avatarColorPosition(tone: number) {
  return (tone * 100) / (AVATAR_COLOR_KEYS.length - 1) + '%'
}

const sizes = { sm: 'size-8', md: 'size-9', lg: 'size-10' }
const poses = {
  dome: [-12, 1, 1, 12, 9, 3],
  cube: [-5, -1, 1, 12, 10, 4],
  prism: [-5, 4, 0.86, 6, 5, 6],
  cylinder: [3, 2, 1, 11, 9, -4],
  pyramid: [-9, 7, 1.04, 4, 4, 4],
  sphere: [-6, -1, 1.02, 13, 10, 7]
} as const satisfies Record<AvatarAppearance['shape'], number[]>

interface AgentAvatarProps {
  agent: AvatarAgent
  size?: keyof typeof sizes
  className?: string
  activity?: 'idle' | 'thinking' | 'working' | 'waiting'
  preview?: AvatarAppearance
}

export const AgentAvatar = memo(function AgentAvatar({
  agent,
  size = 'md',
  className,
  activity = 'idle',
  preview
}: AgentAvatarProps) {
  const { shape, tone } = preview ?? readAvatarAppearance(agent.config?.avatar, agent.id)
  const working = activity === 'working'
  const thinking = activity === 'thinking'
  const [left, top, scale, dx, dy, angle] = poses[shape]
  const center = shape === 'pyramid' ? left : left * 0.35

  // The atlas has one row per shape and one column per palette entry.
  const style = {
    '--body-x': avatarColorPosition(tone),
    '--body-y': (AVATAR_SHAPES.indexOf(shape) * 100) / (AVATAR_SHAPES.length - 1) + '%',
    '--left': activity === 'idle' ? left : center,
    '--center': center,
    '--top': working ? 10 + top * 0.5 : thinking ? top - 6 : top,
    '--angle': working ? 0 : thinking ? -7 : angle,
    '--blink-delay': `-${(tone * 0.63 + agent.id.length * 0.37) % 6}s`,
    '--scale': scale,
    '--dx': dx,
    '--dy': dy
  } as CSSProperties

  return (
    <span
      key={activity}
      ref={preview ? undefined : observeAvatar}
      data-slot="agent-avatar"
      data-shape={shape}
      data-activity={activity}
      aria-hidden="true"
      className={cn(
        'agent-avatar relative inline-block shrink-0 select-none',
        sizes[size],
        AVATAR_TONES[AVATAR_COLOR_KEYS[tone]!],
        className
      )}
      style={style}
      onClick={
        preview
          ? undefined
          : (event) => {
              if (window.matchMedia('(prefers-reduced-motion: reduce)').matches) return

              event.currentTarget.firstElementChild?.animate(
                [1, 0.82, 1.13, 0.94, 1.03, 1].map((y) => ({
                  transform: `scale(${1 / Math.sqrt(y)},${y})`,
                  easing: 'ease-in-out'
                })),
                520
              )
            }
      }
    >
      <span className="jelly-bounce">
        <span className="jelly-body">
          <span className="jelly-face">
            <span />
            <span />
          </span>
        </span>
      </span>
      {working && (
        <span className="jelly-keyboard">
          {[0, 0.87, 0.36, 1.29, 0.57, 1.07, 0.17, 0.72].map((delay) => (
            <span key={delay} style={{ animationDelay: delay - 1.52 + 's' }} />
          ))}
        </span>
      )}
    </span>
  )
})
