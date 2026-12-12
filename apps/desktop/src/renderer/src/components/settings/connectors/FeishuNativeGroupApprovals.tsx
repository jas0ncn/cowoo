import {
  AskUserQuestionSchema,
  type ConnectorProviderOverview,
  type InteractionResponseInput,
  type NativeGroupToolApproval
} from '@cowoo/shared'
import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import {
  AskUserInteractionCard,
  EMPTY_ASK_USER_DRAFT
} from '@/components/thread/AskUserInteractionCard'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { respondToNativeGroupApproval } from '@/lib/daemon-client'
import { useConnectorsStore } from '@/state/connectors-store'
import { useWorkspaceStore } from '@/state/workspace-store'

function ApprovalRow({ approval }: { readonly approval: NativeGroupToolApproval }) {
  const { t } = useTranslation()
  const [draft, setDraft] = useState(EMPTY_ASK_USER_DRAFT)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState(false)
  const [showDetail, setShowDetail] = useState(false)
  const decisions = approval.availableDecisions ?? ['allow_once', 'deny']
  const questions =
    approval.action === 'ask_user'
      ? AskUserQuestionSchema.array().safeParse(approval.detail)
      : undefined
  const respond = async (response: InteractionResponseInput) => {
    if (response.kind === 'connector_auth') return
    const daemon = useWorkspaceStore.getState().daemon
    if (!daemon) return
    setBusy(true)
    setError(false)
    try {
      const { overview } = await respondToNativeGroupApproval(
        daemon,
        approval.provider,
        approval.requestId,
        response
      )
      useConnectorsStore.getState().applyOverview(overview)
    } catch {
      setError(true)
    } finally {
      setBusy(false)
    }
  }
  return (
    <div className="space-y-2 rounded-lg border border-status-attention/40 p-3">
      <p className="break-words text-xs font-semibold">
        {approval.agentName} · {approval.chatName}
      </p>
      <p className="break-words text-xs text-muted-foreground">{approval.senderDisplayName}</p>
      {questions?.success ? (
        <AskUserInteractionCard
          interaction={{ questions: questions.data }}
          draft={draft}
          busy={busy}
          onDraftChange={setDraft}
          onRespond={(response) => void respond(response)}
        />
      ) : (
        <>
          <p className="break-words text-xs">{approval.title}</p>
          <div className="flex flex-wrap gap-2">
            {decisions.includes('allow_once') && (
              <Button
                size="xs"
                disabled={busy}
                onClick={() => void respond({ kind: 'approval', decision: 'allow_once' })}
              >
                {t('interaction.allowOnce')}
              </Button>
            )}
            {decisions.includes('deny') && (
              <Button
                size="xs"
                variant="outline"
                disabled={busy}
                onClick={() => void respond({ kind: 'approval', decision: 'deny' })}
              >
                {t('interaction.deny')}
              </Button>
            )}
            {approval.detail !== undefined && (
              <Button
                size="xs"
                variant="ghost"
                aria-expanded={showDetail}
                onClick={() => setShowDetail(!showDetail)}
              >
                {t(showDetail ? 'interaction.hideDetails' : 'interaction.showDetails')}
              </Button>
            )}
          </div>
          {showDetail && (
            <pre className="max-h-48 overflow-auto whitespace-pre-wrap break-all rounded-md bg-muted p-2 text-xs">
              {typeof approval.detail === 'string'
                ? approval.detail
                : JSON.stringify(approval.detail, null, 2)}
            </pre>
          )}
        </>
      )}
      {error && (
        <p role="alert" className="text-xs text-destructive">
          {t('connectors.nativeGroupActionFailed')}
        </p>
      )}
    </div>
  )
}

export function FeishuNativeGroupApprovals({
  overview
}: {
  readonly overview: ConnectorProviderOverview
}) {
  const { t } = useTranslation()
  const approvals = overview.nativeGroupToolApprovals
  if (!approvals.length) return null
  return (
    <div className="space-y-2 py-3">
      <div className="flex items-center justify-between gap-2">
        <h4 className="text-[13px] font-medium">{t('connectors.nativeGroupToolApprovals')}</h4>
        <Badge variant="neutral">{approvals.length}</Badge>
      </div>
      {approvals.map((approval) => (
        <ApprovalRow key={approval.requestId} approval={approval} />
      ))}
    </div>
  )
}
