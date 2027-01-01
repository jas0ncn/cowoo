import type { ConnectorPairingSession } from '@cowoo/shared'
import { useTranslation } from 'react-i18next'
import { Button } from '@/components/ui/button'
import type { WooFeishuWarningKind } from './woo-feishu-status'

export function FeishuWooDmStatusBanner({
  warning,
  pairing,
  busy,
  onPair
}: {
  warning: WooFeishuWarningKind
  pairing: ConnectorPairingSession | null
  busy: boolean
  onPair(): void
}) {
  const { t } = useTranslation()
  return (
    <div
      role="status"
      className="flex items-center justify-between gap-2 rounded-lg border border-status-attention/35 bg-status-attention/10 px-3 py-1.5 text-xs"
    >
      <span>
        {warning === 'manual_only'
          ? t('connectors.wooDmManualOnlyHint')
          : warning === 'account_removed'
            ? t('connectors.wooDmAccountRemoved')
            : t('connectors.wooDmVerifyNeeded')}
      </span>
      {pairing && pairing.expiresAt > Date.now() ? (
        <span>
          {t('connectors.pairingInstruction')}{' '}
          <strong className="select-text font-mono tracking-widest">{pairing.code}</strong>
        </span>
      ) : (
        <Button variant="outline" size="xs" disabled={busy} onClick={onPair}>
          {t('connectors.wooDmVerifyViaCode')}
        </Button>
      )}
    </div>
  )
}
