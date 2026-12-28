import type { Agent, ArtifactAuthorKind, ThreadArtifact } from '@cowoo/shared'
import { Bot, Laptop, User } from 'lucide-react'
import { useTranslation } from 'react-i18next'
import { AgentAvatar } from '@/components/avatar/AgentAvatar'
import { artifactCategoryLabel, type ArtifactActorLabel } from './artifact-labels'

const BADGE_SIZES = {
  xs: { box: 'size-3.5', icon: 'size-2' },
  sm: { box: 'size-4', icon: 'size-2.5' },
  md: { box: 'size-[18px]', icon: 'size-2.5' }
} as const

export function ArtifactActorBadge({
  kind,
  agent,
  size = 'sm'
}: {
  kind: ArtifactAuthorKind
  agent?: Agent
  size?: keyof typeof BADGE_SIZES
}) {
  const dims = BADGE_SIZES[size]
  if (kind === 'agent' && agent) {
    return <AgentAvatar agent={agent} className={`${dims.box} shrink-0 text-[8px]`} />
  }
  if (kind === 'human') {
    return (
      <span
        aria-hidden="true"
        className={`inline-flex ${dims.box} shrink-0 items-center justify-center rounded-full bg-brand-soft text-brand-text`}
      >
        <User className={dims.icon} />
      </span>
    )
  }
  const Icon = kind === 'local' ? Laptop : Bot
  return (
    <span
      aria-hidden="true"
      className={`inline-flex ${dims.box} shrink-0 items-center justify-center rounded-full bg-muted text-muted-foreground`}
    >
      <Icon className={dims.icon} />
    </span>
  )
}

export function ArtifactRowTooltipContent({
  artifact,
  agent,
  actorLabel
}: {
  artifact: ThreadArtifact
  agent?: Agent
  actorLabel: ArtifactActorLabel
}) {
  const { t, i18n } = useTranslation()
  const time = new Intl.DateTimeFormat(i18n.language, { hour: 'numeric', minute: '2-digit' })
  const size = new Intl.NumberFormat(i18n.language, {
    style: 'unit',
    unit: artifact.sizeBytes < 1024 ? 'byte' : 'kilobyte',
    maximumFractionDigits: 1
  }).format(artifact.sizeBytes < 1024 ? artifact.sizeBytes : artifact.sizeBytes / 1024)

  const latestActor = actorLabel(artifact.updatedByKind, artifact.updatedByAgentId)
  const latestSummary = t(`artifactLineage.${artifact.status}`, {
    actor: latestActor,
    time: time.format(artifact.updatedAt)
  })

  return (
    <>
      <div className="flex items-center gap-1.5 text-[11px] font-medium">
        <ArtifactActorBadge kind={artifact.updatedByKind} agent={agent} />
        <span className="truncate">{latestSummary}</span>
      </div>
      <p className="font-mono text-[11px]">{artifact.displayPath}</p>
      <p className="text-[11px] text-muted-foreground">
        {artifactCategoryLabel(t, artifact.category)} · {size}
      </p>
      {artifact.lineage.length > 1 && (
        <ol className="space-y-0.5 border-t border-border/60 pt-1 text-[11px] text-muted-foreground">
          {artifact.lineage.slice(-5).map((event) => (
            <li key={event.id}>
              {t(`artifactLineage.${event.action}`, {
                actor: actorLabel(event.authorKind, event.agentId),
                time: time.format(event.occurredAt)
              })}
            </li>
          ))}
        </ol>
      )}
    </>
  )
}
