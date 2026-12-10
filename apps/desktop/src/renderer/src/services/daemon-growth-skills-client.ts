import type {
  AgentSkillDocument,
  AgentSkillSummary,
  DaemonRuntimeInfo,
  LocalSkillScope,
  LocalSkillUsage,
  PromoteAgentSkillInput,
  UpsertAgentSkillInput
} from '@cowoo/shared'
import { daemonFetch } from '@/lib/daemon-client'

export interface PromoteAgentSkillResult {
  readonly ok?: boolean
  readonly targetPath?: string
  readonly path?: string
}

export interface ListLocalSkillUsageQuery {
  readonly scope?: LocalSkillScope
  readonly ownerAgentId?: string
}

export function buildGrowthQuery(params: Record<string, string | number | undefined>): string {
  const search = new URLSearchParams()
  for (const [key, value] of Object.entries(params)) {
    if (value !== undefined) search.set(key, String(value))
  }
  const qs = search.toString()
  return qs ? `?${qs}` : ''
}

export async function listAgentSkills(
  daemon: DaemonRuntimeInfo,
  agentId: string
): Promise<AgentSkillSummary[]> {
  const res = await daemonFetch<AgentSkillSummary[] | { skills: AgentSkillSummary[] }>(
    daemon,
    `/api/agents/${encodeURIComponent(agentId)}/skills`
  )
  return Array.isArray(res) ? res : res.skills
}

export async function getAgentSkill(
  daemon: DaemonRuntimeInfo,
  agentId: string,
  slug: string
): Promise<AgentSkillDocument> {
  const res = await daemonFetch<AgentSkillDocument | { skill: AgentSkillDocument }>(
    daemon,
    `/api/agents/${encodeURIComponent(agentId)}/skills/${encodeURIComponent(slug)}`
  )
  return 'skill' in res ? res.skill : res
}

export async function saveAgentSkill(
  daemon: DaemonRuntimeInfo,
  agentId: string,
  slug: string,
  input: UpsertAgentSkillInput
): Promise<AgentSkillDocument> {
  const res = await daemonFetch<AgentSkillDocument | { skill: AgentSkillDocument }>(
    daemon,
    `/api/agents/${encodeURIComponent(agentId)}/skills/${encodeURIComponent(slug)}`,
    { method: 'PUT', body: JSON.stringify(input) }
  )
  return 'skill' in res ? res.skill : res
}

export function deleteAgentSkill(
  daemon: DaemonRuntimeInfo,
  agentId: string,
  slug: string
): Promise<{ ok: boolean }> {
  return daemonFetch<{ ok: boolean }>(
    daemon,
    `/api/agents/${encodeURIComponent(agentId)}/skills/${encodeURIComponent(slug)}`,
    { method: 'DELETE' }
  )
}

export function promoteAgentSkill(
  daemon: DaemonRuntimeInfo,
  agentId: string,
  slug: string,
  input: PromoteAgentSkillInput
): Promise<PromoteAgentSkillResult> {
  return daemonFetch<PromoteAgentSkillResult>(
    daemon,
    `/api/agents/${encodeURIComponent(agentId)}/skills/${encodeURIComponent(slug)}/promote`,
    { method: 'POST', body: JSON.stringify(input) }
  )
}

export async function listLocalSkillUsage(
  daemon: DaemonRuntimeInfo,
  query: ListLocalSkillUsageQuery = {}
): Promise<LocalSkillUsage[]> {
  const qs = buildGrowthQuery({ scope: query.scope, ownerAgentId: query.ownerAgentId })
  const res = await daemonFetch<
    LocalSkillUsage[] | { usage: LocalSkillUsage[] } | { items: LocalSkillUsage[] }
  >(daemon, `/api/skills/usage${qs}`)
  if (Array.isArray(res)) return res
  return 'usage' in res ? res.usage : res.items
}
