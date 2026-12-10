import {
  AVATAR_COLOR_KEYS,
  AVATAR_TEXT_LIMIT,
  limitAvatarText,
  type Agent,
  type AvatarAppearance
} from '@cowoo/shared'
import { Camera, Check, Pencil } from 'lucide-react'
import { useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { AgentAvatar, AVATAR_TONES } from '@/components/sidebar/AgentAvatar'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover'
import { cn } from '@/lib/class-names'

async function makeThumbnail(file: File): Promise<string> {
  const bitmap = await createImageBitmap(file)
  try {
    const canvas = document.createElement('canvas')
    canvas.width = canvas.height = 128
    const edge = Math.min(bitmap.width, bitmap.height)
    const ctx = canvas.getContext('2d')
    if (!ctx) throw new Error('Canvas unavailable')
    ctx.drawImage(
      bitmap,
      (bitmap.width - edge) / 2,
      (bitmap.height - edge) / 2,
      edge,
      edge,
      0,
      0,
      128,
      128
    )
    return canvas.toDataURL('image/webp', 0.85)
  } finally {
    bitmap.close()
  }
}

export function AgentAvatarEditor({
  agent,
  avatar,
  onChange,
  onLoading
}: {
  agent: Pick<Agent, 'id' | 'scope' | 'name'>
  avatar: AvatarAppearance
  onChange: (avatar: AvatarAppearance) => void
  onLoading: (loading: boolean) => void
}) {
  const { t } = useTranslation()
  const input = useRef<HTMLInputElement>(null)
  const [error, setError] = useState('')
  const [composition, setComposition] = useState<string | null>(null)
  async function upload(file?: File) {
    if (!file) return
    setError('')
    if (
      file.size > 8 * 1024 * 1024 ||
      !['image/png', 'image/jpeg', 'image/webp'].includes(file.type)
    ) {
      setError(t('agent.avatarFileError'))
      return
    }
    onLoading(true)
    try {
      onChange({ ...avatar, image: await makeThumbnail(file) })
    } catch {
      setError(t('agent.avatarFileError'))
    } finally {
      onLoading(false)
    }
  }
  return (
    <Popover>
      <input
        type="file"
        ref={input}
        hidden
        accept="image/png,image/jpeg,image/webp"
        onChange={(e) => {
          const file = e.target.files?.[0]
          e.target.value = ''
          void upload(file)
        }}
      />
      <PopoverTrigger asChild>
        <Button
          type="button"
          variant="ghost"
          className="group relative size-14 shrink-0 rounded-[28%] p-0"
          aria-label={t('agent.editAvatar', 'Edit avatar')}
          title={t('agent.editAvatar', 'Edit avatar')}
        >
          <AgentAvatar
            agent={{ ...agent, config: { avatar } }}
            size="lg"
            className="size-full text-xl"
          />
          <span className="absolute -right-0.5 -bottom-0.5 grid size-5 place-items-center rounded-full border border-border bg-card text-muted-foreground transition group-hover:text-foreground">
            <Pencil className="size-2.5" />
          </span>
        </Button>
      </PopoverTrigger>
      <PopoverContent align="start" className="w-auto space-y-3 p-3">
        <Button
          type="button"
          size="xs"
          variant="outline"
          className="w-full"
          onClick={() => input.current?.click()}
        >
          <Camera className="size-3.5" />
          {t('agent.uploadAvatar')}
        </Button>
        {avatar.image ? (
          <Button
            type="button"
            size="xs"
            variant="ghost"
            className="w-full"
            onClick={() => onChange({ ...avatar, image: undefined })}
          >
            {t('agent.useTextAvatar')}
          </Button>
        ) : (
          <div className="space-y-2">
            <Input
              className="h-7 text-center"
              aria-label={t('agent.avatarText')}
              placeholder={t('agent.avatarText')}
              title={t('agent.avatarTextLimit', { count: AVATAR_TEXT_LIMIT })}
              value={composition ?? avatar.text}
              onCompositionStart={(event) => setComposition(event.currentTarget.value)}
              onCompositionEnd={(event) => {
                setComposition(null)
                onChange({ ...avatar, text: limitAvatarText(event.currentTarget.value) })
              }}
              onChange={(event) => {
                const { value } = event.currentTarget
                if (composition !== null) setComposition(value)
                else onChange({ ...avatar, text: limitAvatarText(value) })
              }}
            />
            <div className="grid grid-cols-5 gap-1.5">
              {AVATAR_COLOR_KEYS.map((key, tone) => (
                <Button
                  key={key}
                  type="button"
                  size="icon-xs"
                  variant="link"
                  className={cn('rounded-full bg-current hover:opacity-80', AVATAR_TONES[key])}
                  aria-label={t(`avatarColors.${key}`)}
                  title={t(`avatarColors.${key}`)}
                  aria-pressed={avatar.tone === tone}
                  onClick={() => onChange({ ...avatar, tone })}
                >
                  {avatar.tone === tone && <Check className="size-3 text-white dark:text-black" />}
                </Button>
              ))}
            </div>
          </div>
        )}
        {error && (
          <p role="alert" className="max-w-48 text-xs text-destructive">
            {error}
          </p>
        )}
      </PopoverContent>
    </Popover>
  )
}
