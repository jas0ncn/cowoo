import { AVATAR_COLOR_KEYS, limitAvatarText, readAvatarAppearance, type Agent } from '@cowoo/shared'
import { Sparkles } from 'lucide-react'
import { memo } from 'react'
import { cn } from '@/lib/class-names'

export const AVATAR_TONES = {
  blue: 'text-[oklch(0.488_0.243_264.376)] dark:text-[oklch(0.75_0.14_264.376)]',
  green: 'text-[oklch(0.55_0.16_160)] dark:text-[oklch(0.76_0.14_160)]',
  orange: 'text-[oklch(0.58_0.17_38)] dark:text-[oklch(0.77_0.14_38)]',
  purple: 'text-[oklch(0.54_0.18_305)] dark:text-[oklch(0.76_0.14_305)]',
  teal: 'text-[oklch(0.54_0.15_215)] dark:text-[oklch(0.76_0.12_215)]',
  red: 'text-[oklch(0.51_0.19_24)] dark:text-[oklch(0.75_0.16_24)]',
  pink: 'text-[oklch(0.53_0.17_350)] dark:text-[oklch(0.77_0.14_350)]',
  amber: 'text-[oklch(0.52_0.12_75)] dark:text-[oklch(0.80_0.13_75)]',
  lime: 'text-[oklch(0.51_0.13_120)] dark:text-[oklch(0.79_0.16_120)]',
  slate: 'text-[oklch(0.48_0.05_250)] dark:text-[oklch(0.76_0.05_250)]'
} satisfies Record<(typeof AVATAR_COLOR_KEYS)[number], string>

// Hue/chroma anchors for avatar gradients, matching AVATAR_TONES.
const TONE_HUES = {
  blue: [264.376, 0.2],
  green: [160, 0.15],
  orange: [38, 0.17],
  purple: [305, 0.18],
  teal: [215, 0.14],
  red: [24, 0.19],
  pink: [350, 0.17],
  amber: [75, 0.15],
  lime: [120, 0.15],
  slate: [250, 0.04]
} satisfies Record<(typeof AVATAR_COLOR_KEYS)[number], readonly [number, number]>

// Keep name-based colors stable for avatars without a saved tone.
const DEFAULT_AGENT_TONES = ['green', 'orange', 'purple', 'teal'] as const

const SIZE_CLASSES = {
  sm: 'size-8 text-sm',
  md: 'size-9 text-base',
  lg: 'size-10 text-lg'
} as const

function hashString(value: string): number {
  let hash = 0
  for (let i = 0; i < value.length; i += 1) {
    hash = (hash * 31 + value.charCodeAt(i)) >>> 0
  }
  return hash
}

function getInitials(name: string): string {
  const cleaned = name.replace(/[^A-Za-z0-9]/g, '')
  if (cleaned.length <= 2) {
    return cleaned.toUpperCase() || '?'
  }
  return cleaned.slice(0, 2).toUpperCase()
}

interface AgentAvatarProps {
  readonly agent: Pick<Agent, 'id' | 'name' | 'scope'> & Partial<Pick<Agent, 'config'>>
  readonly size?: 'sm' | 'md' | 'lg'
  readonly className?: string
}

function agentToneKey(agent: AgentAvatarProps['agent']): keyof typeof AVATAR_TONES {
  const tone = readAvatarAppearance(agent.config?.avatar).tone
  const defaultColor =
    agent.scope === 'builtin'
      ? 'blue'
      : DEFAULT_AGENT_TONES[hashString(agent.name) % DEFAULT_AGENT_TONES.length]
  return (tone === undefined ? defaultColor : AVATAR_COLOR_KEYS[tone]) ?? 'blue'
}

export function agentToneClass(agent: AgentAvatarProps['agent']) {
  return AVATAR_TONES[agentToneKey(agent)]
}

// Name-seeded hue drift and angle give each agent a distinct but stable gradient within its tone.
function agentGradient(agent: AgentAvatarProps['agent']): string {
  const [hue, chroma] = TONE_HUES[agentToneKey(agent)]
  const seed = hashString(agent.id + agent.name)
  const drift = (10 + (seed % 21)) * (seed & 32 ? 1 : -1)
  const angle = 120 + ((seed >>> 6) % 50)
  return `linear-gradient(${angle}deg, oklch(0.72 ${chroma} ${hue + drift}), oklch(0.55 ${chroma * 1.1} ${hue - drift / 2}))`
}

export const AgentAvatar = memo(function AgentAvatar({
  agent,
  size = 'md',
  className
}: AgentAvatarProps) {
  const isBuiltin = agent.scope === 'builtin'
  const avatar = readAvatarAppearance(agent.config?.avatar)
  const pair = limitAvatarText(avatar.text, 2)
  const firstLine = limitAvatarText(avatar.text, 3) === avatar.text ? avatar.text : pair
  const secondLine = avatar.text.slice(firstLine.length)
  return (
    <span
      data-slot="agent-avatar"
      className={cn(
        'inline-flex shrink-0 select-none overflow-hidden items-center justify-center rounded-[28%] font-semibold tracking-tight text-white',
        SIZE_CLASSES[size],
        className
      )}
      style={{ backgroundImage: agentGradient(agent) }}
    >
      {avatar.image ? (
        <img src={avatar.image} alt="" draggable={false} className="size-full object-cover" />
      ) : avatar.text ? (
        <span className="grid size-full content-center text-center [container-type:inline-size]">
          <span
            className={cn(
              'whitespace-nowrap leading-none',
              firstLine === pair ? 'text-[min(1em,46cqi)]' : 'text-[min(1em,32cqi)]'
            )}
          >
            {firstLine}
            {secondLine && <span className="block">{secondLine}</span>}
          </span>
        </span>
      ) : isBuiltin ? (
        <Sparkles className="size-1/2" />
      ) : (
        getInitials(agent.name)
      )}
    </span>
  )
})
