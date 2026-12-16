import type { EngineProbeStatus } from '@cowoo/shared'
import { AlertTriangle } from 'lucide-react'
import { useTranslation } from 'react-i18next'

export function EngineCompatibilityWarning({ probe }: { probe: EngineProbeStatus }) {
  const { t } = useTranslation()
  if (probe.compatibilityIssue !== 'opencode-v1') return null
  return (
    <div
      role="alert"
      className="mt-1.5 flex items-start gap-2 rounded-lg border border-status-attention/40 bg-status-attention/10 px-3 py-2 text-xs text-foreground"
    >
      <AlertTriangle className="mt-0.5 size-3.5 shrink-0 text-status-attention" />
      <span>
        {t(
          'settings.opencodeV1Warning',
          'OpenCode v1 is no longer supported. Upgrade to OpenCode v2 to use it with Cowoo.'
        )}
      </span>
    </div>
  )
}
