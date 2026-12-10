import type { ConnectorBotSummary } from '@cowoo/shared'
import { AlertTriangle, Check, Copy, ExternalLink, RefreshCw } from 'lucide-react'
import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { Button } from '@/components/ui/button'

interface ConnectorMissingScopesBannerProps {
  readonly bot: ConnectorBotSummary
  readonly busy: boolean
  onRecheck(): void
}

export function ConnectorMissingScopesBanner({
  bot,
  busy,
  onRecheck
}: ConnectorMissingScopesBannerProps) {
  const { t } = useTranslation()
  const [copied, setCopied] = useState(false)

  if (bot.missingRequiredScopes.length === 0) return null

  const handleCopy = () => {
    if (!bot.batchImportJson) return
    void navigator.clipboard.writeText(bot.batchImportJson).then(() => {
      setCopied(true)
      window.setTimeout(() => setCopied(false), 1800)
    })
  }

  const handleOpenPlatform = () => {
    if (!bot.openPlatformUrl) return
    if (window.cowooDesktop?.openExternalUrl) {
      void window.cowooDesktop.openExternalUrl(bot.openPlatformUrl)
    } else {
      window.open(bot.openPlatformUrl, '_blank', 'noopener,noreferrer')
    }
  }

  return (
    <div className="space-y-2.5 rounded-xl border border-status-attention/40 bg-status-attention/10 p-3.5">
      <div className="flex items-start gap-2">
        <AlertTriangle className="mt-0.5 size-4 shrink-0 text-status-attention" />
        <div className="min-w-0 space-y-1">
          <p className="text-[13px] font-semibold text-foreground">
            {t('connectors.missingPermissionsTitle', {
              count: bot.missingRequiredScopes.length,
              defaultValue: '{{count}} required permissions missing'
            })}
          </p>
          <p className="select-text break-all font-mono text-[11px] text-muted-foreground">
            {t('connectors.missingPermissionsList', {
              scopes: bot.missingRequiredScopes.join('  '),
              defaultValue: 'Missing: {{scopes}}'
            })}
          </p>
        </div>
      </div>

      <div className="flex flex-wrap items-center gap-2">
        {bot.batchImportJson && (
          <Button type="button" size="xs" variant="outline" onClick={handleCopy}>
            {copied ? <Check className="size-3 text-status-ready" /> : <Copy className="size-3" />}
            {copied
              ? t('connectors.copiedBatchJson', 'Copied')
              : t('connectors.copyBatchJson', 'Copy Batch JSON')}
          </Button>
        )}
        {bot.openPlatformUrl && (
          <Button type="button" size="xs" variant="outline" onClick={handleOpenPlatform}>
            <ExternalLink className="size-3" />
            {t('connectors.openPlatform', 'Open Platform')}
          </Button>
        )}
        <Button type="button" size="xs" disabled={busy} onClick={onRecheck}>
          <RefreshCw className="size-3" />
          {t('connectors.recheck', 'Re-check')}
        </Button>
      </div>
    </div>
  )
}
