import { toolTabId, type WorkspaceToolTab, type WorkspaceTabs } from './workspace-tool-tabs'

export type SidebarDrawer = 'artifacts' | 'files' | 'changes' | null
export interface SidebarSession extends WorkspaceTabs {
  mountKey?: string
  drawer?: SidebarDrawer
  revealedTools?: string[]
}

export function isRightSidebarVisible(open: boolean, session?: SidebarSession): boolean {
  return open || Boolean(session?.revealedTools?.length)
}
export function sidebarDrawer(session: SidebarSession): SidebarDrawer {
  return session.drawer ?? null
}
export const EMPTY_TABS: SidebarSession = { activeToolTab: 'home', toolTabs: [] }
export const sidebarKey = (projectId: string | null, threadId: string | null) =>
  JSON.stringify([projectId, threadId])

export interface ParsedSidebarScope {
  readonly projectId: string | null
  readonly threadId: string | null
  readonly pendingDirectAgentId: string | null
}

export function parseSidebarScope(scope: string): ParsedSidebarScope {
  const parsed = JSON.parse(scope) as [string | null, string | null, string?, string?]
  const projectId = parsed[0] ?? null
  const threadId = parsed[1] ?? null
  const pendingDirectAgentId =
    projectId !== null &&
    threadId === null &&
    parsed[2] === 'direct' &&
    typeof parsed[3] === 'string' &&
    parsed[3].length > 0
      ? parsed[3]
      : null
  return { projectId, threadId, pendingDirectAgentId }
}
type RightSidebar = { sessions: Record<string, SidebarSession>; rightSidebarOpen: boolean }
const storageKey = 'cowoo.rightSidebar'

type PersistedToolTab = Exclude<WorkspaceToolTab, { kind: 'agent' }>

function isToolTab(value: unknown): value is PersistedToolTab {
  if (!value || typeof value !== 'object' || !('kind' in value)) return false
  if (value.kind === 'browser') {
    return (
      'tabId' in value &&
      typeof value.tabId === 'string' &&
      value.tabId.length > 0 &&
      'url' in value &&
      typeof value.url === 'string' &&
      (!('title' in value) || typeof value.title === 'string') &&
      (!('faviconUrl' in value) ||
        value.faviconUrl === null ||
        typeof value.faviconUrl === 'string')
    )
  }
  if (!('projectId' in value) || typeof value.projectId !== 'string' || !('threadId' in value))
    return false
  if (value.kind === 'discussion')
    return (
      typeof value.threadId === 'string' &&
      'discussionId' in value &&
      typeof value.discussionId === 'string' &&
      (!('topic' in value) || typeof value.topic === 'string') &&
      !('focusMessageId' in value) &&
      !('focusRequestSeq' in value)
    )
  if (value.kind === 'changes') return typeof value.threadId === 'string'
  if (value.kind === 'git-diff') {
    return (
      typeof value.threadId === 'string' &&
      'repoId' in value &&
      typeof value.repoId === 'string' &&
      'repoName' in value &&
      typeof value.repoName === 'string' &&
      'path' in value &&
      typeof value.path === 'string' &&
      'section' in value &&
      (value.section === 'staged' || value.section === 'unstaged') &&
      (!('pinned' in value) || value.pinned === true)
    )
  }
  return (
    value.kind === 'file' &&
    (value.threadId === null || typeof value.threadId === 'string') &&
    'path' in value &&
    typeof value.path === 'string' &&
    (!('line' in value) || Number.isInteger(value.line)) &&
    (!('workspacePath' in value) ||
      value.workspacePath === null ||
      typeof value.workspacePath === 'string') &&
    (!('displayName' in value) || typeof value.displayName === 'string') &&
    (!('attachmentId' in value) ||
      (typeof value.attachmentId === 'string' && value.attachmentId.length > 0)) &&
    !('draftAttachment' in value) &&
    (!('pinned' in value) || value.pinned === true) &&
    !('dirty' in value)
  )
}

export function restoreRightSidebar(storage: Storage): RightSidebar {
  const defaults: RightSidebar = { rightSidebarOpen: true, sessions: {} }
  try {
    const saved = JSON.parse(storage.getItem(storageKey) ?? 'null')
    if (!saved) return defaults
    const sessions: RightSidebar['sessions'] = {}
    if (saved.sessions && typeof saved.sessions === 'object') {
      for (const [key, value] of Object.entries(saved.sessions)) {
        let context: unknown
        try {
          context = JSON.parse(key)
        } catch {
          continue
        }
        if (
          !Array.isArray(context) ||
          ![2, 4].includes(context.length) ||
          !context.every((x) => x === null || typeof x === 'string')
        )
          continue
        if (
          !value ||
          typeof value !== 'object' ||
          !('toolTabs' in value) ||
          !Array.isArray(value.toolTabs)
        )
          continue
        const toolTabs = value.toolTabs.filter(isToolTab)
        const selected = 'activeToolTab' in value && value.activeToolTab
        sessions[key] = {
          toolTabs,
          activeToolTab:
            typeof selected === 'string' && toolTabs.some((t) => toolTabId(t) === selected)
              ? selected
              : 'home'
        }
      }
    } else if (Array.isArray(saved.toolTabs)) {
      const tabs: PersistedToolTab[] = saved.toolTabs.filter(isToolTab)
      const selected = tabs.find((t) => toolTabId(t) === saved.activeToolTab)
      for (const tab of tabs) {
        // Legacy browser tabs have no recorded project or thread.
        const owner = tab.kind === 'browser' ? undefined : tab
        const key = sidebarKey(owner?.projectId ?? null, owner?.threadId ?? null)
        const session = (sessions[key] ??= { activeToolTab: 'home', toolTabs: [] })
        session.toolTabs.push(tab)
        if (selected === tab) session.activeToolTab = toolTabId(tab)
      }
    }
    return { rightSidebarOpen: saved.rightSidebarOpen !== false, sessions }
  } catch {
    return defaults
  }
}

export function saveRightSidebar(storage: Storage, { rightSidebarOpen, sessions }: RightSidebar) {
  const savedSessions = Object.fromEntries(
    Object.entries(sessions).map(([scope, { toolTabs, activeToolTab }]) => {
      const tabs = toolTabs.filter(
        (tab) => tab.kind !== 'agent' && !(tab.kind === 'file' && tab.draftAttachment)
      )
      return [
        scope,
        {
          toolTabs: tabs,
          activeToolTab: tabs.some((tab) => toolTabId(tab) === activeToolTab)
            ? activeToolTab
            : 'home'
        }
      ]
    })
  )
  storage.setItem(
    storageKey,
    JSON.stringify({ rightSidebarOpen, sessions: savedSessions }, (key, value) =>
      key === 'focusRequestSeq' ||
      key === 'focusMessageId' ||
      key === 'dirty' ||
      key === 'lineRequest'
        ? undefined
        : value
    )
  )
}
