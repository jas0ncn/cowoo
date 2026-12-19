import type { CSSProperties, ReactNode } from 'react'
import { cn } from '@/lib/class-names'
import { observeAvatar } from './avatar-motion'
import './agent-avatar.css'

export type JellyActivity = 'idle' | 'thinking' | 'working' | 'waiting'

interface JellyAvatarProps {
  shape: string
  activity: JellyActivity
  className?: string
  style?: CSSProperties
  still?: boolean
  children?: ReactNode
}

export function JellyAvatar({
  shape,
  activity,
  className,
  style,
  still,
  children
}: JellyAvatarProps) {
  return (
    <span
      key={activity}
      ref={still ? undefined : observeAvatar}
      data-slot="agent-avatar"
      data-shape={shape}
      data-activity={activity}
      aria-hidden="true"
      className={cn('agent-avatar relative inline-block shrink-0 select-none', className)}
      style={style}
      onClick={
        still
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
      {children}
      {activity === 'working' && (
        <span className="jelly-keyboard">
          {[0, 0.87, 0.36, 1.29, 0.57, 1.07, 0.17, 0.72].map((delay) => (
            <span key={delay} style={{ animationDelay: delay - 1.52 + 's' }} />
          ))}
        </span>
      )}
    </span>
  )
}
