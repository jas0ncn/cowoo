import {
  formatStructuredAgentMention,
  structuredAgentMentions,
  type DiffQuoteReference,
  type RepoGitStatus
} from '@cowoo/shared'
import { useComposerDiffRefsStore } from '@/state/composer-diff-refs'
import { composerDraftKey, readComposerDraft, writeComposerDraft } from '@/state/composer-drafts'
import { useThreadMessagesStore } from '@/state/thread-messages-store'
import { EMPTY_AGENTS, EMPTY_THREADS, useWorkspaceStore } from '@/state/workspace-store'
import type { WorkspaceGitDiffTab } from '@/state/workspace-tool-tabs'
import { buildCommitFileQuote } from './commit-quote-builder'
import {
  buildFileDiffQuote,
  resolveFilesRoutingOptions,
  type ScopedChangedFile
} from './diff-scope-quote-builder'
import type { DiffRoutingOption } from './diff-selection-routing'
import type { UnifiedTabDiff } from './use-git-diff-tab-data'

export function resolveTabFileQuoteContext(
  tab: WorkspaceGitDiffTab,
  repos: readonly RepoGitStatus[] | undefined,
  diff: UnifiedTabDiff | null
) {
  const ws = useWorkspaceStore.getState()
  const agents = ws.agentsByProject[tab.projectId] ?? EMPTY_AGENTS
  const threads = ws.threadsByProject[tab.projectId] ?? EMPTY_THREADS
  const project = ws.projects.find((p) => p.id === tab.projectId)
  const matchedRepo = !tab.commitSha ? repos?.find((r) => r.repoId === tab.repoId) : undefined
  const matchedFile = matchedRepo
    ? [...matchedRepo.staged, ...matchedRepo.unstaged].find(
        (f) => f.path === tab.path && f.section === tab.section
      )
    : undefined
  const files: ScopedChangedFile[] =
    matchedRepo && matchedFile ? [{ repo: matchedRepo, file: matchedFile }] : []
  const routingOptions = resolveFilesRoutingOptions({
    files,
    threads,
    agents,
    currentThreadId: ws.activeThreadId ?? tab.threadId,
    managerAgentId: project?.managerAgentId
  })
  const quote = tab.commitSha
    ? buildCommitFileQuote({
        repoId: tab.repoId,
        repoName: tab.repoName,
        commitSha: tab.commitSha,
        commitShortSha: tab.commitShortSha ?? diff?.commitShortSha ?? tab.commitSha.slice(0, 7),
        commitSubject: tab.commitSubject ?? diff?.commitSubject,
        file: {
          path: tab.path,
          additions: diff?.additions ?? 0,
          deletions: diff?.deletions ?? 0
        },
        patch: diff?.patch ?? '',
        primaryRoute: routingOptions[0]
      })
    : buildFileDiffQuote({
        repoId: tab.repoId,
        repoName: tab.repoName,
        path: tab.path,
        section: tab.section,
        additions: diff?.additions ?? matchedFile?.additions ?? 0,
        deletions: diff?.deletions ?? matchedFile?.deletions ?? 0,
        patch: diff?.patch ?? '',
        primaryRoute: routingOptions[0]
      })
  return { routingOptions, quote }
}

export function dispatchDiffQuotesToComposer(
  projectId: string,
  option: DiffRoutingOption,
  quotes: readonly DiffQuoteReference[]
): string {
  if (quotes.length === 0) return ''
  const workspace = useWorkspaceStore.getState()
  if (workspace.activeThreadId !== option.threadId) {
    workspace.selectThread(projectId, option.threadId)
  }
  const draftKey = composerDraftKey(
    projectId,
    option.threadId,
    option.isDirectThread ? option.agentId : undefined
  )
  const store = useComposerDiffRefsStore.getState()
  for (const quote of quotes) store.addDiffRef(draftKey, quote)
  if (!option.isDirectThread) {
    const currentDraft = readComposerDraft(draftKey)
    if (
      structuredAgentMentions(currentDraft)[0]?.name.toLowerCase() !==
      option.agentName.toLowerCase()
    ) {
      writeComposerDraft(
        draftKey,
        `${formatStructuredAgentMention(option.agentName)} ${currentDraft.trimStart()}`
      )
    }
  }
  store.requestComposerFocus(draftKey)
  return option.isDirectThread
    ? `@${option.agentName}`
    : `${option.threadTitle} · @${option.agentName}`
}

export function dispatchDiffQuoteToComposer(
  projectId: string,
  option: DiffRoutingOption,
  quote: DiffQuoteReference
): string {
  return dispatchDiffQuotesToComposer(projectId, option, [quote])
}

export function readDiffTextSelectionRange(
  hunkIndex: number,
  side: 'inline' | 'old' | 'new'
): { startIdx: number; endIdx: number } | null {
  const sel = window.getSelection()
  if (!sel || sel.isCollapsed || !sel.toString().trim()) return null
  const selector = `[data-diff-hunk="${hunkIndex}"][data-diff-side="${side}"]`
  const findIdx = (node: Node | null): number | null => {
    const raw = (node instanceof HTMLElement ? node : node?.parentElement)
      ?.closest(selector)
      ?.getAttribute('data-diff-idx')
    return raw != null ? Number.parseInt(raw, 10) : null
  }
  const a = findIdx(sel.anchorNode)
  const b = findIdx(sel.focusNode)
  if (a == null || b == null || Number.isNaN(a) || Number.isNaN(b)) return null
  return { startIdx: Math.min(a, b), endIdx: Math.max(a, b) }
}

export async function dispatchDiffInlineQuestion(
  projectId: string,
  option: DiffRoutingOption,
  quotes: DiffQuoteReference | readonly DiffQuoteReference[],
  question: string
): Promise<string | null> {
  const quoteList = Array.isArray(quotes) ? quotes : [quotes]
  if (quoteList.length === 0) return null
  const workspace = useWorkspaceStore.getState()
  const daemon = workspace.daemon
  if (!daemon) return null
  if (workspace.activeThreadId !== option.threadId) {
    workspace.selectThread(projectId, option.threadId)
  }
  const trimmed = question.trim()
  const content = option.isDirectThread
    ? trimmed
    : `${formatStructuredAgentMention(option.agentName)} ${trimmed}`
  const messageId = await useThreadMessagesStore
    .getState()
    .sendMessage(daemon, option.threadId, option.agentId, content, undefined, [], undefined, [
      ...quoteList
    ])
  if (!messageId) return null
  useComposerDiffRefsStore.getState().jumpToMessage(option.threadId, messageId)
  return messageId
}
