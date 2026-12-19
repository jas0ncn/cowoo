import { ArrowRight, Check, Plus } from 'lucide-react'
import { useTranslation } from 'react-i18next'
import { Button } from '@/components/ui/button'
import { cn } from '@/lib/class-names'
import { useUiShellStore } from '@/state/ui-shell-store'

export function FeishuPostScanGuide({
  agentDirectoryReady,
  wooBotName,
  wooConnected,
  qrActive,
  qrBusy,
  onStartQr,
  onCreateTopic,
  onAddAgent,
  onDismiss
}: {
  readonly agentDirectoryReady: boolean
  readonly wooBotName: string
  readonly wooConnected: boolean
  readonly qrActive: boolean
  readonly qrBusy: boolean
  onStartQr(): void
  onCreateTopic(): void
  onAddAgent(): void
  onDismiss(): void
}) {
  const { t } = useTranslation()
  const title = wooConnected
    ? t('connectors.wooConnected', 'Woo Bot connected')
    : qrActive
      ? t('connectors.guideWooScanning', 'Scanning QR for Woo Bot…')
      : t('connectors.guideCreateWoo', 'Create Woo Bot')
  const steps = [
    {
      title: t('connectors.guideTopicTitle', 'Project Topic Group'),
      description: t('connectors.guideTopic', {
        bot: wooBotName,
        lead: t('connectors.projectLead', 'Lead'),
        defaultValue: '1 topic = 1 Thread, @{{bot}} → {{lead}}'
      }),
      action: t('connectors.guideTopicAction', 'Pick project'),
      onClick: onCreateTopic,
      disabled: !wooConnected,
      add: false
    },
    {
      title: t('connectors.guideAgentTitle', 'Agent Bot'),
      description: t(
        'connectors.guideAgent',
        'DM or @mention the Agent Bot to work with its agent'
      ),
      action: t('connectors.guideAgentAction', 'Add'),
      onClick: onAddAgent,
      disabled: !agentDirectoryReady,
      add: true
    },
    {
      title: t('connectors.guideStandaloneTitle', 'Standalone Thread Group'),
      description: t(
        'connectors.guideStandalone',
        'Choose “Create Feishu Group” from the Thread’s ··· or right-click menu'
      ),
      action: t('connectors.guideStandaloneAction', 'Back to workspace'),
      onClick: () => useUiShellStore.getState().closeSettings(),
      disabled: !wooConnected,
      add: false
    }
  ]

  return (
    <section
      id="feishu-setup-guide"
      aria-label={t('connectors.setupGuide', 'Setup Guide')}
      className="rounded-xl border border-border bg-card"
    >
      <div className="flex flex-wrap items-center justify-between gap-2 px-3.5 py-2.5">
        <div aria-live="polite" className="flex min-w-0 flex-wrap items-center gap-x-2 gap-y-1">
          <span
            aria-hidden="true"
            className={cn(
              'grid size-5 shrink-0 place-items-center rounded-full text-xs font-semibold',
              wooConnected
                ? 'bg-status-ready/15 text-status-ready'
                : 'bg-brand-soft text-brand-text'
            )}
          >
            {wooConnected ? <Check className="size-3" /> : '1'}
          </span>
          <h3 className="text-sm font-semibold">{title}</h3>
          {wooConnected ? (
            <span className="min-w-0 break-words text-xs text-muted-foreground">@{wooBotName}</span>
          ) : !qrActive ? (
            <span className="text-xs text-muted-foreground">
              · {t('connectors.guideWooRole', 'System entry point, direct chat unavailable')}
            </span>
          ) : null}
        </div>
        <div className="ml-auto flex items-center gap-1">
          {!wooConnected && !qrActive && (
            <Button variant="link" size="xs" disabled={qrBusy} onClick={onStartQr}>
              {t('connectors.guideScanAction', 'Scan QR')}
              <ArrowRight className="size-3" aria-hidden="true" />
            </Button>
          )}
          <Button variant="ghost" size="xs" onClick={onDismiss}>
            {wooConnected
              ? t('connectors.notNow', 'Dismiss')
              : t('connectors.guideCollapse', 'Hide')}
          </Button>
        </div>
      </div>

      <div className="space-y-2 border-t border-border px-3.5 py-2.5">
        <div
          className={cn(
            'flex flex-wrap items-center gap-2 text-xs',
            !wooConnected && 'text-muted-foreground'
          )}
        >
          <span
            aria-hidden="true"
            className={cn(
              'grid size-5 shrink-0 place-items-center rounded-full font-semibold',
              wooConnected ? 'bg-brand-soft text-brand-text' : 'bg-muted'
            )}
          >
            2
          </span>
          <h3 className="font-semibold">{t('connectors.guideUseOnDemand', 'Use on demand')}</h3>
          {!wooConnected && <span>· {t('connectors.guideUnlock', 'Available after step 1')}</span>}
        </div>
        <ul className="grid divide-y divide-border sm:grid-cols-3 sm:divide-x sm:divide-y-0">
          {steps.map(({ title: optionTitle, description, action, onClick, disabled, add }) => (
            <li
              key={optionTitle}
              className="flex min-w-0 flex-col justify-between gap-1 py-2 first:pt-0 last:pb-0 sm:px-3 sm:py-0 sm:first:pl-0 sm:last:pr-0"
            >
              <div>
                <h4
                  className={cn('text-xs font-semibold', !wooConnected && 'text-muted-foreground')}
                >
                  {optionTitle}
                </h4>
                <p className="mt-0.5 break-words text-xs text-muted-foreground">{description}</p>
              </div>
              <Button
                variant="link"
                size="xs"
                className="-ml-1 self-start px-1"
                disabled={disabled}
                onClick={onClick}
              >
                {add && <Plus className="size-3" aria-hidden="true" />}
                {action}
                {!add && <ArrowRight className="size-3" aria-hidden="true" />}
              </Button>
            </li>
          ))}
        </ul>
      </div>
    </section>
  )
}
