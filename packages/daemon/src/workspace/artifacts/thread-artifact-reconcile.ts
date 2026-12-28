import { lstat } from 'node:fs/promises'
import { resolve } from 'node:path'
import { isThreadArchived, type Project, type Thread } from '@cowoo/shared'
import type { DatabaseSync } from 'node:sqlite'
import { getThreadById } from '../../chat/threads/thread-listing-sql.js'
import type { CowooPaths } from '../../paths/cowoo-paths.js'
import { isWithinRoot } from '../project-directory.js'
import { attributeArtifactChange, type ArtifactTurn } from './artifact-turn-attribution.js'
import {
  createArtifactFingerprinter,
  fingerprintFile,
  scanArtifacts,
  type ArtifactFingerprint
} from './thread-artifact-baseline.js'
import type { ThreadArtifactRevisionStore } from './thread-artifact-revisions.js'
import { resolveArtifactRoots, type ArtifactRoots } from './thread-artifact-roots.js'
import type { ThreadArtifactStore } from './thread-artifact-store.js'
import type { ThreadArtifactWatcher } from './thread-artifact-watcher.js'

type Scan = Awaited<ReturnType<typeof scanArtifacts>>

export interface ActiveArtifactThread {
  project: Project
  thread: Thread
  readonly watcher: ThreadArtifactWatcher
  readonly turns: Map<string, ArtifactTurn>
  scope?: ArtifactRoots
  limit?: Scan['truncateReason']
  refreshedAt?: number
  directTurnBaseline?: ReadonlyMap<string, ArtifactFingerprint>
}

function sameFile(a: ArtifactFingerprint | undefined, b: ArtifactFingerprint) {
  return a?.mtimeMs === b.mtimeMs && a.sizeBytes === b.sizeBytes
}

