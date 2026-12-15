import type { Agent } from '@cowoo/shared'
import { Archive, RefreshCw } from 'lucide-react'
import { Tabs } from 'radix-ui'
import { useEffect, useMemo, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { EngineLabel } from '@/components/agents/EngineLabel'
import { AgentAvatar } from '@/components/avatar/AgentAvatar'
import { Button } from '@/components/ui/button'
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogTitle
} from '@/components/ui/dialog'
import { daemonFetch } from '@/lib/daemon-client'
import { useUiShellStore } from '@/state/ui-shell-store'
import { useWorkspaceStore } from '@/state/workspace-store'
import { SettingsSection } from './SettingsGroup'

const GLOBAL_TAB = 'global'
const tabClass =
  'max-w-44 shrink-0 truncate rounded-lg px-3 py-1.5 text-[13px] font-medium text-muted-foreground transition hover:bg-accent hover:text-foreground data-[state=active]:bg-brand-soft data-[state=active]:font-semibold data-[state=active]:text-brand-text'

export function ArchivedAgentsSettingsSection() {
  const { t } = useTranslation()
  const daemon = useWorkspaceStore((state) => state.daemon)
  const projects = useWorkspaceStore((state) => state.projects)
  const [tab, setTab] = useState(GLOBAL_TAB)
  const [refresh, setRefresh] = useState(0)
  const [list, setList] = useState({ agents: [] as Agent[], loading: false, error: '' })
  const [detail, setDetail] = useState({ agent: null as Agent | null, busy: false, error: '' })
  const closeDetail = () => setDetail({ agent: null, busy: false, error: '' })
  const activeTab = projects.some((p) => p.id === tab) ? tab : GLOBAL_TAB
  const visibleAgents = useMemo(
    () =>
      list.agents.filter((a) =>
        activeTab === GLOBAL_TAB ? a.scope === 'global' : a.projectId === activeTab
      ),
    [list.agents, activeTab]
  )

  useEffect(() => {
    if (!daemon) return
    const request = new AbortController()
    setList((prev) => ({ ...prev, loading: true, error: '' }))
    void daemonFetch<{ agents: Agent[] }>(daemon, '/api/settings/archived-agents', {
      signal: request.signal
    })
      .then((result) => {
        if (!request.signal.aborted) {
          setList({ agents: result.agents, loading: false, error: '' })
        }
      })
      .catch(() => {
        if (!request.signal.aborted) {
          setList((prev) => ({
            ...prev,
            loading: false,
            error: t('settings.archivedAgentsLoadError', 'Could not load archived agents.')
          }))
        }
      })
    return () => request.abort()
    // eslint-disable-next-line react-hooks/exhaustive-deps -- avoid re-fetching when i18n t ref updates
  }, [daemon, refresh])

  async function restore(agent: Agent) {
    setDetail((prev) => ({ ...prev, busy: true, error: '' }))
    try {
      await useWorkspaceStore.getState().setAgentArchived(agent.id, false)
      setList((prev) => ({
        ...prev,
        agents: prev.agents.filter((item) => item.id !== agent.id)
      }))
      setDetail({ agent: null, busy: false, error: '' })
    } catch {
      setDetail((prev) => ({
        ...prev,
        busy: false,
        error: t('agent.restoreError', 'Could not restore this agent.')
      }))
    }
  }

  async function openHistory(agent: Agent) {
    if (!agent.projectId) return
    setDetail((prev) => ({ ...prev, busy: true, error: '' }))
    try {
      const workspace = useWorkspaceStore.getState()
      await workspace.loadProjectChildren(agent.projectId)
      const thread = useWorkspaceStore
        .getState()
        .threadsByProject[agent.projectId]?.find((item) => item.directAgentId === agent.id)
      if (!thread) {
        setDetail((prev) => ({
          ...prev,
          busy: false,
          error: t('agent.noDirectHistory', 'This agent has no direct chat history.')
        }))
        return
      }
      workspace.selectThread(agent.projectId, thread.id)
      useUiShellStore.getState().closeSettings()
    } catch {
      setDetail((prev) => ({
        ...prev,
        busy: false,
        error: t('agent.historyLoadError', 'Could not load direct chat history.')
      }))
    }
  }

  return (
    <SettingsSection
      title={t('settings.archivedAgents', 'Archived Agents')}
      headerAction={
        <Button
          variant="secondary"
          size="sm"
          disabled={list.loading || detail.busy}
          onClick={() => setRefresh((value) => value + 1)}
        >
          <RefreshCw className="size-3.5" />
          {t('settings.refreshClis', 'Refresh')}
        </Button>
      }
    >
      <Tabs.Root value={activeTab} onValueChange={setTab} className="space-y-4">
        <Tabs.List
          aria-label={t('settings.archivedAgentScopes', 'Archived agent scope')}
          className="flex items-center gap-1.5 overflow-x-auto [scrollbar-width:none]"
        >
          <Tabs.Trigger value={GLOBAL_TAB} className={tabClass}>
            {t('settings.skillsGlobalTab', 'Global')}
          </Tabs.Trigger>
          {projects.map((project) => (
            <Tabs.Trigger key={project.id} value={project.id} className={tabClass}>
              {project.name}
            </Tabs.Trigger>
          ))}
        </Tabs.List>

        <Tabs.Content key={activeTab} value={activeTab}>
          {list.error ? (
            <p
              role="alert"
              className="rounded-xl border border-destructive/30 p-4 text-sm text-destructive"
            >
              {list.error}
            </p>
          ) : list.loading ? (
            <p className="py-8 text-center text-sm text-muted-foreground">
              {t('files.loading', 'Loading…')}
            </p>
          ) : visibleAgents.length === 0 ? (
            <div className="flex flex-col items-center gap-2 rounded-xl border border-border bg-card px-6 py-12">
              <Archive className="size-6 text-muted-foreground" />
              <p className="text-sm">{t('settings.archivedAgentsEmpty', 'No archived agents')}</p>
            </div>
          ) : (
            <div className="divide-y divide-border overflow-hidden rounded-xl border border-border bg-card">
              {visibleAgents.map((agent) => (
                <button
                  key={agent.id}
                  type="button"
                  className="flex w-full items-center gap-3 px-4 py-3.5 text-left hover:bg-muted/40 focus-visible:bg-muted/40"
                  onClick={() => setDetail({ agent, busy: false, error: '' })}
                >
                  <AgentAvatar agent={agent} size="sm" />
                  <span className="min-w-0">
                    <span className="block truncate text-sm font-medium">{agent.name}</span>
                    <span className="block truncate text-xs text-muted-foreground">
                      {agent.scopeSummary || <EngineLabel engine={agent.engine} />}
                    </span>
                  </span>
                </button>
              ))}
            </div>
          )}
        </Tabs.Content>
      </Tabs.Root>

      {detail.agent && (
        <Dialog open onOpenChange={(open) => !open && !detail.busy && closeDetail()}>
          <DialogContent showClose={!detail.busy}>
            <div className="flex items-center gap-3 pr-8">
              <AgentAvatar agent={detail.agent} />
              <div className="min-w-0">
                <DialogTitle>{detail.agent.name}</DialogTitle>
                <DialogDescription>{t('agent.archived', 'Archived')}</DialogDescription>
              </div>
            </div>
            <EngineLabel engine={detail.agent.engine} className="text-xs text-muted-foreground" />
            {detail.agent.scopeSummary && (
              <p className="mt-3 text-sm">{detail.agent.scopeSummary}</p>
            )}
            {detail.error && (
              <p role="alert" className="mt-3 text-sm text-destructive">
                {detail.error}
              </p>
            )}
            <DialogFooter>
              {detail.agent.projectId && (
                <Button
                  variant="outline"
                  disabled={detail.busy}
                  onClick={() => detail.agent && void openHistory(detail.agent)}
                >
                  {t('agent.viewDirectHistory', 'View direct chat')}
                </Button>
              )}
              <Button
                disabled={detail.busy || list.loading}
                onClick={() => detail.agent && void restore(detail.agent)}
              >
                {t('agent.restore', 'Restore Agent')}
              </Button>
            </DialogFooter>
          </DialogContent>
        </Dialog>
      )}
    </SettingsSection>
  )
}
