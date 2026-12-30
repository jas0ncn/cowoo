import {
  normalizeAgentNameKey,
  formatBrowserDisplayHost,
  type Agent,
  type SessionMentionItem,
  type WorkspaceDirectory,
  type WorkspaceMention
} from '@cowoo/shared'
import { useMemo } from 'react'
import { useWorkspaceFileRequest } from '@/components/files/use-workspace-file-request'
import { useSingleMountName } from '@/components/files/workspace-display-path'
import { useCurrentSidebarTabs } from '@/state/ui-shell-store'
import type { MentionOption } from './MentionPickerPopover'
import { useSessionMentions } from './use-session-mentions'

export interface MentionOptionsResult {
  readonly sessionsPending: boolean
  readonly options: MentionOption[]
  readonly totalSessionsInProject: number
  readonly hasMoreSessionsHint: boolean
  readonly hiddenArchivedCount: number
}

export function useMentionOptions(
  agents: readonly Agent[],
  projectId: string | null,
  threadId: string,
  query: string,
  pickerOpen: boolean
): MentionOptionsResult {
  const workspace = useMemo(
    () => ({ projectId: projectId ?? '', threadId: threadId || null }),
    [projectId, threadId]
  )
  const mount = useSingleMountName(workspace)
  const { toolTabs } = useCurrentSidebarTabs()
  const matches = useWorkspaceFileRequest<WorkspaceMention[]>(
    workspace,
    'mentions',
    query,
    pickerOpen && Boolean(projectId)
  )
  const sessions = useSessionMentions(projectId, threadId, query, pickerOpen)
  const filtering = Boolean(query.trim())
  const root = useWorkspaceFileRequest<WorkspaceDirectory>(
    workspace,
    'tree',
    mount ?? '',
    pickerOpen && Boolean(projectId) && !filtering
  )
  return useMemo<MentionOptionsResult>(() => {
    const sessionsRes = sessions ?? { items: [], totalInProject: 0, hiddenArchivedCount: 0 }
    const items = matches?.data ?? []
    const key = normalizeAgentNameKey(query)
    const options: MentionOption[] = (projectId === null ? [] : agents)
      .filter(
        (a) =>
          normalizeAgentNameKey(a.name).includes(key) ||
          a.scopeSummary.toLowerCase().includes(query)
      )
      .toSorted(
        (a, b) =>
          Number(normalizeAgentNameKey(b.name) === key) -
          Number(normalizeAgentNameKey(a.name) === key)
      )
      .map((agent) => ({ kind: 'agent', agent }))

    const sessionOptions: Array<{
      kind: 'session'
      path: string
      name: string
      source: SessionMentionItem['source']
      meta: SessionMentionItem
    }> = sessionsRes.items.map((item) => ({
      kind: 'session',
      path: item.sessionKey,
      name: item.title,
      source: item.source,
      meta: item
    }))
    options.push(...sessionOptions)

    const result = {
      options,
      sessionsPending: sessions === null,
      totalSessionsInProject: sessionsRes.totalInProject,
      hasMoreSessionsHint: !filtering && sessionsRes.totalInProject > sessionsRes.items.length,
      hiddenArchivedCount: !filtering ? (sessionsRes.hiddenArchivedCount ?? 0) : 0
    }
    if (projectId === null) return result
    options.push(...items.filter((item) => item.kind === 'skill'))
    const browserTabs = toolTabs
      .filter((tab) => tab.kind === 'browser')
      .map((tab) => ({
        kind: 'browser' as const,
        path: tab.url,
        name: tab.title || formatBrowserDisplayHost(tab.url).host,
        tabId: tab.tabId,
        faviconUrl: tab.faviconUrl ?? null
      }))
      .filter(
        (tab) =>
          !query ||
          normalizeAgentNameKey(tab.name).includes(query) ||
          tab.path.toLowerCase().includes(query)
      )
    options.push(...browserTabs)
    const paths = filtering
      ? items
      : (root?.data?.entries ?? [])
          .filter((entry) => entry.name !== '.git')
          .map((entry) => ({
            kind: entry.directory ? ('folder' as const) : ('file' as const),
            path: entry.path
          }))
    for (const kind of ['folder', 'file'] as const) {
      const group = paths.filter((item) => item.kind === kind)
      options.push(...(filtering ? group.slice(0, 20) : group))
    }
    return result
  }, [agents, projectId, query, matches, sessions, filtering, root, toolTabs])
}
