import chiefAvatar from '@/assets/chief-avatar.svg?url'
import { cn } from '@/lib/class-names'

interface ChiefAvatarProps {
  readonly className?: string
}

export function ChiefAvatar({ className }: ChiefAvatarProps) {
  return (
    <img
      src={chiefAvatar}
      alt=""
      aria-hidden="true"
      draggable={false}
      className={cn('size-9 shrink-0 select-none rounded-[28%]', className)}
    />
  )
}
