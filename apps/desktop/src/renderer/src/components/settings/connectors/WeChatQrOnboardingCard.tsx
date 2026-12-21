import type { WeixinQrSession } from '@cowoo/shared'
import { Loader2, RefreshCw } from 'lucide-react'
import { useEffect, useMemo, useState, type FormEvent } from 'react'
import { useTranslation } from 'react-i18next'
import { encode } from 'uqr'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'

interface WeChatQrOnboardingCardProps {
  readonly session: WeixinQrSession
  readonly busy: boolean
  onSubmitVerifyCode(pin: string): void
  onRefresh(): void
  onCancel(): void
}

function WeChatQrSvg({
  content,
  size = 136
}: {
  readonly content: string
  readonly size?: number
}) {
  const matrix = useMemo(() => encode(content, { ecc: 'M', border: 2 }), [content])
  const total = matrix.size
  return (
    <svg
      width={size}
      height={size}
      viewBox={`0 0 ${total} ${total}`}
      role="img"
      aria-label="WeChat QR code"
      className="rounded-lg bg-white p-1.5"
    >
      <rect width={total} height={total} fill="#ffffff" />
      {matrix.data.map((row, y) =>
        row.map((dark, x) =>
          dark ? <rect key={`${x}-${y}`} x={x} y={y} width={1} height={1} fill="#0b1020" /> : null
        )
      )}
    </svg>
  )
}

export function WeChatQrOnboardingCard({
  session,
  busy,
  onSubmitVerifyCode,
  onRefresh,
  onCancel
}: WeChatQrOnboardingCardProps) {
  const { t } = useTranslation()
  const [pin, setPin] = useState('')

  useEffect(() => {
    if (session.status !== 'need_verifycode') {
      setPin('')
    }
  }, [session.status, session.qrContent])

  const handlePinSubmit = (event: FormEvent) => {
    event.preventDefault()
    const trimmed = pin.trim()
    if (!trimmed) return
    onSubmitVerifyCode(trimmed)
  }

  const isExpired = session.status === 'expired'
  const isScanned = session.status === 'scaned' || session.status === 'scaned_but_redirect'
  const needsPin = session.status === 'need_verifycode'
  const isBlocked = session.status === 'verify_code_blocked'

  return (
    <div className="flex flex-col gap-4 rounded-xl border border-border bg-muted/25 p-4 sm:flex-row sm:items-start">
      <div className="flex size-[148px] shrink-0 items-center justify-center rounded-xl border border-border/70 bg-background/80">
        {session.status === 'initializing' ? (
          <Loader2 className="size-6 animate-spin text-muted-foreground" />
        ) : session.qrContent && !isExpired ? (
          <WeChatQrSvg content={session.qrContent} />
        ) : (
          <Button type="button" size="xs" variant="outline" disabled={busy} onClick={onRefresh}>
            <RefreshCw className="size-3" />
            {t('connectors.weixinRefreshQr', 'Refresh QR Code')}
          </Button>
        )}
      </div>

      <div className="min-w-0 flex-1 space-y-2.5">
        <div className="space-y-1">
          <div className="text-[13.5px] font-semibold text-foreground">
            {t('connectors.weixinScanTitle', 'Scan with WeChat to connect')}
          </div>
          <p className="text-xs leading-relaxed text-muted-foreground">
            {t(
              'connectors.weixinScanDesc',
              'Open WeChat on your phone and scan this QR code, then confirm binding ClawBot.'
            )}
          </p>
        </div>

        {(session.status === 'wait' || isBlocked) && (
          <div className="space-y-1">
            {isBlocked && (
              <p role="status" className="text-xs font-medium text-status-attention">
                {t('connectors.weixinVerifyBlocked', 'Too many failed attempts — QR refreshed')}
              </p>
            )}
            <div className="inline-flex items-center gap-1.5 text-xs text-muted-foreground">
              <Loader2 className="size-3.5 animate-spin" />
              <span>{t('connectors.weixinWaitingScan', 'Waiting for scan…')}</span>
            </div>
          </div>
        )}

        {isScanned && (
          <p className="text-xs font-medium text-status-ready">
            {t('connectors.weixinScannedConfirm', 'Scanned — confirm on your phone')}
          </p>
        )}

        {isExpired && (
          <p className="text-xs font-medium text-status-attention">
            {t('connectors.weixinQrExpired', 'QR code expired')}
          </p>
        )}

        {needsPin && (
          <form onSubmit={handlePinSubmit} className="space-y-1.5">
            <label
              htmlFor="weixin-verify-pin"
              className="block text-xs font-medium text-foreground"
            >
              {t('connectors.weixinPinPrompt', 'Enter the numeric code shown in WeChat')}
            </label>
            <div className="flex items-center gap-2">
              <Input
                id="weixin-verify-pin"
                value={pin}
                onChange={(e) => setPin(e.target.value)}
                placeholder={t('connectors.weixinPinPlaceholder', 'Verification code')}
                inputMode="numeric"
                autoComplete="one-time-code"
                disabled={busy}
                className="h-8 max-w-[180px] text-xs"
              />
              <Button type="submit" size="xs" disabled={busy || !pin.trim()}>
                {t('connectors.weixinSubmitPin', 'Submit Code')}
              </Button>
            </div>
            {session.verifyCodeError && (
              <p role="alert" className="text-xs text-destructive">
                {t('connectors.weixinPinIncorrect', 'Incorrect code. Please try again.')}
              </p>
            )}
          </form>
        )}

        {session.errorMessage && (
          <p role="alert" className="text-xs text-destructive">
            {session.errorMessage}
          </p>
        )}

        <div className="flex flex-wrap items-center gap-2 pt-1">
          <Button type="button" size="xs" variant="outline" disabled={busy} onClick={onRefresh}>
            <RefreshCw className="size-3" />
            {isExpired
              ? t('connectors.weixinRefreshQr', 'Refresh QR Code')
              : t('connectors.refresh', 'Refresh')}
          </Button>
          <Button type="button" size="xs" variant="ghost" disabled={busy} onClick={onCancel}>
            {t('common.cancel', 'Cancel')}
          </Button>
        </div>
      </div>
    </div>
  )
}
