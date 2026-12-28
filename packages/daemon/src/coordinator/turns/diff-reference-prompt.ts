import type { DiffQuoteReference } from '@cowoo/shared'

export function formatDiffReferencesPromptContext(
  refs: readonly DiffQuoteReference[] | undefined
): string {
  if (!refs || refs.length === 0) {
    return ''
  }

  const blocks = refs.map((ref) => {
    const scope = ref.scope ?? 'line'
    const authorNote = ref.authorAgentName ? ` | last edited by @${ref.authorAgentName}` : ''
    const repoTag = ref.commitShortSha ? `${ref.repoName}@${ref.commitShortSha}` : ref.repoName
    const sectionTag = ref.commitShortSha ? 'commit' : ref.section
    if (scope === 'line') {
      const lineRange =
        ref.startLine === ref.endLine ? `L${ref.startLine}` : `L${ref.startLine}-L${ref.endLine}`
      const sideNote = ref.side === 'old' ? ' (old/HEAD side)' : ''
      return [
        `[${repoTag}/${ref.path} ${lineRange}${sideNote} | ${sectionTag}${authorNote}]`,
        '```diff',
        ref.snippet.trimEnd(),
        '```'
      ].join('\n')
    }

    if (scope === 'file') {
      const stats = `+${ref.additions} -${ref.deletions}`
      const header = `[${repoTag}/${ref.path} (whole file) | ${stats} | ${sectionTag}${authorNote}]`
      const body = ref.snippet.trimEnd()
      return body
        ? [header, '```diff', body, '```'].join('\n')
        : `${header}\n(Inspect the file diff in workspace directly if needed.)`
    }

    if (scope === 'commit') {
      const count = ref.fileCount ?? ref.filePaths?.length ?? 1
      const stats = `+${ref.additions} -${ref.deletions}`
      const subject = ref.commitSubject ?? ref.label ?? ''
      const header = `[commit: ${repoTag} "${subject}" (${count} changed files) | ${stats}]`
      const fileList = ref.filePaths?.length
        ? ref.filePaths.map((filePath) => `- ${filePath}`).join('\n')
        : ref.snippet.trimEnd()
      return [header, fileList, '(Inspect specific files or run git show for full context.)']
        .filter(Boolean)
        .join('\n')
    }

    const label = ref.label ?? ref.repoName
    const count = ref.fileCount ?? ref.filePaths?.length ?? 1
    const stats = `+${ref.additions} -${ref.deletions}`
    const header = `[${scope}: ${label} (${count} changed files) | ${stats}${authorNote}]`
    const fileList = ref.filePaths?.length
      ? ref.filePaths.map((filePath) => `- ${filePath}`).join('\n')
      : ref.snippet.trimEnd()
    return [header, fileList, '(Inspect specific files or run git diff for full context.)']
      .filter(Boolean)
      .join('\n')
  })
  return `Referenced Git Diff Context:\n\n${blocks.join('\n\n')}`
}

export function collectDiffReferencePaths(
  refs: readonly DiffQuoteReference[] | undefined
): string[] {
  if (!refs || refs.length === 0) {
    return []
  }

  const paths: string[] = []
  for (const ref of refs) {
    if (ref.path) {
      paths.push(ref.path)
      if (ref.repoName) {
        paths.push(`${ref.repoName}/${ref.path}`)
      }
    }

    if (ref.filePaths) {
      for (const filePath of ref.filePaths) {
        paths.push(filePath)
        if (ref.repoName) {
          paths.push(`${ref.repoName}/${filePath}`)
        }
      }
    }
  }

  return paths
}
