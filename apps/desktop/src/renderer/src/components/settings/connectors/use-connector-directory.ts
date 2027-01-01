import type { Agent, ConnectorBotSummary } from '@cowoo/shared'
import { useEffect, useMemo, useState } from 'react'
import { fetchAllAgents } from '@/lib/daemon-client'
import { useWorkspaceStore } from '@/state/workspace-store'

const NO_BOTS: readonly ConnectorBotSummary[] = []

export function useConnectorDirectory(bots: readonly ConnectorBotSummary[] = NO_BOTS) {
  const daemon = useWorkspaceStore((state) => state.daemon)
  const projects = useWorkspaceStore((state) => state.projects)
  const projectAgents = useWorkspaceStore((state) => state.agentsByProject)
  const [agents, setAgents] = useState<Agent[]>([])
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState<string | null>(null)
  const [revision, setRevision] = useState(0)

  useEffect(() => {
    if (!daemon) return
    let current = true
    setLoading(true)
    setError(null)
    void fetchAllAgents(daemon)
      .then((result) => {
        if (current) setAgents(result.agents)
      })
      .catch((err: Error) => {
        if (current) setError(err.message)
      })
      .finally(() => {
        if (current) setLoading(false)
      })
    return () => {
      current = false
    }
  }, [daemon, bots, projects, projectAgents, revision])

  const agentsById = useMemo(() => new Map(agents.map((agent) => [agent.id, agent])), [agents])
  const projectsById = useMemo(
    () => new Map(projects.map((project) => [project.id, project])),
    [projects]
  )
  const unboundActiveAgents = useMemo(() => {
    const botAgentIds = new Set(bots.map((bot) => bot.agentId))
    return agents.filter(
      (agent) =>
        agent.archivedAt == null &&
        !botAgentIds.has(agent.id) &&
        (agent.scope === 'global' || (agent.projectId && projectsById.has(agent.projectId)))
    )
  }, [agents, bots, projectsById])
  return {
    agentsById,
    projectsById,
    unboundActiveAgents,
    projects,
    loading,
    error,
    refresh: () => setRevision((value) => value + 1)
  }
}
