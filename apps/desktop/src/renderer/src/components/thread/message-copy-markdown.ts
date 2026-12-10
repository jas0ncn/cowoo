import {
  displayStructuredAgentMentions,
  maskMarkdownCode,
  mentionName,
  workspaceMentions,
  type Project,
  type Thread
} from '@cowoo/shared'

export interface CopyMarkdownContext {
  readonly project?: Pick<Project, 'repos'>
  readonly thread?: Pick<Thread, 'workspaceMode' | 'localWorkspaceSubpath' | 'worktrees'>
}

function escapeMarkdownLinkLabel(label: string): string {
  return label.replace(/[\\[\]]/g, '\\$&')
}

function encodeMarkdownLinkDestination(destination: string): string {
  return destination.replace(/ /g, '%20').replace(/\(/g, '%28').replace(/\)/g, '%29')
}

function joinPosix(base: string, rel: string): string {
  const trimmedBase = base.replace(/\/+$/, '')
  const trimmedRel = rel.replace(/^\/+/, '')
  return trimmedRel ? `${trimmedBase}/${trimmedRel}` : trimmedBase
}

function stripFileScheme(value: string): string {
  if (!value.startsWith('file://')) return value
  const rest = value.slice('file://'.length)
  return /^\/[A-Za-z]:\//.test(rest) ? rest.slice(1) : rest
}

function resolveWorkspaceAbsolutePath(path: string, context?: CopyMarkdownContext): string {
  const cleaned = stripFileScheme(path)
  if (cleaned.startsWith('/') || /^[A-Za-z]:[\\/]/.test(cleaned)) return cleaned
  if (!context) return cleaned

  const slash = cleaned.indexOf('/')
  const mountName = slash === -1 ? cleaned : cleaned.slice(0, slash)
  const relPath = slash === -1 ? '' : cleaned.slice(slash + 1)

  const { project, thread } = context
  if (thread?.workspaceMode === 'worktree') {
    const worktree = thread.worktrees.find((item) => item.repoName === mountName)
    if (worktree) return joinPosix(worktree.path, relPath)
  }
  if (thread?.localWorkspaceSubpath && project?.repos[0]) {
    const localRoot = joinPosix(project.repos[0].path, thread.localWorkspaceSubpath)
    const localMountName = localRoot.split('/').filter(Boolean).at(-1)
    if (localMountName === mountName) return joinPosix(localRoot, relPath)
  }
  const repo = project?.repos.find((item) => item.name === mountName)
  if (repo) return joinPosix(repo.path, relPath)
  if (project?.repos.length === 1) return joinPosix(project.repos[0]!.path, cleaned)
  return cleaned
}

function stripFileSchemeFromMarkdownLinks(content: string): string {
  const masked = maskMarkdownCode(content)
  let result = ''
  let end = 0
  for (const match of masked.matchAll(/\]\(file:\/\/(\/[^)\s]+)\)/g)) {
    const start = match.index + 2
    const uriEnd = match.index + match[0].length - 1
    const rawUri = content.slice(start, uriEnd)
    result += `${content.slice(end, start)}${stripFileScheme(rawUri)}`
    end = uriEnd
  }
  return result + content.slice(end)
}

export function formatMessageMarkdownForCopy(
  content: string,
  context?: CopyMarkdownContext
): string {
  let result = ''
  let end = 0
  for (const { from, to, mention } of workspaceMentions(content)) {
    const label = mentionName(mention)
    let replacement: string
    if (mention.kind === 'session') {
      replacement = label
    } else if (mention.kind === 'browser') {
      replacement = `[${escapeMarkdownLinkLabel(label)}](${encodeMarkdownLinkDestination(mention.path)})`
    } else {
      const absolutePath = resolveWorkspaceAbsolutePath(mention.path, context)
      replacement = `[${escapeMarkdownLinkLabel(label)}](${encodeMarkdownLinkDestination(absolutePath)})`
    }
    result += `${content.slice(end, from)}${replacement}`
    end = to
  }
  const withLinks = stripFileSchemeFromMarkdownLinks(result + content.slice(end))
  return displayStructuredAgentMentions(withLinks)
}
