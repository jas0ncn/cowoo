import { basename, join } from 'node:path'
import type { Project, Thread } from '@cowoo/shared'
import { projectWorkspaceDir, threadWorkspaceDir, type CowooPaths } from '../paths/cowoo-paths.js'

export function fileWorkspace(paths: CowooPaths, project: Project, thread: Thread | null) {
  if (thread?.workspaceMode === 'worktree') {
    return {
      root: threadWorkspaceDir(paths, thread.id),
      mounts: thread.worktrees.map((wt) => ({ name: wt.repoName, path: wt.path }))
    }
  }
  if (thread?.workspaceMode === 'local' && thread.localWorkspaceSubpath && project.repos[0]) {
    const targetPath = join(project.repos[0].path, thread.localWorkspaceSubpath)
    return {
      root: threadWorkspaceDir(paths, thread.id),
      mounts: [{ name: basename(targetPath), path: targetPath }]
    }
  }
  return { root: projectWorkspaceDir(paths, project.id), mounts: project.repos }
}
