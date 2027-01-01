import {
  WOO_AGENT_ID,
  type Agent,
  type ApprovalOption,
  type InteractionResponseInput,
  type PendingApprovalInteraction
} from '@cowoo/shared'
import { Check, ChevronDown, ChevronRight, ShieldAlert, X } from 'lucide-react'
import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { AgentAvatar } from '@/components/avatar/AgentAvatar'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'

interface ApprovalInteractionCardProps {
  readonly interaction: PendingApprovalInteraction
  readonly agent?: Agent
  readonly busy: boolean
  onRespond(response: InteractionResponseInput): void
}

function formatDetailPreview(detail: unknown): string | null {
  if (detail === undefined || detail === null) return null
  if (typeof detail === 'string') return detail
  try {
    const serialized = JSON.stringify(detail, null, 2)
    return serialized.length > 1200 ? `${serialized.slice(0, 1200)}\n...` : serialized
  } catch {
    return null
  }
}

function approvalOptionRank(kind: ApprovalOption['kind']): number {
  return kind === 'deny' ? 0 : kind === 'allow_session' ? 1 : 2
}

export function ApprovalInteractionCard({
  interaction,
  agent,
  busy,
  onRespond
}: ApprovalInteractionCardProps) {
  const { t } = useTranslation()
  const [showDetail, setShowDetail] = useState(interaction.agentId === WOO_AGENT_ID)
  const startsPiSession = interaction.action === 'start_pi_rpc_session'
  const detailText = startsPiSession
    ? t('interaction.piSessionDetail')
    : formatDetailPreview(interaction.detail)

  const optionLabel = (opt: ApprovalOption): string => {
    if (startsPiSession)
      return opt.kind === 'allow_once'
        ? t('interaction.startPiSession')
        : t('interaction.cancelPiSession')
    if (opt.kind === 'allow_once') return t('interaction.allowOnce', 'Allow once')
    if (opt.kind === 'allow_session') return t('interaction.allowForTask', 'Allow for this task')
    if (opt.kind === 'deny') return t('interaction.deny', 'Deny')
    return opt.label
  }

  const action = interaction.action.trim()
  const title = startsPiSession ? t('interaction.piSessionTitle') : interaction.title.trim()
  const showActionBadge = Boolean(!startsPiSession && action && action !== title)
  const orderedOptions = interaction.options.toSorted(
    (a, b) => approvalOptionRank(a.kind) - approvalOptionRank(b.kind)
  )

  return (
    <div className="space-y-3">
      <div className="flex min-w-0 items-center gap-2 text-[13px]">
        <span className="inline-flex size-6 shrink-0 items-center justify-center rounded-lg bg-status-working/15 text-status-working">
          <ShieldAlert className="size-3.5" />
        </span>
        {agent && <AgentAvatar agent={agent} size="sm" className="size-5" />}
        <span className="truncate font-semibold text-foreground">
          {agent?.name ?? t('agent.genericName', 'Agent')}
        </span>
        <span className="text-muted-foreground">
          {t('interaction.approvalTitle', 'Permission requested')}
        </span>
        {showActionBadge && (
          <Badge
            variant="neutral"
            className="ml-auto max-w-[200px] truncate rounded-md text-[11px]"
            title={action}
          >
            {action}
          </Badge>
        )}
      </div>

      {title && (
        <div className="max-h-24 overflow-y-auto rounded-xl bg-muted/45 px-3.5 py-2.5 text-[13px] leading-relaxed text-foreground/90 break-words">
          {title}
        </div>
      )}

      <div className="flex flex-wrap items-center justify-between gap-2">
        <div>
          {detailText && (
            <button
              type="button"
              onClick={() => setShowDetail((prev) => !prev)}
              className="inline-flex items-center gap-1 rounded-md px-1.5 py-1 text-xs text-muted-foreground transition hover:bg-accent hover:text-foreground"
            >
              {showDetail ? (
                <ChevronDown className="size-3.5" />
              ) : (
                <ChevronRight className="size-3.5" />
              )}
              <span>
                {showDetail
                  ? t('interaction.hideDetails', 'Hide details')
                  : t('interaction.showDetails', 'Show details')}
              </span>
            </button>
          )}
        </div>

        <div className="flex shrink-0 flex-wrap items-center gap-2">
          {orderedOptions.map((opt) => (
            <Button
              key={opt.id}
              size="sm"
              variant={
                opt.kind === 'allow_once'
                  ? 'default'
                  : opt.kind === 'allow_session'
                    ? 'outline'
                    : 'destructive'
              }
              disabled={busy}
              onClick={() =>
                onRespond({
                  kind: 'approval',
                  decision: opt.kind,
                  optionId: opt.id
                })
              }
            >
              {opt.kind === 'deny' ? <X className="size-3.5" /> : <Check className="size-3.5" />}
              {optionLabel(opt)}
            </Button>
          ))}
        </div>
      </div>

      {detailText && showDetail && (
        <pre className="max-h-44 overflow-auto rounded-lg border border-border/70 bg-muted/40 p-2.5 font-mono text-[11px] leading-relaxed whitespace-pre-wrap break-all text-foreground">
          {detailText}
        </pre>
      )}
    </div>
  )
}
