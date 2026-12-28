import { homedir } from 'node:os'
import { existsSync } from 'node:fs'
import { join, resolve } from 'node:path'

export interface CowooPaths {
  readonly rootDir: string
  readonly dbFile: string
  readonly daemonRuntimeFile: string
  readonly globalAgentsDir: string
  readonly projectsDir: string
  readonly threadsDir: string
}

export function resolveCowooPaths(customRootDir?: string): CowooPaths {
  const rootDir = resolve(customRootDir ?? process.env['COWOO_HOME'] ?? join(homedir(), '.cowoo'))
  return {
    rootDir,
    dbFile: join(rootDir, 'cowoo.db'),
    daemonRuntimeFile: resolve(
      process.env['COWOO_DAEMON_RUNTIME_FILE'] ?? join(rootDir, 'daemon.json')
    ),
    globalAgentsDir: join(rootDir, 'agents'),
    projectsDir: join(rootDir, 'projects'),
    threadsDir: join(rootDir, 'threads')
  }
}

export function projectWorkspaceDir(paths: CowooPaths, projectId: string): string {
  return join(paths.projectsDir, projectId, 'workspace-0')
}

export function projectAgentsDir(paths: CowooPaths, projectId: string): string {
  return join(paths.projectsDir, projectId, 'agents')
}

export function agentRootDir(
  paths: CowooPaths,
  scope: 'project' | 'global' | 'builtin',
  agentId: string,
  projectId: string | null
): string {
  const globalRoot = join(paths.globalAgentsDir, agentId)
  if (scope === 'builtin' && projectId && !existsSync(globalRoot)) {
    return join(projectAgentsDir(paths, projectId), agentId)
  }
  if (scope === 'project') {
    if (!projectId) {
      throw new Error(`Project-scoped agent ${agentId} requires projectId`)
    }
    return join(projectAgentsDir(paths, projectId), agentId)
  }
  return globalRoot
}

export function threadWorkspaceDir(paths: CowooPaths, threadId: string): string {
  return join(paths.threadsDir, threadId, 'workspace')
}

export function threadNotesDir(paths: CowooPaths, threadId: string): string {
  return join(paths.threadsDir, threadId, 'notes')
}

export function threadAttachmentsDir(paths: CowooPaths, threadId: string): string {
  return join(paths.threadsDir, threadId, 'attachments')
}

// Read-only source for the one-time owner profile import.
export function userProfileDir(paths: CowooPaths): string {
  return join(paths.rootDir, 'user')
}

// Woo-private files (patrol checkpoints, profile learning ledger). Wiring point for Woo identity.
export function wooPrivateDir(paths: CowooPaths): string {
  return join(paths.rootDir, 'woo')
}

export function threadArtifactRevisionsDir(paths: CowooPaths, threadId: string): string {
  return join(paths.threadsDir, threadId, 'artifact-revisions')
}
