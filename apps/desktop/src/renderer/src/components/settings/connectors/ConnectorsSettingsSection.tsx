import type { WeixinConnectorOverview } from '@cowoo/shared'
import { AlertCircle, Loader2, RefreshCw } from 'lucide-react'
import { useEffect, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { Button } from '@/components/ui/button'
import { cn } from '@/lib/class-names'
import { useConnectorsStore } from '@/state/connectors-store'
import { useWorkspaceStore } from '@/state/workspace-store'
import { SettingsSection } from '../SettingsGroup'
import { ConnectorBrandIcon } from './ConnectorBrandIcon'
import { FeishuConnectorPanel } from './FeishuConnectorPanel'
import { WeChatConnectorPanel } from './WeChatConnectorPanel'

const FEISHU_GUIDE_DISMISSED = 'cowoo.connectors.feishu.guideDismissed'
const FEISHU_EMPTY_GUIDE_DISMISSED = 'cowoo.connectors.feishu.emptyGuideDismissed'

const UPCOMING = [
  { brand: 'slack', name: 'Slack' },
  { brand: 'discord', name: 'Discord' }
] as const

const EMPTY_WEIXIN_OVERVIEW: WeixinConnectorOverview = {
  provider: 'weixin',
  status: 'disconnected',
  enabled: false,
  ilinkBotId: null,
  ownerUserId: null,
  tokenHint: '',
  pausedUntil: null,
  contextWindowExpired: false,
  consecutiveOutboundCount: 0,
  outboundQuotaLimit: 8,
  defaultProjectId: null,
  defaultAgentId: null,
  activeTarget: null,
  lastError: null,
  updatedAt: 0
}

export function ConnectorsSettingsSection() {
  const { t } = useTranslation()
  const daemon = useWorkspaceStore((s) => s.daemon)
  const feishu = useConnectorsStore((s) => s.providers.feishu)
  const weixin = useConnectorsStore((s) => s.weixin)
  const loaded = useConnectorsStore((s) => s.loaded)
  const loading = useConnectorsStore((s) => s.loading)
  const error = useConnectorsStore((s) => s.error)

  const [selectedChannel, setSelectedChannel] = useState<'feishu' | 'weixin'>('feishu')
  const chiefId = feishu?.defaultBot?.id
  const [dismissedChiefId, setDismissedChiefId] = useState(() =>
    localStorage.getItem(FEISHU_GUIDE_DISMISSED)
  )
  const [dismissedEmptyGuide, setDismissedEmptyGuide] = useState(
    () => localStorage.getItem(FEISHU_EMPTY_GUIDE_DISMISSED) === 'true'
  )
  const guideExpanded =
    Boolean(feishu) && (chiefId ? dismissedChiefId !== chiefId : !dismissedEmptyGuide)

  useEffect(() => {
    if (chiefId && dismissedEmptyGuide) {
      localStorage.removeItem(FEISHU_EMPTY_GUIDE_DISMISSED)
      setDismissedEmptyGuide(false)
    }
  }, [chiefId, dismissedEmptyGuide])

  const setGuideVisibility = (expanded: boolean) => {
    if (chiefId) {
      if (expanded) localStorage.removeItem(FEISHU_GUIDE_DISMISSED)
      else localStorage.setItem(FEISHU_GUIDE_DISMISSED, chiefId)
      setDismissedChiefId(expanded ? null : chiefId)
    } else {
      if (expanded) localStorage.removeItem(FEISHU_EMPTY_GUIDE_DISMISSED)
      else localStorage.setItem(FEISHU_EMPTY_GUIDE_DISMISSED, 'true')
      setDismissedEmptyGuide(!expanded)
    }
  }

  useEffect(() => {
    if (daemon) void useConnectorsStore.getState().hydrate(daemon)
  }, [daemon])

  const handleRetry = () => {
    if (daemon) void useConnectorsStore.getState().hydrate(daemon)
  }

  const agentBotCount = feishu?.agentBots.length ?? 0
  const weixinSubtitle =
    weixin?.status === 'connected'
      ? t('connectors.weixinStatusConnected', 'Connected')
      : weixin?.status === 'paused_reauth'
        ? t('connectors.weixinStatusExpired', 'Session expired')
        : weixin?.status === 'reconnecting'
          ? t('connectors.weixinStatusReconnecting', 'Reconnecting')
          : t('connectors.notConnected', 'Not connected')

  return (
    <SettingsSection
      title={t('settings.connectorsNav', 'Connectors')}
      headerAction={
        selectedChannel === 'feishu' ? (
          <Button
            variant="outline"
            size="xs"
            disabled={!feishu}
            aria-expanded={guideExpanded}
            aria-controls={guideExpanded ? 'feishu-setup-guide' : undefined}
            onClick={() => setGuideVisibility(!guideExpanded)}
          >
            {t('connectors.setupGuide', 'Setup Guide')}
          </Button>
        ) : undefined
      }
    >
      <section className="space-y-2.5">
        <h3 className="px-0.5 text-[15px] font-semibold leading-tight text-foreground">
          {t('connectors.channelsHeading', 'Channels')}
        </h3>
        <div className="grid gap-2.5 sm:grid-cols-2 lg:grid-cols-4">
          <button
            type="button"
            aria-pressed={selectedChannel === 'feishu'}
            onClick={() => setSelectedChannel('feishu')}
            className={cn(
              'cursor-pointer rounded-xl border p-3 text-left transition',
              selectedChannel === 'feishu'
                ? 'border-primary/50 bg-brand-soft/45'
                : 'border-border bg-card hover:bg-accent'
            )}
          >
            <span className="inline-flex items-center gap-1.5 text-[13.5px] font-medium text-foreground">
              <ConnectorBrandIcon brand="feishu" />
              {t('connectors.feishuName', 'Feishu / Lark')}
            </span>
            <p className="mt-1 truncate text-xs text-muted-foreground">
              {feishu?.defaultBot
                ? t('connectors.connectedBotCount', {
                    count: agentBotCount + 1,
                    defaultValue: 'Connected · {{count}} bots'
                  })
                : agentBotCount > 0
                  ? t('connectors.onlyAgentBots', {
                      count: agentBotCount,
                      defaultValue: '{{count}} Agent Bots'
                    })
                  : t('connectors.notConnected', 'Not connected')}
            </p>
          </button>

          <button
            type="button"
            aria-pressed={selectedChannel === 'weixin'}
            onClick={() => setSelectedChannel('weixin')}
            className={cn(
              'cursor-pointer rounded-xl border p-3 text-left transition',
              selectedChannel === 'weixin'
                ? 'border-primary/50 bg-brand-soft/45'
                : 'border-border bg-card hover:bg-accent'
            )}
          >
            <span className="inline-flex items-center gap-1.5 text-[13.5px] font-medium text-foreground">
              <ConnectorBrandIcon brand="weixin" />
              {t('connectors.weixinName', 'WeChat')}
            </span>
            <p className="mt-1 truncate text-xs text-muted-foreground">{weixinSubtitle}</p>
          </button>

          {UPCOMING.map(({ brand, name }) => (
            <div key={brand} className="rounded-xl border border-border bg-card p-3 opacity-60">
              <span className="inline-flex items-center gap-1.5 text-[13.5px] font-medium text-foreground">
                <ConnectorBrandIcon brand={brand} />
                {name}
              </span>
              <p className="mt-1 text-xs text-muted-foreground">
                {t('connectors.comingSoon', 'Coming soon')}
              </p>
            </div>
          ))}
        </div>
      </section>

      {error && (
        <div
          role="alert"
          className="flex flex-wrap items-start justify-between gap-3 rounded-xl border border-destructive/40 bg-destructive/5 p-4"
        >
          <div className="flex min-w-0 items-start gap-2.5">
            <AlertCircle className="mt-0.5 size-4 shrink-0 text-destructive" />
            <div className="min-w-0 space-y-0.5">
              <p className="text-[13px] font-semibold text-foreground">
                {t('connectors.loadErrorTitle', 'Failed to load Connectors')}
              </p>
              <p className="break-words text-xs text-muted-foreground">{error}</p>
            </div>
          </div>
          <Button
            type="button"
            size="xs"
            variant="outline"
            disabled={!daemon || loading}
            onClick={handleRetry}
          >
            <RefreshCw className={cn('size-3', loading && 'motion-safe:animate-spin')} />
            {t('connectors.retry', 'Retry')}
          </Button>
        </div>
      )}

      {!loaded && loading && !error && (
        <div className="flex items-center gap-2 text-xs text-muted-foreground">
          <Loader2 className="size-3.5 motion-safe:animate-spin" />
          <span>{t('connectors.loading', 'Loading connectors…')}</span>
        </div>
      )}

      {selectedChannel === 'feishu' && feishu && (
        <FeishuConnectorPanel
          overview={feishu}
          showGuide={guideExpanded}
          onDismissGuide={() => setGuideVisibility(false)}
        />
      )}

      {selectedChannel === 'weixin' && (
        <WeChatConnectorPanel overview={weixin ?? EMPTY_WEIXIN_OVERVIEW} />
      )}
    </SettingsSection>
  )
}
