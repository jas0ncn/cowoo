import { AVATAR_COLOR_KEYS, AVATAR_SHAPES, type Agent, type AvatarAppearance } from '@cowoo/shared'
import type { CSSProperties } from 'react'
import { Pencil } from 'lucide-react'
import { useTranslation } from 'react-i18next'
import { AgentAvatar, avatarColorPosition } from '@/components/avatar/AgentAvatar'
import { Button } from '@/components/ui/button'
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover'

export function AgentAvatarEditor({
  agent,
  avatar,
  onChange
}: {
  agent: Pick<Agent, 'id' | 'scope' | 'name'>
  avatar: AvatarAppearance
  onChange: (avatar: AvatarAppearance) => void
}) {
  const { t } = useTranslation()
  return (
    <Popover>
      <PopoverTrigger asChild>
        <Button
          variant="ghost"
          className="group relative size-18 shrink-0 p-0"
          aria-label={t('agent.editAvatar')}
          title={t('agent.editAvatar')}
        >
          <AgentAvatar agent={agent} preview={avatar} className="size-full" />
          <span className="absolute -right-0.5 -bottom-0.5 grid size-5 place-items-center rounded-full border border-border bg-card text-muted-foreground transition group-hover:text-foreground">
            <Pencil className="size-2.5" />
          </span>
        </Button>
      </PopoverTrigger>
      <PopoverContent align="start" className="w-auto space-y-3 p-3">
        <div className="grid grid-cols-3 gap-1.5">
          {AVATAR_SHAPES.map((shape) => (
            <Button
              key={shape}
              variant="ghost"
              aria-label={t(`avatarShapes.${shape}`)}
              title={t(`avatarShapes.${shape}`)}
              aria-pressed={shape === avatar.shape}
              className="size-12 p-1 aria-pressed:bg-accent aria-pressed:ring-2 aria-pressed:ring-ring"
              onClick={() => onChange({ ...avatar, shape })}
            >
              <AgentAvatar agent={agent} preview={{ ...avatar, shape }} size="lg" />
            </Button>
          ))}
        </div>
        <div className="grid grid-cols-4 justify-items-center gap-1.5">
          {AVATAR_COLOR_KEYS.map((key, tone) => (
            <Button
              key={key}
              size="icon"
              variant="link"
              className="jelly-swatch relative overflow-hidden rounded-full hover:brightness-105 aria-pressed:ring-2 aria-pressed:ring-foreground aria-pressed:ring-offset-2 aria-pressed:ring-offset-popover"
              style={{ '--body-x': avatarColorPosition(tone) } as CSSProperties}
              aria-label={t(`avatarColors.${key}`)}
              title={t(`avatarColors.${key}`)}
              aria-pressed={tone === avatar.tone}
              onClick={() => onChange({ ...avatar, tone })}
            />
          ))}
        </div>
      </PopoverContent>
    </Popover>
  )
}
