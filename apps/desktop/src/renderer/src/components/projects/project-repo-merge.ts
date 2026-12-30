import type { ProjectRepo, WorkspaceMode } from '@cowoo/shared'
export function mergeRepos(
  mode: WorkspaceMode,
  current: readonly ProjectRepo[],
  incoming: readonly ProjectRepo[],
  ignoredNonFolderCount: number,
  platform: string
) {
  const local = mode === 'local'
  const key = (path: string) => {
    const clean = path.replace(/[\\/]+$/, '')
    return platform === 'darwin' || platform === 'win32' ? clean.toLowerCase() : clean
  }
  const known = new Set(current.map((repo) => key(repo.path)))
  const ignoredNonGitNames: string[] = []
  let skippedDuplicateCount = 0
  const localMultiple = local && incoming.length > 1
  const added = local
    ? localMultiple
      ? []
      : incoming
    : incoming.filter((repo) => {
        const id = key(repo.path)
        if (known.has(id)) {
          skippedDuplicateCount++
          return false
        }
        if (!repo.isGit) {
          ignoredNonGitNames.push(repo.path.split(/[\\/]/).at(-1) || repo.name)
          return false
        }
        known.add(id)
        return true
      })
  const allDuplicates = skippedDuplicateCount > 0 && skippedDuplicateCount === incoming.length
  const level =
    localMultiple || (!added.length && !allDuplicates)
      ? 'error'
      : ignoredNonGitNames.length || ignoredNonFolderCount
        ? 'warning'
        : 'info'
  return {
    repos: local && added.length ? [...added] : [...current, ...added],
    added,
    level,
    localMultiple,
    allDuplicates,
    ignoredNonGitNames,
    ignoredNonFolderCount,
    skippedDuplicateCount
  }
}
