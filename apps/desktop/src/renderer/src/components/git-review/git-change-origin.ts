import type { GitFileAttributionSummary } from '@cowoo/shared'
import type { TFunction } from 'i18next'

export interface ChangeOriginBadge {
  readonly label: string
  readonly tooltipSource: string
  readonly isCurrentDirect: boolean
}

export function resolveChangeOriginBadge(
  attribution: GitFileAttributionSummary | null | undefined,
  currentThreadId: string | null,
  t: TFunction
): ChangeOriginBadge | null {
  if (!attribution) return null
  if (attribution.isDirectThread) {
    const isCurrentDirect = Boolean(currentThreadId && attribution.threadId === currentThreadId)
    const label = isCurrentDirect
      ? t('diff.originCurrentDirect', 'This direct chat')
      : t('diff.originDirect', 'Direct chat')
    return { label, tooltipSource: label, isCurrentDirect }
  }
  const title = attribution.threadTitle?.trim()
  if (!title) return null
  return { label: title, tooltipSource: title, isCurrentDirect: false }
}

export function formatChangeFileTooltip(
  filePath: string,
  origin: ChangeOriginBadge | null,
  t: TFunction
): string {
  if (!origin) return filePath
  return `${filePath}\n${t('diff.originSourceTooltip', 'From: {{source}}', { source: origin.tooltipSource })}`
}
