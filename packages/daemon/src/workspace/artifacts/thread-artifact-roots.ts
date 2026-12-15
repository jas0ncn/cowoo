import { realpath } from 'node:fs/promises'
import { resolve } from 'node:path'
import { THREAD_WORKSPACE_TREE_PREFIX, type Project, type Thread } from '@cowoo/shared'
import type { CowooPaths } from '../../paths/cowoo-paths.js'
import { resolveThreadGitTargets } from '../git-repo-discovery.js'
import { isWithinRoot } from '../project-directory.js'
import { fileWorkspace } from '../thread-workspace.js'

export async function resolveArtifactRoots(paths: CowooPaths, project: Project, thread: Thread) {
  const workspace = await fileWorkspace(paths, project, thread)
  const git = await Promise.all(
    (await resolveThreadGitTargets(project, thread)).map(async (target) => {
      const repoPath = await realpath(target.repoPath).catch(() => resolve(target.repoPath))
      return { ...target, repoPath, scope: resolve(repoPath, target.scopePathPrefix ?? '') }
    })
  )
  const folders = await Promise.all(
    [
      {
        prefix: THREAD_WORKSPACE_TREE_PREFIX,
        path: workspace.root,
        private: thread.workspaceMode === 'worktree' || Boolean(thread.localWorkspaceSubpath)
      },
      ...workspace.mounts.map((mount) => ({ prefix: mount.name, path: mount.path, private: false }))
    ].map(async (root) => ({
      ...root,
      path: await realpath(root.path).catch(() => resolve(root.path))
    }))
  )
  const roots = folders
    .filter(({ path }) => !git.some(({ scope }) => isWithinRoot(scope, path)))
    .map((root) => ({
      ...root,
      excludeNames: new Set(
        root.prefix === THREAD_WORKSPACE_TREE_PREFIX ? workspace.mounts.map(({ name }) => name) : []
      ),
      excludePaths: new Set(
        git.filter(({ scope }) => isWithinRoot(root.path, scope)).map(({ scope }) => scope)
      )
    }))
  return { roots, git, cwd: workspace.root, folders }
}

export type ArtifactRoots = Awaited<ReturnType<typeof resolveArtifactRoots>>
