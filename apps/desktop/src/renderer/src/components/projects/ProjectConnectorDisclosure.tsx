import { ConnectorBrandIcon } from '@/components/settings/connectors/ConnectorBrandIcon'
import { ChevronDown, ChevronRight } from 'lucide-react'
import { useEffect, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { useConnectorsStore } from '@/state/connectors-store'
import { useUiShellStore } from '@/state/ui-shell-store'
import { ProjectConnectorPanel } from './ProjectConnectorPanel'

export function ProjectConnectorDisclosure({
  projectId,
  projectName
}: {
  readonly projectId: string
  readonly projectName: string
}) {
  const { t } = useTranslation()
  const feishu = useConnectorsStore((s) => s.providers.feishu)
  const [open, setOpen] = useState(false)
  const panelRef = useRef<HTMLDivElement>(null)

  useEffect(() => {
    if (!open) return
    const frame = window.requestAnimationFrame(() => {
      panelRef.current?.scrollIntoView({ block: 'nearest', behavior: 'smooth' })
    })
    return () => window.cancelAnimationFrame(frame)
  }, [open])

  const binding =
    feishu?.bindings.find((b) => b.scope === 'project' && b.projectId === projectId) ?? null
  const isActive = binding?.status === 'active'

  return (
    <div ref={panelRef} className="rounded-xl border border-border bg-muted/15">
      <button
        type="button"
        aria-expanded={open}
        onClick={() => setOpen((prev) => !prev)}
        className="flex w-full items-center justify-between gap-2 px-3 py-2.5 text-left text-xs transition hover:bg-accent/50"
      >
        <span className="inline-flex items-center gap-2 font-medium text-foreground">
          <ConnectorBrandIcon brand="feishu" />
          {t('connectors.feishuTopicGroup', 'Feishu Topic Group')}
        </span>
        <span className="inline-flex items-center gap-1.5 text-muted-foreground">
          {binding ? (
            <>
              <span
                className={
                  isActive
                    ? 'size-1.5 rounded-full bg-status-ready'
                    : 'size-1.5 rounded-full bg-status-attention'
                }
              />
              <span>
                {isActive ? t('connectors.active', 'Active') : t('connectors.paused', 'Paused')}
              </span>
            </>
          ) : (
            <span className="text-primary">
              {t('connectors.createTopicGroup', 'Create Topic Group')}
            </span>
          )}
          {open ? <ChevronDown className="size-3.5" /> : <ChevronRight className="size-3.5" />}
        </span>
      </button>

      {open && (
        <div className="border-t border-border p-3">
          <ProjectConnectorPanel
            projectId={projectId}
            projectName={projectName}
            onBeforeOpenSettings={() => useUiShellStore.getState().closeProjectEditor()}
          />
        </div>
      )}
    </div>
  )
}
