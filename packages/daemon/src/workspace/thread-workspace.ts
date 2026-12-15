import { checkedProjectDirectory } from './project-directory.js'
import { basename } from 'node:path'
import type { Project, Thread } from '@cowoo/shared'
import { projectWorkspaceDir, threadWorkspaceDir, type CowooPaths } from '../paths/cowoo-paths.js'
import { checkedWorktreePath, checkWorkspaceDirectory } from './workspace-mount.js'

export async function fileWorkspace(paths: CowooPaths, project: Project, thread: Thread | null) {
  if (thread?.workspaceMode === 'worktree') {
    const root = threadWorkspaceDir(paths, thread.id)
    checkWorkspaceDirectory(paths.rootDir, root)
    return {
      root,
      mounts: thread.worktrees.map((wt) => ({
        name: wt.repoName,
        path: checkedWorktreePath(paths.rootDir, root, wt.repoName, wt.path)
      }))
    }
  }
  if (thread?.workspaceMode === 'local' && thread.localWorkspaceSubpath && project.repos[0]) {
    const targetPath = await checkedProjectDirectory(
      project.repos[0].path,
      thread.localWorkspaceSubpath
    )
    const root = threadWorkspaceDir(paths, thread.id)
    checkWorkspaceDirectory(paths.rootDir, root)
    return {
      root,
      mounts: [{ name: basename(targetPath), path: targetPath }]
    }
  }
  const root = projectWorkspaceDir(paths, project.id)
  checkWorkspaceDirectory(paths.rootDir, root)
  return { root, mounts: project.repos }
}
