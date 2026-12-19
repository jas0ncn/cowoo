import { CHIEF_THREAD_ID, type Project } from '@cowoo/shared'
import type { WorkspaceState } from './workspace-state'

const STORAGE_KEY = 'cowoo.workspace.navigation'
const strings = (items: unknown[]) => [
  ...new Set(items.filter((item): item is string => typeof item === 'string'))
]

export interface WorkspaceNavigation {
  projectOrder: string[]
  expandedProjectIds: string[]
  expandedThreadListProjectIds: string[]
}

export function restoreWorkspaceNavigation(storage: Storage): WorkspaceNavigation | null {
  try {
    const value: unknown = JSON.parse(storage.getItem(STORAGE_KEY) ?? 'null')
    if (!value || typeof value !== 'object') return null
    const data = value as Record<string, unknown>
    if (!Array.isArray(data.projectOrder) || !Array.isArray(data.expandedProjectIds)) return null
    return {
      projectOrder: strings(data.projectOrder),
      expandedProjectIds: strings(data.expandedProjectIds),
      expandedThreadListProjectIds: Array.isArray(data.expandedThreadListProjectIds)
        ? strings(data.expandedThreadListProjectIds)
        : []
    }
  } catch {
    return null
  }
}

export function orderProjects(projects: readonly Project[], order: readonly string[]): Project[] {
  const byId = new Map(projects.map((project) => [project.id, project]))
  const sorted = order.flatMap((id) => {
    const project = byId.get(id)
    if (!project) return []
    byId.delete(id)
    return [project]
  })
  return [...sorted, ...byId.values()]
}

export function moveProject(
  projects: Project[],
  fromId: string,
  toId: string,
  after: boolean
): Project[] {
  const source = projects.findIndex((project) => project.id === fromId)
  const target = projects.findIndex((project) => project.id === toId)
  if (source < 0 || target < 0 || source === target) return projects
  const next = [...projects]
  const [project] = next.splice(source, 1)
  const index = next.findIndex((item) => item.id === toId)
  next.splice(index + Number(after), 0, project!)
  return next.every((item, i) => item === projects[i]) ? projects : next
}

export function saveWorkspaceNavigation(storage: Storage, navigation: WorkspaceNavigation) {
  try {
    storage.setItem(STORAGE_KEY, JSON.stringify(navigation))
  } catch {
    /* Keep navigation usable if storage is unavailable. */
  }
}

export function persistWorkspaceNavigation(state: WorkspaceState, previous: WorkspaceState) {
  if (!state.bootstrapped || state.connectionError) return
  if (
    state.bootstrapped === previous.bootstrapped &&
    state.projects === previous.projects &&
    state.expandedProjectIds === previous.expandedProjectIds &&
    state.expandedThreadListProjectIds === previous.expandedThreadListProjectIds
  )
    return
  saveWorkspaceNavigation(localStorage, {
    projectOrder: state.projects.map((project) => project.id),
    expandedProjectIds: [...state.expandedProjectIds],
    expandedThreadListProjectIds: [...state.expandedThreadListProjectIds]
  })
}

export async function restoreWorkspaceState(
  projectList: Project[],
  set: (state: Partial<WorkspaceState>) => void,
  get: () => WorkspaceState
) {
  const saved = restoreWorkspaceNavigation(localStorage)
  const projects = orderProjects(projectList, saved?.projectOrder ?? [])
  const ids = new Set(projects.map((p) => p.id))
  const expandedProjectIds = new Set(
    saved
      ? saved.expandedProjectIds.filter((id) => ids.has(id))
      : projects.slice(0, 1).map((p) => p.id)
  )
  set({
    projects,
    activeProjectId: null,
    activeThreadId: CHIEF_THREAD_ID,
    pendingDirectAgentId: null,
    expandedProjectIds,
    expandedThreadListProjectIds: new Set(
      saved?.expandedThreadListProjectIds.filter((id) => ids.has(id))
    ),
    expandedArchivedProjectIds: new Set<string>()
  })
  await Promise.all([...expandedProjectIds].map((id) => get().loadProjectChildren(id)))
}
