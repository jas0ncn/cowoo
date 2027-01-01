import discordLogo from '@/assets/brands/discord.svg?url'
import larkLogo from '@/assets/brands/lark.svg?url'
import slackLogo from '@/assets/brands/slack.svg?url'
import telegramLogo from '@/assets/brands/telegram.svg?url'
import weixinLogo from '@/assets/brands/weixin.svg?url'
import { cn } from '@/lib/class-names'

const LOGOS = {
  feishu: larkLogo,
  weixin: weixinLogo,
  telegram: telegramLogo,
  slack: slackLogo,
  discord: discordLogo
} as const

export function ConnectorBrandIcon({
  brand,
  className
}: {
  readonly brand: keyof typeof LOGOS
  readonly className?: string
}) {
  return (
    <img
      src={LOGOS[brand]}
      alt=""
      aria-hidden="true"
      draggable={false}
      className={cn('size-4 shrink-0 object-contain', className)}
    />
  )
}
