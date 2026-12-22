import type { WeixinConnectorOverview } from '@cowoo/shared'
import { QrCode } from 'lucide-react'
import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { Button } from '@/components/ui/button'
import {
  cancelWeixinQrSession,
  disconnectWeixinAccount,
  refreshWeixinQrSession,
  startWeixinQrSession,
  submitWeixinQrVerifyCode,
  updateWeixinSettings
} from '@/lib/weixin-connector-api'
import { useConnectorsStore } from '@/state/connectors-store'
import { useWorkspaceStore } from '@/state/workspace-store'
import { SettingsGroup } from '../SettingsGroup'
import { ConnectorBrandIcon } from './ConnectorBrandIcon'
import { WeChatConnectedCard } from './WeChatConnectedCard'
import { WeChatPausedBanner } from './WeChatPausedBanner'
import { WeChatQrOnboardingCard } from './WeChatQrOnboardingCard'

export function WeChatConnectorPanel({ overview }: { readonly overview: WeixinConnectorOverview }) {
  const { t } = useTranslation()
  const qrSession = useConnectorsStore((s) => s.weixinQrSession)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)

  const run = async (
    action: (
      daemon: NonNullable<ReturnType<typeof useWorkspaceStore.getState>['daemon']>
    ) => Promise<unknown>
  ) => {
    const daemon = useWorkspaceStore.getState().daemon
    if (!daemon) return
    setBusy(true)
    setError(null)
    try {
      await action(daemon)
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err))
    } finally {
      setBusy(false)
    }
  }

  const handleStartQr = () =>
    run(async (daemon) => {
      const { session } = await startWeixinQrSession(daemon)
      useConnectorsStore.getState().applyWeixinQrSession(session)
    })

  const handleSubmitPin = (pin: string) =>
    run(async (daemon) => {
      if (!qrSession) return
      const { session } = await submitWeixinQrVerifyCode(daemon, qrSession.sessionId, pin)
      useConnectorsStore.getState().applyWeixinQrSession(session)
    })

  const handleRefreshQr = () =>
    run(async (daemon) => {
      if (!qrSession) return
      const { session } = await refreshWeixinQrSession(daemon, qrSession.sessionId)
      useConnectorsStore.getState().applyWeixinQrSession(session)
    })

  const handleCancelQr = () =>
    run(async (daemon) => {
      if (!qrSession) return
      await cancelWeixinQrSession(daemon, qrSession.sessionId)
      useConnectorsStore.getState().applyWeixinQrSession(null)
    })

  const handleUpdateSettings = (patch: {
    enabled?: boolean
    defaultProjectId?: string | null
    defaultAgentId?: string | null
  }) =>
    run(async (daemon) => {
      const { overview: next } = await updateWeixinSettings(daemon, patch)
      useConnectorsStore.getState().applyWeixinOverview(next)
    })

  const handleDisconnect = () =>
    run(async (daemon) => {
      const { overview: next } = await disconnectWeixinAccount(daemon)
      useConnectorsStore.getState().applyWeixinOverview(next)
      useConnectorsStore.getState().applyWeixinQrSession(null)
    })

  return (
    <div className="space-y-3">
      {error && (
        <p role="alert" className="text-xs text-destructive">
          {error}
        </p>
      )}

      {qrSession ? (
        <WeChatQrOnboardingCard
          session={qrSession}
          busy={busy}
          onSubmitVerifyCode={handleSubmitPin}
          onRefresh={handleRefreshQr}
          onCancel={handleCancelQr}
        />
      ) : overview.status === 'paused_reauth' ? (
        <WeChatPausedBanner
          pausedUntil={overview.pausedUntil}
          busy={busy}
          onRescan={handleStartQr}
          onDisconnect={handleDisconnect}
        />
      ) : overview.ilinkBotId ? (
        <WeChatConnectedCard
          overview={overview}
          busy={busy}
          onToggleEnabled={(enabled) => handleUpdateSettings({ enabled })}
          onSelectDefaultProject={(defaultProjectId) => handleUpdateSettings({ defaultProjectId })}
          onSelectDefaultAgent={(defaultAgentId) => handleUpdateSettings({ defaultAgentId })}
          onDisconnect={handleDisconnect}
        />
      ) : (
        <SettingsGroup title={t('connectors.weixinName', 'WeChat')}>
          <div className="flex flex-wrap items-center justify-between gap-4 py-3">
            <div className="flex min-w-0 items-start gap-3">
              <div className="grid size-9 shrink-0 place-items-center rounded-lg border border-border bg-background">
                <ConnectorBrandIcon brand="weixin" className="size-5" />
              </div>
              <div className="min-w-0 space-y-1">
                <div className="text-[13.5px] font-semibold text-foreground">
                  {t('connectors.weixinConnectHeading', 'Connect Personal WeChat')}
                </div>
                <p className="text-xs leading-relaxed text-muted-foreground">
                  {t(
                    'connectors.weixinPrerequisite',
                    'Requires newer WeChat mobile app: Me → Settings → Plugins → ClawBot.'
                  )}
                </p>
                <p className="text-xs text-muted-foreground">
                  {t(
                    'connectors.weixinSingleDeviceNote',
                    '1v1 personal direct chat · Single device recommended per WeChat account.'
                  )}
                </p>
              </div>
            </div>
            <Button type="button" size="sm" disabled={busy} onClick={handleStartQr}>
              <QrCode className="size-3.5" />
              {t('connectors.weixinConnectCta', 'Connect WeChat')}
            </Button>
          </div>
        </SettingsGroup>
      )}
    </div>
  )
}
