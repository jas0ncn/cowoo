import { JellyAvatar, type JellyActivity } from '@/components/avatar/JellyAvatar'
import { cn } from '@/lib/class-names'
import './woo-avatar.css'

interface WooAvatarProps {
  readonly className?: string
  readonly activity?: JellyActivity
  readonly still?: boolean
}

export function WooAvatar({ className, activity = 'idle', still }: WooAvatarProps) {
  return (
    <JellyAvatar
      shape="woo"
      activity={activity}
      still={still}
      className={cn('woo-avatar size-9', className)}
    >
      <span className="woo-star" />
    </JellyAvatar>
  )
}
