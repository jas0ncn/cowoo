import { AlertCircle, Hash, Loader2, MessageSquare, RefreshCw } from 'lucide-react'
import { useEffect } from 'react'
import { useTranslation } from 'react-i18next'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { cn } from '@/lib/class-names'
import { useConnectorsStore } from '@/state/connectors-store'
import { useWorkspaceStore } from '@/state/workspace-store'
import { FeishuConnectorPanel } from './FeishuConnectorPanel'
import { FeishuGlyph } from './FeishuGlyph'

export function ConnectorsSettingsSection() {
  const { t } = useTranslation()
  const daemon = useWorkspaceStore((s) => s.daemon)
  const feishu = useConnectorsStore((s) => s.providers.feishu)
  const loaded = useConnectorsStore((s) => s.loaded)
  const loading = useConnectorsStore((s) => s.loading)
  const error = useConnectorsStore((s) => s.error)

  useEffect(() => {
    if (daemon && !loaded && !loading && !error) {
      void useConnectorsStore.getState().hydrate(daemon)
    }
  }, [daemon, loaded, loading, error])

  const handleRetry = () => {
    if (!daemon) return
    void useConnectorsStore.getState().hydrate(daemon)
  }

  const feishuConnected = feishu?.defaultBot?.status === 'connected'

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-baseline justify-between gap-2">
        <h1 className="text-lg font-semibold tracking-tight text-foreground">
          {t('settings.connectorsNav', 'Connectors')}
        </h1>
        <p className="text-xs text-muted-foreground">
          {t(
            'connectors.pageSubtitle',
            'Connect remote chat channels to your local Cowoo workspace'
          )}
        </p>
      </div>

      <div className="space-y-2.5">
        <div className="flex items-center justify-between text-xs">
          <span className="font-semibold text-foreground">
            {t('connectors.channelsHeading', 'Channels')}
          </span>
          <span className="text-muted-foreground">
            {t('connectors.activeCount', {
              count: feishuConnected ? 1 : 0,
              defaultValue: '{{count}} active'
            })}
          </span>
        </div>

        <div className="grid gap-2.5 sm:grid-cols-3">
          <div className={cn('rounded-xl border border-primary/50 bg-brand-soft/45 p-3 text-left')}>
            <div className="flex items-center justify-between gap-2">
              <span className="inline-flex items-center gap-1.5 text-[13px] font-semibold text-foreground">
                <FeishuGlyph className="text-brand-text" />
                {t('connectors.feishuName', 'Feishu / Lark')}
              </span>
              {feishuConnected && <span className="size-2 rounded-full bg-status-ready" />}
            </div>
            <p className="mt-1 truncate text-xs text-muted-foreground">
              {feishu?.defaultBot
                ? `${t('connectors.connected', 'Connected')} · ${feishu.defaultBot.botName || 'Bot'}`
                : t('connectors.notConnected', 'Not connected')}
            </p>
          </div>

          <div className="rounded-xl border border-border bg-card/60 p-3 opacity-65">
            <div className="flex items-center justify-between gap-2">
              <span className="inline-flex items-center gap-1.5 text-[13px] font-medium text-foreground">
                <Hash className="size-3.5 text-muted-foreground" />
                Slack
              </span>
              <Badge variant="neutral" className="text-[10px]">
                {t('connectors.planned', 'Planned')}
              </Badge>
            </div>
            <p className="mt-1 text-xs text-muted-foreground">
              {t('connectors.slackSubtitle', 'Socket Mode bot')}
            </p>
          </div>

          <div className="rounded-xl border border-border bg-card/60 p-3 opacity-65">
            <div className="flex items-center justify-between gap-2">
              <span className="inline-flex items-center gap-1.5 text-[13px] font-medium text-foreground">
                <MessageSquare className="size-3.5 text-muted-foreground" />
                {t('connectors.discordAndMore', 'Discord & More')}
              </span>
              <Badge variant="neutral" className="text-[10px]">
                {t('connectors.planned', 'Planned')}
              </Badge>
            </div>
            <p className="mt-1 text-xs text-muted-foreground">
              {t('connectors.providerPluginSlot', 'Provider plugin slot')}
            </p>
          </div>
        </div>
      </div>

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
        <div className="flex items-center gap-2 rounded-xl border border-border bg-card/50 p-4 text-xs text-muted-foreground">
          <Loader2 className="size-3.5 motion-safe:animate-spin" />
          <span>{t('connectors.loading', 'Loading connectors…')}</span>
        </div>
      )}

      {feishu && <FeishuConnectorPanel overview={feishu} />}
    </div>
  )
}
