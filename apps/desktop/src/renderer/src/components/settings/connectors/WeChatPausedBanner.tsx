import { AlertTriangle, QrCode } from 'lucide-react'
import { useEffect, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { Button } from '@/components/ui/button'

interface WeChatPausedBannerProps {
  readonly pausedUntil: number | null
  readonly busy: boolean
  onRescan(): void
  onDisconnect(): void
}

function formatRemaining(ms: number): string {
  const totalSec = Math.max(0, Math.ceil(ms / 1000))
  const mins = Math.floor(totalSec / 60)
  const secs = totalSec % 60
  return `${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')}`
}

export function WeChatPausedBanner({
  pausedUntil,
  busy,
  onRescan,
  onDisconnect
}: WeChatPausedBannerProps) {
  const { t } = useTranslation()
  const [now, setNow] = useState(() => Date.now())

  useEffect(() => {
    if (!pausedUntil) return
    const timer = window.setInterval(() => setNow(Date.now()), 1000)
    return () => window.clearInterval(timer)
  }, [pausedUntil])

  const remainingMs = pausedUntil ? Math.max(0, pausedUntil - now) : 0

  return (
    <div
      role="alert"
      className="space-y-3 rounded-xl border border-status-attention/35 bg-status-attention/10 p-4"
    >
      <div className="flex items-start gap-2.5">
        <AlertTriangle className="mt-0.5 size-4 shrink-0 text-status-attention" />
        <div className="min-w-0 space-y-1">
          <p className="text-[13.5px] font-semibold text-foreground">
            {t(
              'connectors.weixinPausedTitle',
              'WeChat session expired — paused for 1 hour to protect your account'
            )}
          </p>
          <p className="text-xs leading-relaxed text-muted-foreground">
            {t(
              'connectors.weixinPausedDesc',
              'All polling and replies are halted. Re-scan the QR code to replace credentials and reconnect immediately.'
            )}
          </p>
          {remainingMs > 0 && (
            <p className="text-xs font-medium text-status-attention tabular-nums">
              {t('connectors.weixinPausedRemaining', {
                time: formatRemaining(remainingMs),
                defaultValue: 'Pause remaining: {{time}}'
              })}
            </p>
          )}
        </div>
      </div>

      <div className="flex flex-wrap items-center gap-2">
        <Button type="button" size="sm" disabled={busy} onClick={onRescan}>
          <QrCode className="size-3.5" />
          {t('connectors.weixinRescanReconnect', 'Re-scan QR to Reconnect')}
        </Button>
        <Button
          type="button"
          size="xs"
          variant="ghost"
          className="text-destructive hover:bg-destructive/10 hover:text-destructive"
          disabled={busy}
          onClick={onDisconnect}
        >
          {t('connectors.disconnect', 'Disconnect')}
        </Button>
      </div>
    </div>
  )
}
