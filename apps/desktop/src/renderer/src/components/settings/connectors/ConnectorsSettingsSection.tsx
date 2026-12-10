import { Hash, MessageSquare } from 'lucide-react'
import { useEffect } from 'react'
import { useTranslation } from 'react-i18next'
import { Badge } from '@/components/ui/badge'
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

  useEffect(() => {
    if (daemon && !loaded) {
      void useConnectorsStore.getState().hydrate(daemon)
    }
  }, [daemon, loaded])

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

      {feishu && <FeishuConnectorPanel overview={feishu} />}
    </div>
  )
}
