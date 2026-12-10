import type { Agent } from '@cowoo/shared'
import { ChevronDown, ChevronRight, Plug } from 'lucide-react'
import { useCallback, useEffect, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { useConnectorsStore } from '@/state/connectors-store'
import { AgentConnectorPanel } from './AgentConnectorPanel'

export function AgentConnectorDisclosure({
  agent,
  currentProjectId
}: {
  readonly agent: Agent
  readonly currentProjectId: string
}) {
  const { t } = useTranslation()
  const feishu = useConnectorsStore((s) => s.providers.feishu)
  const [open, setOpen] = useState(false)
  const panelRef = useRef<HTMLDivElement>(null)

  const bot = feishu?.agentBots.find((b) => b.agentId === agent.id) ?? null

  const scrollIntoView = useCallback(() => {
    window.requestAnimationFrame(() => {
      panelRef.current?.scrollIntoView({ block: 'nearest', behavior: 'smooth' })
    })
  }, [])

  useEffect(() => {
    if (!open) return
    scrollIntoView()
  }, [open, scrollIntoView])

  return (
    <div ref={panelRef} className="rounded-xl border border-border bg-muted/15">
      <button
        type="button"
        onClick={() => setOpen((prev) => !prev)}
        className="flex w-full items-center justify-between gap-2 px-3 py-2.5 text-left text-xs transition hover:bg-accent/50"
      >
        <span className="inline-flex items-center gap-2 font-medium text-foreground">
          <Plug className="size-3.5 text-muted-foreground" />
          {t('settings.connectorsNav', 'Connectors')}
        </span>
        <span className="inline-flex items-center gap-1.5 text-muted-foreground">
          {bot ? (
            <>
              <span className="size-1.5 rounded-full bg-status-ready" />
              <span>
                {t('connectors.feishuShort', 'Feishu')} · {t('connectors.connected', 'Connected')}
              </span>
            </>
          ) : (
            <span>{t('connectors.none', 'None')}</span>
          )}
          {open ? <ChevronDown className="size-3.5" /> : <ChevronRight className="size-3.5" />}
        </span>
      </button>

      {open && (
        <div className="border-t border-border p-3">
          <AgentConnectorPanel
            agent={agent}
            currentProjectId={currentProjectId}
            onContentResize={scrollIntoView}
          />
        </div>
      )}
    </div>
  )
}
