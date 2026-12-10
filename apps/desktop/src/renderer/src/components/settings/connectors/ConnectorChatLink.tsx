import { ExternalLink } from 'lucide-react'
import type { ReactNode } from 'react'
import { openConnectorExternalUrl } from '@/lib/connector-links'

export function ConnectorChatLink({
  label,
  url,
  tooltip,
  leading
}: {
  readonly label: string
  readonly url: string | null
  readonly tooltip: string
  readonly leading?: ReactNode
}) {
  if (!url) {
    return (
      <span className="flex min-w-0 items-center gap-2 text-xs font-semibold text-foreground">
        {leading}
        <span className="truncate">{label}</span>
      </span>
    )
  }

  return (
    <button
      type="button"
      title={tooltip}
      aria-label={`${label} — ${tooltip}`}
      onClick={() => openConnectorExternalUrl(url)}
      className="group flex min-w-0 cursor-pointer items-center gap-1.5 rounded text-left text-xs font-semibold text-foreground transition hover:text-brand-text focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-ring"
    >
      {leading}
      <span className="truncate group-hover:underline">{label}</span>
      <ExternalLink className="size-3 shrink-0 text-muted-foreground transition group-hover:text-brand-text" />
    </button>
  )
}
