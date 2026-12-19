import { JellyAvatar, type JellyActivity } from '@/components/avatar/JellyAvatar'
import { cn } from '@/lib/class-names'
import './woo-avatar.css'

interface ChiefAvatarProps {
  readonly className?: string
  readonly activity?: JellyActivity
  readonly still?: boolean
}

export function ChiefAvatar({ className, activity = 'idle', still }: ChiefAvatarProps) {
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
