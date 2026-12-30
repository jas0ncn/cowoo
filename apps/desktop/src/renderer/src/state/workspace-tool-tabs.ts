import type {
  ArtifactRevisionMatchTarget,
  ArtifactSelectionRef,
  GitChangeSection
} from '@cowoo/shared'

export type WorkspaceFileTab = {
  kind: 'file'
  projectId: string
  threadId: string | null
  path: string
  line?: number
  commentAnchor?: { offset: number; text: string }
  commentQuote?: string
  lineRequest?: number
  focusSelection?: ArtifactSelectionRef
  focusSelectionSeq?: number
  revisionTarget?: ArtifactRevisionMatchTarget | null
  revisionRequestSeq?: number
  initialStudioMode?: 'refine' | 'compare'
  workspacePath?: string | null
  displayName?: string
  attachmentId?: string
  draftAttachment?: { readonly draftKey: string; readonly localId: string }
  dirty?: boolean
  pinned?: true
}

export type WorkspaceGitDiffTab = {
  kind: 'git-diff'
  projectId: string
  threadId: string
  repoId: string
  repoName: string
  path: string
  section: GitChangeSection
  commitSha?: string
  commitShortSha?: string
  commitSubject?: string
  originalPath?: string
  pinned?: true
}

export type WorkspaceBrowserTab = {
  kind: 'browser'
  tabId: string
  url: string
  title?: string
  faviconUrl?: string | null
}

export type WorkspaceAgentTab = {
  kind: 'agent'
  projectId: string
  agentId: string
  busy?: boolean
  dirty?: boolean
}

export type WorkspaceDiscussionTab = {
  kind: 'discussion'
  projectId: string
  threadId: string
  discussionId: string
  topic?: string
  focusMessageId?: string
  focusRequestSeq?: number
}
export type WorkspaceToolTab =
  | WorkspaceDiscussionTab
  | WorkspaceAgentTab
  | WorkspaceFileTab
  | WorkspaceGitDiffTab
  | WorkspaceBrowserTab
  | { kind: 'changes'; projectId: string; threadId: string }

export function toolTabId(tab: WorkspaceToolTab): string {
  if (tab.kind === 'file') return JSON.stringify(['file', tab.projectId, tab.threadId, tab.path])
  if (tab.kind === 'git-diff') {
    return tab.commitSha
      ? JSON.stringify(['git-diff', tab.threadId, tab.repoId, 'commit', tab.commitSha, tab.path])
      : JSON.stringify(['git-diff', tab.threadId, tab.repoId, tab.section, tab.path])
  }
  if (tab.kind === 'browser') return `browser/${tab.tabId}`
  if (tab.kind === 'agent') return JSON.stringify(['agent', tab.projectId, tab.agentId])
  if (tab.kind === 'discussion')
    return JSON.stringify(['discussion', tab.threadId, tab.discussionId])
  return `changes/${tab.threadId}`
}

export interface WorkspaceTabs {
  toolTabs: WorkspaceToolTab[]
  activeToolTab: string
}

export function openToolTab(state: WorkspaceTabs, tab: WorkspaceToolTab): WorkspaceTabs {
  const id = toolTabId(tab)
  const existing = state.toolTabs.find((item) => toolTabId(item) === id)
  if (tab.kind === 'file' && tab.line != null) {
    if (existing?.kind === 'file' && existing.commentQuote) {
      tab = { ...tab, commentQuote: tab.commentQuote, commentAnchor: tab.commentAnchor }
    }
    const previousRequest = existing?.kind === 'file' ? existing.lineRequest : undefined
    tab = { ...tab, lineRequest: (previousRequest ?? 0) + 1 }
  }
  if (tab.kind === 'file' && tab.focusSelection) {
    const prevSeq = existing?.kind === 'file' ? existing.focusSelectionSeq : undefined
    tab = { ...tab, focusSelectionSeq: (prevSeq ?? 0) + 1 }
  }
  if (tab.kind === 'file' && tab.revisionTarget !== undefined) {
    const prevRevSeq = existing?.kind === 'file' ? existing.revisionRequestSeq : undefined
    tab = { ...tab, revisionRequestSeq: (prevRevSeq ?? 0) + 1 }
  }
  if (tab.kind === 'discussion') {
    const previous = existing?.kind === 'discussion' ? existing : undefined
    tab = {
      ...previous,
      ...tab,
      focusMessageId: tab.focusMessageId,
      focusRequestSeq: (previous?.focusRequestSeq ?? 0) + (tab.focusMessageId ? 1 : 0)
    }
  }
  if (existing) {
    const next =
      (existing.kind === 'file' && tab.kind === 'file') ||
      (existing.kind === 'git-diff' && tab.kind === 'git-diff')
        ? { ...existing, ...tab }
        : tab.kind === 'agent'
          ? existing
          : tab
    return {
      activeToolTab: id,
      toolTabs: state.toolTabs.map((item) => (item === existing ? next : item))
    }
  }
  const preview =
    tab.kind === 'file' && !tab.pinned
      ? state.toolTabs.find((item) => item.kind === 'file' && !item.pinned && !item.dirty)
      : tab.kind === 'git-diff' && !tab.pinned
        ? state.toolTabs.find((item) => item.kind === 'git-diff' && !item.pinned)
        : undefined
  return {
    activeToolTab: id,
    toolTabs: preview
      ? state.toolTabs.map((item) => (item === preview ? tab : item))
      : [...state.toolTabs, tab]
  }
}

export function closeToolTab(state: WorkspaceTabs, id: string): WorkspaceTabs {
  const index = state.toolTabs.findIndex((item) => toolTabId(item) === id)
  const toolTabs = state.toolTabs.filter((item) => toolTabId(item) !== id)
  const next = toolTabs[index] ?? toolTabs[index - 1]
  return {
    toolTabs,
    activeToolTab:
      state.activeToolTab === id ? (next ? toolTabId(next) : 'home') : state.activeToolTab
  }
}
