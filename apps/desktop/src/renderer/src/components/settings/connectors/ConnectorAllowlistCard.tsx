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
    <div className="space-y-2.5">
      <div className="flex items-center justify-between gap-2">
        <span className="text-[13px] font-semibold text-foreground">
          {t('connectors.ownerAllowlist', 'Owner Allowlist')}
        </span>
        <span className="text-xs text-muted-foreground">
          {t('connectors.allowlistHint', 'Only listed accounts can message Cowoo')}
        </span>
      </div>

      <div className="space-y-3 rounded-xl border border-border bg-card p-3.5">
        {allowlist.length === 0 ? (
          <p className="text-xs text-muted-foreground">
            {t(
              'connectors.allowlistEmpty',
              'No accounts paired yet. Scan QR or pair via 6-digit code to authorize your account.'
            )}
          </p>
        ) : (
          <div className="space-y-2">
            {allowlist.map((entry) => (
              <div
                key={`${entry.idType}:${entry.id}`}
                className="flex items-center justify-between gap-2 rounded-lg border border-border/70 bg-muted/25 px-3 py-2"
              >
                <div className="flex min-w-0 flex-wrap items-center gap-2 text-xs">
                  {entry.displayName && (
                    <span className="font-medium text-foreground">{entry.displayName}</span>
                  )}
                  <Badge variant="neutral" className="font-mono text-[10px]">
                    {entry.idType}
                  </Badge>
                  <span className="select-text truncate font-mono text-[11px] text-muted-foreground">
                    {entry.id}
                  </span>
                  <Badge variant="ready" className="text-[10px]">
                    {entry.source === 'qr_scan'
                      ? t('connectors.sourceQr', 'Paired via QR')
                      : entry.source === 'pairing_code'
                        ? t('connectors.sourcePairCode', 'Paired via code')
                        : t('connectors.sourceManual', 'Manual')}
                  </Badge>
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
            ))}
          </div>
        )}

        {pairing && (
          <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-primary/30 bg-brand-soft px-3 py-2 text-xs">
            <span className="text-foreground">
              {t(
                'connectors.pairingInstruction',
                'DM this 6-digit code to your default Feishu Bot:'
              )}
            </span>
            <span className="select-text font-mono text-sm font-semibold tracking-widest text-brand-text">
              {pairing.code}
            </span>
          </div>
        )}

        {manualOpen && <ConnectorAllowlistManualRow busy={busy} onAdd={handleAddManual} />}

        {error && (
          <p role="alert" className="text-xs text-destructive">
            {error}
          </p>
        )}

        <div className="flex flex-wrap items-center justify-between gap-2 pt-0.5">
          <div className="flex items-center gap-2">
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
          </div>
          <span className="font-mono text-[11px] text-muted-foreground">
            {t('connectors.failClosedHint', 'Fail-Closed · Cross-app union_id')}
          </span>
        </div>
      </div>
    </div>
  )
}
