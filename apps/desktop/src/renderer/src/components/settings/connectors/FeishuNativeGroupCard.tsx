import type {
  ConnectorProviderOverview,
  NativeGroupAccessDecision,
  NativeGroupAccessPolicy
} from '@cowoo/shared'
import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import {
  decideNativeGroupRequest,
  revokeNativeGroupGrant,
  updateConnectorSettings
} from '@/lib/daemon-client'
import { cn } from '@/lib/class-names'
import { useConnectorsStore } from '@/state/connectors-store'
import { useWorkspaceStore } from '@/state/workspace-store'
import { SettingsGroup } from '../SettingsGroup'
import { FeishuNativeGroupApprovals } from './FeishuNativeGroupApprovals'

const policies = [
  {
    value: 'owner_only',
    title: 'nativeGroupOwnerOnly',
    description: 'nativeGroupOwnerOnlyDescription'
  },
  {
    value: 'approve_per_request',
    title: 'nativeGroupApprove',
    description: 'nativeGroupApproveDescription'
  }
] as const

const actions: readonly [NativeGroupAccessDecision, string][] = [
  ['allow_once', 'interaction.allowOnce'],
  ['allow_24h', 'connectors.nativeGroupAllowUser'],
  ['allow_group', 'connectors.nativeGroupAllowGroup'],
  ['deny', 'interaction.deny']
]

export function FeishuNativeGroupCard({
  overview
}: {
  readonly overview: ConnectorProviderOverview
}) {
  const { t, i18n } = useTranslation()
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState(false)
  const run = async (
    action: (
      daemon: NonNullable<ReturnType<typeof useWorkspaceStore.getState>['daemon']>
    ) => Promise<{ overview: ConnectorProviderOverview }>
  ) => {
    const daemon = useWorkspaceStore.getState().daemon
    if (!daemon) return
    setBusy(true)
    setError(false)
    try {
      const next = await action(daemon)
      useConnectorsStore.getState().applyOverview(next.overview)
    } catch {
      setError(true)
    } finally {
      setBusy(false)
    }
  }
  const changePolicy = (policy: NativeGroupAccessPolicy) =>
    run((daemon) =>
      updateConnectorSettings(daemon, overview.provider, { nativeGroupAccessPolicy: policy })
    )
  return (
    <SettingsGroup title={t('connectors.nativeGroupTitle')}>
      <div className="space-y-3 py-3">
        <p className="text-[13px] font-medium">{t('connectors.nativeGroupPolicy')}</p>
        <div
          role="group"
          aria-label={t('connectors.nativeGroupPolicy')}
          className="grid gap-2 sm:grid-cols-2"
        >
          {policies.map(({ value, title, description }) => {
            const selected = overview.settings.nativeGroupAccessPolicy === value
            return (
              <button
                key={value}
                type="button"
                aria-pressed={selected}
                disabled={busy}
                onClick={() => void changePolicy(value)}
                className={cn(
                  'space-y-1 rounded-lg border p-3 text-start focus-visible:outline-ring',
                  selected ? 'border-primary/70 bg-brand-soft' : 'border-border hover:bg-accent'
                )}
              >
                <span className="block text-xs font-semibold">{t(`connectors.${title}`)}</span>
                <span className="block text-xs leading-relaxed text-muted-foreground">
                  {t(`connectors.${description}`)}
                </span>
              </button>
            )
          })}
        </div>
        {error && (
          <p role="alert" className="text-xs text-destructive">
            {t('connectors.nativeGroupActionFailed')}
          </p>
        )}
      </div>

      <div className="space-y-2 py-3">
        <div className="flex items-center justify-between gap-2">
          <h4 className="text-[13px] font-medium">{t('connectors.nativeGroupPending')}</h4>
          <Badge variant="neutral">{overview.nativeGroupAccessRequests.length}</Badge>
        </div>
        {overview.nativeGroupAccessRequests.length === 0 && (
          <p className="text-xs text-muted-foreground">{t('connectors.nativeGroupNoRequests')}</p>
        )}
        {overview.nativeGroupAccessRequests.map((request) => (
          <div key={request.id} className="space-y-2 rounded-lg border border-border p-3">
            <p className="break-words text-xs font-semibold">
              {request.senderDisplayName} → {request.agentName}
            </p>
            <p className="break-words text-xs text-muted-foreground">{request.chatName}</p>
            <p className="break-words text-xs">{request.messagePreview}</p>
            <div className="flex flex-wrap gap-2">
              {actions.map(([decision, label]) => (
                <Button
                  key={decision}
                  size="xs"
                  variant={decision === 'allow_once' ? 'default' : 'outline'}
                  disabled={busy}
                  onClick={() =>
                    void run((daemon) =>
                      decideNativeGroupRequest(daemon, overview.provider, request.id, decision)
                    )
                  }
                >
                  {t(label)}
                </Button>
              ))}
            </div>
          </div>
        ))}
      </div>

      <FeishuNativeGroupApprovals overview={overview} />

      <div className="space-y-2 py-3">
        <div className="flex items-center justify-between gap-2">
          <h4 className="text-[13px] font-medium">{t('connectors.nativeGroupGrants')}</h4>
          <Badge variant="neutral">{overview.nativeGroupGrants.length}</Badge>
        </div>
        {overview.nativeGroupGrants.length === 0 && (
          <p className="text-xs text-muted-foreground">{t('connectors.nativeGroupNoGrants')}</p>
        )}
        {overview.nativeGroupGrants.map((grant) => (
          <div
            key={grant.id}
            className="flex items-center justify-between gap-2 rounded-lg border border-border p-3"
          >
            <div className="min-w-0 space-y-1 break-words text-xs">
              <p className="font-medium">
                {grant.subjectDisplayName ?? t('connectors.nativeGroupEntireGroup')}
              </p>
              <p className="text-muted-foreground">{grant.chatName}</p>
              {grant.expiresAt && (
                <p className="text-muted-foreground">
                  {t('connectors.nativeGroupExpires', {
                    time: new Date(grant.expiresAt).toLocaleString(i18n.language)
                  })}
                </p>
              )}
            </div>
            <Button
              size="xs"
              variant="outline"
              disabled={busy}
              onClick={() =>
                void run((daemon) => revokeNativeGroupGrant(daemon, overview.provider, grant.id))
              }
            >
              {t('connectors.nativeGroupRevoke')}
            </Button>
          </div>
        ))}
      </div>
    </SettingsGroup>
  )
}
