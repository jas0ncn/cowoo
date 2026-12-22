import type { WooReviewStatus as Status } from '@cowoo/shared'
import { LoaderCircle } from 'lucide-react'
import { useTranslation } from 'react-i18next'
import { useMemoryAction, useMemoryQuery } from '../memory/memory-client'
import { Button } from '../ui/button'

export function WooReviewStatus() {
  const { t } = useTranslation()
  const path = '/api/woo/look-back'
  const { data } = useMemoryQuery<Status>(path)
  const { run, busy } = useMemoryAction()
  if (data !== 'running' && data !== 'failed') return null
  return (
    <div
      role="status"
      className="flex shrink-0 items-center gap-2 border-t border-border/60 px-4 py-3 text-xs text-muted-foreground"
    >
      {data === 'running' || busy ? (
        <>
          <LoaderCircle
            aria-hidden
            className="size-3.5 shrink-0 animate-spin text-brand-text motion-reduce:animate-none"
          />
          {t('wooSetup.reviewing')}
        </>
      ) : (
        <>
          <span className="flex-1">{t('wooSetup.reviewFailed')}</span>
          <Button size="xs" variant="ghost" onClick={() => void run(path + '/retry', {}, () => {})}>
            {t('woo.retry')}
          </Button>
        </>
      )}
    </div>
  )
}
