import type { ConnectorAuthSessionStatus } from '@cowoo/shared'
import { Loader2, RefreshCw } from 'lucide-react'
import { useEffect, useMemo, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { encode } from 'uqr'
import { Button } from '@/components/ui/button'

interface ConnectorQrPanelProps {
  readonly status: ConnectorAuthSessionStatus
  readonly qrUrl: string | null
  readonly expiresAt: number | null
  readonly errorMessage: string | null
  readonly title: string
  readonly description: string
  readonly busy?: boolean
  readonly compact?: boolean
  onRefresh(): void
  onOpenManual?(): void
}

function formatCountdown(remainingMs: number): string {
  const totalSec = Math.max(0, Math.ceil(remainingMs / 1000))
  const min = Math.floor(totalSec / 60)
  const sec = totalSec % 60
  return `${String(min).padStart(2, '0')}:${String(sec).padStart(2, '0')}`
}

function InlineQrSvg({ url, size }: { readonly url: string; readonly size: number }) {
  const matrix = useMemo(() => encode(url, { ecc: 'M', border: 2 }), [url])
  const cellSize = 1
  const total = matrix.size
  return (
    <svg
      width={size}
      height={size}
      viewBox={`0 0 ${total} ${total}`}
      role="img"
      aria-label="Feishu QR code"
      className="rounded-lg bg-white p-1.5"
    >
      <rect width={total} height={total} fill="#ffffff" />
      {matrix.data.map((row, y) =>
        row.map((dark, x) =>
          dark ? (
            <rect
              key={`${x}-${y}`}
              x={x * cellSize}
              y={y * cellSize}
              width={cellSize}
              height={cellSize}
              fill="#0b1020"
            />
          ) : null
        )
      )}
    </svg>
  )
}

export function ConnectorQrPanel({
  status,
  qrUrl,
  expiresAt,
  errorMessage,
  title,
  description,
  busy = false,
  compact = false,
  onRefresh,
  onOpenManual
}: ConnectorQrPanelProps) {
  const { t } = useTranslation()
  const [now, setNow] = useState(() => Date.now())

  useEffect(() => {
    if (status !== 'waiting_for_scan' || !expiresAt) return
    const timer = window.setInterval(() => setNow(Date.now()), 1000)
    return () => window.clearInterval(timer)
  }, [status, expiresAt])

  const remainingMs = expiresAt ? Math.max(0, expiresAt - now) : 0
  const isExpired =
    status === 'expired' ||
    (status === 'waiting_for_scan' && expiresAt != null && remainingMs === 0)
  const qrSize = compact ? 116 : 136

  return (
    <div className="flex flex-col gap-3 rounded-xl border border-border bg-muted/25 p-3.5 sm:flex-row sm:items-center">
      <div
        className="flex shrink-0 items-center justify-center rounded-xl border border-border/70 bg-background/80"
        style={{ width: qrSize + 12, height: qrSize + 12 }}
      >
        {status === 'initializing' || status === 'verifying' ? (
          <Loader2 className="size-6 animate-spin text-muted-foreground" />
        ) : qrUrl && !isExpired ? (
          <InlineQrSvg url={qrUrl} size={qrSize} />
        ) : (
          <Button type="button" size="xs" variant="outline" disabled={busy} onClick={onRefresh}>
            <RefreshCw className="size-3" />
            {t('connectors.refreshQr', 'Refresh QR')}
          </Button>
        )}
      </div>

      <div className="min-w-0 flex-1 space-y-2">
        <div className="space-y-1">
          <div className="text-[13px] font-semibold text-foreground">{title}</div>
          <p className="text-xs leading-relaxed text-muted-foreground">{description}</p>
        </div>

        {status === 'verifying' && (
          <p className="text-xs font-medium text-status-working">
            {t('connectors.verifyingBot', 'Verifying bot permissions and connecting...')}
          </p>
        )}

        {errorMessage && (
          <p role="alert" className="text-xs text-destructive">
            {errorMessage}
          </p>
        )}

        <div className="flex flex-wrap items-center justify-between gap-2 pt-0.5">
          {status === 'waiting_for_scan' && expiresAt && !isExpired ? (
            <span className="text-xs text-muted-foreground tabular-nums">
              {t('connectors.expiresIn', {
                time: formatCountdown(remainingMs),
                defaultValue: 'Expires in {{time}}'
              })}
            </span>
          ) : isExpired ? (
            <span className="text-xs text-status-attention">
              {t('connectors.qrExpired', 'QR code expired')}
            </span>
          ) : (
            <span />
          )}

          <div className="flex items-center gap-2">
            {onOpenManual && (
              <button
                type="button"
                onClick={onOpenManual}
                className="text-xs text-brand-text underline-offset-2 hover:underline"
              >
                {t('connectors.enterManualShort', 'Enter App ID & Secret manually')}
              </button>
            )}
            <Button
              type="button"
              size="xs"
              variant="outline"
              disabled={busy || status === 'verifying'}
              onClick={onRefresh}
            >
              <RefreshCw className="size-3" />
              {t('connectors.refresh', 'Refresh')}
            </Button>
          </div>
        </div>
      </div>
    </div>
  )
}