export async function reconcileThreadArtifacts(params: {
  db: DatabaseSync
  paths: CowooPaths
  store: ThreadArtifactStore
  revisions: ThreadArtifactRevisionStore
  state: ActiveArtifactThread
  isClosed: () => boolean
  activate: (project: Project, thread: Thread) => ActiveArtifactThread
  captureBaseline: (thread: Thread, scan: Scan, fresh: boolean) => Promise<void>
  publish: (state: ActiveArtifactThread) => void
  humanPath?: string
  previousContent?: string
  reloadScope?: boolean
  finishing?: boolean
}): Promise<Scan | undefined> {
  const {
    db,
    paths,
    store,
    revisions,
    state,
    isClosed,
    activate,
    captureBaseline,
    publish,
    humanPath,
    previousContent,
    reloadScope,
    finishing
  } = params

  if (finishing && state.thread.workspaceMode === 'worktree') {
    const latest = getThreadById(db, state.thread.id)
    if (latest) activate(state.project, latest)
  }
  if (isThreadArchived(state.thread) || !store.canTrack(state.thread.id)) {
    state.watcher.close()
    state.watcher.touch()
    state.scope = await resolveArtifactRoots(paths, state.project, state.thread)
    return
  }
  if (!state.scope || reloadScope) {
    state.scope = await resolveArtifactRoots(paths, state.project, state.thread)
  }
  const directAgentId = state.thread.directAgentId
  const previous = new Map(
    store.rows(state.thread.id, directAgentId).map((row) => [row.logicalPath, row])
  )
  const scan = !directAgentId || state.turns.size > 0 ? await scanArtifacts(state.scope) : undefined
  if (isClosed() || !store.canTrack(state.thread.id)) return
  state.refreshedAt = Date.now()
  if (scan) {
    state.limit = scan.truncateReason
    state.watcher.watch(scan)
  }
  if (scan && !directAgentId && !store.getBaseline(state.thread.id)) {
    await captureBaseline(state.thread, scan, false)
  }
  const baseline = directAgentId
    ? (state.directTurnBaseline ?? new Map<string, ArtifactFingerprint>())
    : store.fingerprints(state.thread.id)
  const deferGit = state.turns.size > 0 && !finishing
  const gitRoots = scan?.gitRoots ?? state.scope.git.map(({ scope }) => scope)
  const changes: Parameters<ThreadArtifactStore['recordChanges']>[1][number][] = []
  const canonicalByLogicalPath = new Map<string, string>()
  const fingerprint = createArtifactFingerprinter()

  for (const [path, file] of scan?.files ?? []) {
    const git = scan?.gitChanges.get(path)
    if (git && deferGit && file.path !== humanPath) continue
    const last = previous.get(path)
    const actor = attributeArtifactChange(state, path, file.path, humanPath, git)
    if (
      directAgentId &&
      ((actor.kind !== 'agent' && !(last && actor.kind === 'human')) ||
        sameFile(baseline.get(path), file))
    ) {
      continue
    }
    const prior = last ?? baseline.get(path)
    if (last?.status !== 'deleted' && sameFile(prior, file)) continue
    const scanned = await fingerprint(file)
    if (
      prior?.contentHash &&
      last?.status !== 'deleted' &&
      prior.contentHash === scanned.contentHash
    ) {
      store.noteUnchangedContents(state.thread.id, path, file.mtimeMs, !last)
      continue
    }
    canonicalByLogicalPath.set(path, file.path)
    changes.push({
      path,
      file: scanned,
      status:
        (last && last.status !== 'deleted') || baseline.has(path) || git?.kind === 'tracked'
          ? 'modified'
          : 'added',
      actor
    })
  }

  for (const [path, last] of previous) {
    if (scan?.files.has(path) || last.status === 'deleted') continue
    const slash = path.indexOf('/')
    const folder = state.scope.folders.find(({ prefix }) => prefix === path.slice(0, slash))
    if (!folder) continue
    const target = resolve(folder.path, path.slice(slash + 1))
    if (!isWithinRoot(folder.path, target)) continue
    const inGit = gitRoots.some((root) => isWithinRoot(root, target))
    if (inGit && deferGit && target !== humanPath) continue
    const info = await fingerprintFile(target, folder.path).catch(() => null)
    const owner = attributeArtifactChange(
      state,
      path,
      info?.path ?? target,
      humanPath,
      scan?.gitChanges.get(path) ?? (inGit ? 'clean' : undefined)
    )
    if (directAgentId && state.turns.size && owner.kind === 'local') continue
    if (info) {
      if (sameFile(last, info) || sameFile(state.directTurnBaseline?.get(path), info)) continue
      const file: ArtifactFingerprint = await fingerprint(info)
      if (last.contentHash && last.contentHash === file.contentHash) {
        store.noteUnchangedContents(state.thread.id, path, file.mtimeMs, false)
        continue
      }
      canonicalByLogicalPath.set(path, info.path)
      changes.push({ path, file, status: 'modified', actor: owner })
      continue
    }
    const missing = await lstat(target).then(
      () => false,
      (error: NodeJS.ErrnoException) => error.code === 'ENOENT'
    )
    if (missing) changes.push({ path, file: last, status: 'deleted', actor: owner })
  }

  if (changes.length && !isClosed()) {
    const recorded = store.recordChanges(state.thread, changes)
    for (const item of recorded) {
      if (item.status === 'deleted') continue
      const canonicalFile = canonicalByLogicalPath.get(item.path)
      if (!canonicalFile) continue
      if (humanPath && canonicalFile === humanPath && previousContent !== undefined) {
        await revisions.seedHumanBaselineIfNeeded({
          threadId: state.thread.id,
          artifactId: item.id,
          previousContent,
          logicalPath: item.path
        })
      } else if (item.status === 'modified') {
        const gitChange = scan?.gitChanges.get(item.path)
        if (gitChange?.kind === 'tracked') {
          await revisions.seedGitBaselineIfNeeded({
            threadId: state.thread.id,
            artifactId: item.id,
            repoPath: gitChange.repoPath,
            relPath: gitChange.relPath,
            logicalPath: item.path
          })
        }
      }
      await revisions.recordRevisionFromFile({
        threadId: state.thread.id,
        artifactId: item.id,
        filePath: canonicalFile,
        logicalPath: item.path,
        authorKind: item.actor.kind,
        agentId: item.actor.agentId,
        turnId: item.actor.turnId
      })
    }
    publish(state)
  }
  return scan
}
