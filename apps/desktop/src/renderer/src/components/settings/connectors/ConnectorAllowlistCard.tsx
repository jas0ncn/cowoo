import type {
  ConnectorAllowlistEntry,
  ConnectorPairingSession,
  ConnectorProviderId
} from '@cowoo/shared'
import { KeyRound, Trash2 } from 'lucide-react'
import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import {
  addConnectorAllowlistEntry,
  removeConnectorAllowlistEntry,
  startConnectorPairing
} from '@/lib/daemon-client'
import { useConnectorsStore } from '@/state/connectors-store'
import { useWorkspaceStore } from '@/state/workspace-store'
import { SettingsGroup } from '../SettingsGroup'
import { ConnectorAllowlistManualRow } from './ConnectorAllowlistManualRow'

interface ConnectorAllowlistCardProps {
  readonly provider: ConnectorProviderId
  readonly allowlist: readonly ConnectorAllowlistEntry[]
  readonly pairing: ConnectorPairingSession | null
  readonly hasDefaultBot: boolean
}

export function ConnectorAllowlistCard({
  provider,
  allowlist,
  pairing,
  hasDefaultBot
}: ConnectorAllowlistCardProps) {
  const { t } = useTranslation()
  const [manualOpen, setManualOpen] = useState(false)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)

  const handleStartPairing = async () => {
    const daemon = useWorkspaceStore.getState().daemon
    if (!daemon) return
    setBusy(true)
    setError(null)
    try {
      const { pairing: next } = await startConnectorPairing(daemon, provider)
      useConnectorsStore.getState().applyPairing(provider, next)
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err))
    } finally {
      setBusy(false)
    }
  }

  const handleAddManual = async (entry: {
    id: string
    idType: 'union_id' | 'open_id'
    displayName?: string
  }) => {
    const daemon = useWorkspaceStore.getState().daemon
    if (!daemon) return
    setBusy(true)
    setError(null)
    try {
      const { overview } = await addConnectorAllowlistEntry(daemon, provider, entry)
      useConnectorsStore.getState().applyOverview(overview)
      setManualOpen(false)
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err))
    } finally {
      setBusy(false)
    }
  }

  const handleRemove = async (id: string) => {
    const daemon = useWorkspaceStore.getState().daemon
    if (!daemon) return
    setBusy(true)
    try {
      const { overview } = await removeConnectorAllowlistEntry(daemon, provider, id)
      useConnectorsStore.getState().applyOverview(overview)
    } finally {
      setBusy(false)
    }
  }

  return (
    <SettingsGroup title={t('connectors.ownerAllowlist', 'Owner Allowlist')}>
      {allowlist.length === 0 ? (
        <p className="py-3 text-xs leading-relaxed text-muted-foreground">
          {t(
            'connectors.allowlistEmpty',
            'No accounts paired yet. Scan QR or pair via 6-digit code to authorize your account.'
          )}
        </p>
      ) : (
        allowlist.map((entry) => (
          <div
            key={`${entry.idType}:${entry.id}`}
            className="flex items-center justify-between gap-5 py-2.5"
          >
            <div className="min-w-0 space-y-1">
              <div className="flex flex-wrap items-center gap-2">
                <span className="text-[13.5px] font-medium text-foreground">
                  {entry.displayName || entry.id}
                </span>
                <Badge variant="neutral" className="text-[10px]">
                  {entry.source === 'qr_scan'
                    ? t('connectors.sourceQr', 'Paired via QR')
                    : entry.source === 'pairing_code'
                      ? t('connectors.sourcePairCode', 'Paired via code')
                      : t('connectors.sourceManual', 'Manual')}
                </Badge>
              </div>
              <p className="select-text truncate font-mono text-xs text-muted-foreground">
                {entry.idType} · {entry.id}
              </p>
            </div>
            <Button
              type="button"
              size="icon-xs"
              variant="ghost"
              disabled={busy}
              aria-label={t('common.remove', 'Remove')}
              onClick={() => void handleRemove(entry.id)}
            >
              <Trash2 className="size-3.5 text-muted-foreground" />
            </Button>
          </div>
        ))
      )}

      {pairing && (
        <div className="flex flex-wrap items-center justify-between gap-2 py-3 text-xs">
          <span className="text-foreground">
            {t('connectors.pairingInstruction', 'DM this 6-digit code to your default Feishu Bot:')}
          </span>
          <span className="select-text font-mono text-sm font-semibold tracking-widest text-brand-text">
            {pairing.code}
          </span>
        </div>
      )}

      {manualOpen && (
        <div className="py-3">
          <ConnectorAllowlistManualRow busy={busy} onAdd={handleAddManual} />
        </div>
      )}

      <div className="flex flex-wrap items-center gap-2 py-3">
        <Button
          type="button"
          size="xs"
          variant="outline"
          disabled={busy || !hasDefaultBot}
          onClick={() => void handleStartPairing()}
        >
          <KeyRound className="size-3" />
          {t('connectors.addViaPairCode', 'Add via Pair Code')}
        </Button>
        <Button
          type="button"
          size="xs"
          variant="ghost"
          onClick={() => setManualOpen((prev) => !prev)}
        >
          {t('connectors.addIdManually', 'Add ID manually')}
        </Button>
        {error && (
          <p role="alert" className="text-xs text-destructive">
            {error}
          </p>
        )}
      </div>
    </SettingsGroup>
  )
}
