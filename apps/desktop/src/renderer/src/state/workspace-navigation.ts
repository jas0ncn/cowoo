import { CHIEF_THREAD_ID, isThreadArchived, type Project } from '@cowoo/shared'
import { sortActiveTaskThreads } from './thread-focus-target'
import type { WorkspaceState } from './workspace-state'

const STORAGE_KEY = 'cowoo.workspace.navigation'
const strings = (items: unknown[]) => [
  ...new Set(items.filter((item): item is string => typeof item === 'string'))
]
const parseId = (item: unknown) => (typeof item === 'string' ? item : null)

export interface WorkspaceNavigation {
  projectOrder: string[]
  expandedProjectIds: string[]
  expandedThreadListProjectIds: string[]
  activeProjectId: string | null
  activeThreadId: string | null
  pendingDirectAgentId: string | null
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
        : [],
      activeProjectId: parseId(data.activeProjectId),
      activeThreadId: parseId(data.activeThreadId),
      pendingDirectAgentId: parseId(data.pendingDirectAgentId)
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
    state.expandedThreadListProjectIds === previous.expandedThreadListProjectIds &&
    state.activeProjectId === previous.activeProjectId &&
    state.activeThreadId === previous.activeThreadId &&
    state.pendingDirectAgentId === previous.pendingDirectAgentId
  )
    return
  saveWorkspaceNavigation(localStorage, {
    projectOrder: state.projects.map((project) => project.id),
    expandedProjectIds: [...state.expandedProjectIds],
    expandedThreadListProjectIds: [...state.expandedThreadListProjectIds],
    activeProjectId: state.activeProjectId,
    activeThreadId: state.activeThreadId,
    pendingDirectAgentId: state.pendingDirectAgentId
  })
}

export async function restoreWorkspaceState(
  projectList: Project[],
  set: (state: Partial<WorkspaceState>) => void,
  get: () => WorkspaceState
) {
  const saved = restoreWorkspaceNavigation(localStorage)
  const projects = orderProjects(projectList, saved?.projectOrder ?? [])
  const chiefSelected = saved?.activeThreadId === CHIEF_THREAD_ID && !saved.activeProjectId
  const activeProjectId = chiefSelected
    ? null
    : projects.some((p) => p.id === saved?.activeProjectId)
      ? saved!.activeProjectId
      : (projects[0]?.id ?? null)
  const expandedProjectIds = new Set(
    saved
      ? saved.expandedProjectIds.filter((id) => projects.some((p) => p.id === id))
      : activeProjectId
        ? [activeProjectId]
        : []
  )
  set({
    projects,
    activeProjectId,
    ...(chiefSelected && { activeThreadId: CHIEF_THREAD_ID, pendingDirectAgentId: null }),
    expandedProjectIds,
    expandedThreadListProjectIds: new Set(saved?.expandedThreadListProjectIds),
    expandedArchivedProjectIds: new Set<string>()
  })
  const toLoad = new Set(expandedProjectIds)
  if (activeProjectId) toLoad.add(activeProjectId)
  await Promise.all([...toLoad].map((id) => get().loadProjectChildren(id)))
  if (activeProjectId) {
    const threads = get().threadsByProject[activeProjectId] ?? []
    const sameProject = activeProjectId === saved?.activeProjectId
    const savedThread =
      sameProject && saved?.activeThreadId
        ? threads.find((t) => t.id === saved.activeThreadId)
        : undefined
    const activeThreadId = savedThread
      ? savedThread.id
      : sameProject && !saved?.activeThreadId
        ? null
        : (sortActiveTaskThreads(threads)[0]?.id ?? null)
    const pendingDirectAgentId =
      sameProject &&
      !activeThreadId &&
      saved?.pendingDirectAgentId &&
      get().agentsByProject[activeProjectId]?.some((a) => a.id === saved.pendingDirectAgentId)
        ? saved.pendingDirectAgentId
        : null
    const savedIsArchived = Boolean(savedThread && isThreadArchived(savedThread))
    set({
      activeThreadId,
      pendingDirectAgentId,
      ...(savedIsArchived && {
        expandedProjectIds: new Set([...get().expandedProjectIds, activeProjectId]),
        expandedArchivedProjectIds: new Set([activeProjectId])
      })
    })
  }
}
