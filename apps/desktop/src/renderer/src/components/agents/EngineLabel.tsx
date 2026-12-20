import { engineDisplayName, type EngineKind } from '@cowoo/shared'
import antigravity from '@lobehub/icons-static-svg/icons/antigravity-color.svg?url'
import claude from '@lobehub/icons-static-svg/icons/claudecode-color.svg?url'
import codebuddy from '@lobehub/icons-static-svg/icons/codebuddy-color.svg?url'
import codex from '@lobehub/icons-static-svg/icons/codex-color.svg?url'
import cursor from '@lobehub/icons-static-svg/icons/cursor.svg?url'
import deepseek from '@lobehub/icons-static-svg/icons/deepseek-color.svg?url'
import opencode from '@lobehub/icons-static-svg/icons/opencode.svg?url'
import pi from '@lobehub/icons-static-svg/icons/pi.svg?url'
import trae from '@lobehub/icons-static-svg/icons/trae-color.svg?url'
import { Bot } from 'lucide-react'
import { useTranslation } from 'react-i18next'
import { cn } from '@/lib/class-names'

const engineIcons = {
  claude,
  codex,
  antigravity,
  pi,
  opencode,
  cursor,
  deepseek_harness: deepseek,
  codebuddy,
  trae,
  acp_custom: null
} satisfies Record<Exclude<EngineKind, `custom:${string}`>, string | null>

export function EngineIcon({ engine, className }: { engine: EngineKind; className?: string }) {
  const iconClass = cn('size-[1.15em] shrink-0', className)
  const src = engineIcons[engine as keyof typeof engineIcons]
  if (!src) return <Bot aria-hidden="true" className={iconClass} />
  if (engine === 'pi' || engine === 'opencode' || engine === 'cursor') {
    return (
      <span
        aria-hidden="true"
        className={cn(iconClass, 'inline-block bg-current')}
        style={{ mask: `url("${src}") center / contain no-repeat` }}
      />
    )
  }
  return <img src={src} alt="" className={iconClass} />
}

export function EngineLabel({ engine, className }: { engine: EngineKind; className?: string }) {
  const { t } = useTranslation()
  const name = engine.startsWith('custom:') ? engineDisplayName(engine) : t(`engineNames.${engine}`)
  return (
    <span className={cn('inline-flex max-w-full min-w-0 items-center gap-1.5', className)}>
      <EngineIcon engine={engine} />
      <span className="truncate" title={name}>
        {name}
      </span>
    </span>
  )
}
