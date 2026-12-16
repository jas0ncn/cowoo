import { lstat } from 'node:fs/promises'
import { resolve } from 'node:path'
import {
  classifyArtifactCategory,
  isThreadArchived,
  type DaemonWsEvent,
  type Message,
  type Project,
  type Thread
} from '@cowoo/shared'
import type { DatabaseSync } from 'node:sqlite'
import { getThreadById } from '../../chat/threads/thread-listing-sql.js'
import type { CowooPaths } from '../../paths/cowoo-paths.js'
import { isWithinRoot } from '../project-directory.js'
import {
  createArtifactFingerprinter,
  fingerprintFile,
  scanArtifacts,
  type ArtifactFingerprint
} from './thread-artifact-baseline.js'
import { resolveArtifactRoots, type ArtifactRoots } from './thread-artifact-roots.js'
import { ThreadArtifactStore } from './thread-artifact-store.js'
import {
  attributeArtifactChange,
  collectToolPaths,
  noteSharedTurnOverlap,
  type ArtifactTurn
} from './artifact-turn-attribution.js'
import { ThreadArtifactWatcher } from './thread-artifact-watcher.js'

type Source = { project: Project; thread: Thread }
type Scan = Awaited<ReturnType<typeof scanArtifacts>>

interface ActiveThread extends Source {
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

function workspaceKey(project: Project, thread: Thread) {
  return JSON.stringify([
    project.repos,
    thread.workspaceMode,
    thread.worktrees,
    thread.localWorkspaceSubpath
  ])
}

export class ThreadArtifactService {
  private readonly store: ThreadArtifactStore
  private readonly pending = new Map<string, Promise<unknown>>()
  private readonly threads = new Map<string, ActiveThread>()
  private closed = false

  constructor(
    private readonly db: DatabaseSync,
    private readonly paths: CowooPaths,
    private readonly broadcast: (event: DaemonWsEvent) => void
  ) {
    this.store = new ThreadArtifactStore(db)
  }

  captureBaselineAsync(project: Project, thread: Thread) {
    return this.enqueue(thread.id, async () => {
      if (this.store.getBaseline(thread.id)) return
      if (thread.directAgentId) return
      const scope = await resolveArtifactRoots(this.paths, project, thread)
      const scan = await scanArtifacts(scope)
      await this.captureBaseline(thread, scan, true)
    })
  }

  async get(project: Project, thread: Thread, refresh = false) {
    return this.enqueue(thread.id, async () => {
      const state = this.activate(project, thread)
      if (refresh || !state.refreshedAt || Date.now() - state.refreshedAt > 5_000) {
        await this.reconcile(state, { reloadScope: refresh })
      }
      const singleMount =
        state.scope?.folders.length === 2 ? state.scope.folders[1]?.prefix : undefined
      return this.store.response(
        thread.id,
        Boolean(state.scope?.git.length),
        singleMount,
        state.limit ?? (state.watcher.limited ? 'watcher_limit' : undefined),
        thread.directAgentId
      )
    })
  }

  async onTurnStart(project: Project, thread: Thread, agentId: string, turnId: string) {
    return this.enqueue(thread.id, async () => {
      const state = this.activate(project, thread)
      const initial = await this.reconcile(state, { reloadScope: true })
      const turn: ArtifactTurn = {
        threadId: thread.id,
        turnId,
        agentId,
        hints: new Set(),
        gitHeads: initial?.gitHeads ?? new Map(),
        requiresPathHint: false
      }
      if (thread.directAgentId && !state.turns.size) {
        noteSharedTurnOverlap(state, turn, this.threads.values())
        const scan = await scanArtifacts(state.scope!)
        turn.gitHeads = scan.gitHeads
        state.directTurnBaseline = scan.files
        state.limit = scan.truncateReason
        state.watcher.watch(scan)
      }
      noteSharedTurnOverlap(state, turn, this.threads.values())
      state.turns.set(turnId, turn)
      return turn
    })
  }

  recordToolPathHint(turn: ArtifactTurn, input: unknown) {
    collectToolPaths(input, turn.hints)
  }

  async onTurnFinish(turn: ArtifactTurn, publications: readonly Message[]) {
    return this.enqueue(turn.threadId, async () => {
      const state = this.threads.get(turn.threadId)
      if (!state) return
      try {
        await this.reconcile(state, { finishing: true })
      } finally {
        state.turns.delete(turn.turnId)
        if (state.thread.directAgentId && !state.turns.size) {
          state.directTurnBaseline = undefined
          state.watcher.close()
        }
        state.watcher.touch()
        this.store.linkPublications(turn.threadId, turn.turnId, publications)
        this.publish(state)
      }
    })
  }

  humanSave(project: Project, thread: Thread, path: string) {
    return this.enqueue(thread.id, async () => {
      await this.reconcile(this.activate(project, thread), { humanPath: path })
    })
  }

  dismiss(project: Project, thread: Thread, id: string) {
    return this.enqueue(thread.id, async () => {
      const dismissed = this.store.dismiss(thread.id, id, thread.directAgentId)
      if (dismissed) this.publish(this.activate(project, thread))
      return dismissed
    })
  }

  async closeAll() {
    this.closed = true
    for (const state of this.threads.values()) state.watcher.close()
    await Promise.allSettled(this.pending.values())
    this.threads.clear()
  }

  private enqueue<T>(id: string, work: () => Promise<T>): Promise<T> {
    const task = (this.pending.get(id) ?? Promise.resolve())
      .catch(() => {})
      .then(() => {
        if (this.closed) throw new Error('Artifact service is closed')
        return work()
      })
    this.pending.set(id, task)
    const clear = () => {
      if (this.pending.get(id) === task) this.pending.delete(id)
    }
    void task.then(clear, clear)
    return task
  }

  private activate(project: Project, thread: Thread) {
    let state = this.threads.get(thread.id)
    if (!state) {
      const watcher = new ThreadArtifactWatcher(
        () => {
          void this.enqueue(thread.id, async () => {
            const current = this.threads.get(thread.id)
            if (current) await this.reconcile(current)
          }).catch(() => {})
        },
        () => {
          const current = this.threads.get(thread.id)
          if (current?.turns.size || this.pending.has(thread.id)) watcher.touch()
          else {
            watcher.close()
            this.threads.delete(thread.id)
          }
        }
      )
      state = { project, thread, watcher, turns: new Map() }
      this.threads.set(thread.id, state)
    }
    if (workspaceKey(state.project, state.thread) !== workspaceKey(project, thread)) {
      state.scope = undefined
      state.refreshedAt = undefined
      state.watcher.close()
    }
    state.project = project
    state.thread = thread
    state.watcher.touch()
    return state
  }

  private async captureBaseline(thread: Thread, scan: Scan, fresh: boolean) {
    const fingerprint = createArtifactFingerprinter()
    const baseline = new Map<string, ArtifactFingerprint>()
    for (const [path, file] of scan.files) {
      const beforeThread = fresh
        ? Math.max(file.birthtimeMs, file.mtimeMs) <= thread.createdAt
        : !file.private && file.mtimeMs <= thread.createdAt
      if (beforeThread)
        baseline.set(path, classifyArtifactCategory(path) ? await fingerprint(file) : file)
    }
    this.store.saveBaseline(thread.id, baseline, scan.truncateReason)
  }

  private async reconcile(
    state: ActiveThread,
    {
      humanPath,
      reloadScope,
      finishing
    }: { humanPath?: string; reloadScope?: boolean; finishing?: boolean } = {}
  ) {
    // An agent may have provisioned a worktree since this turn started, without a renderer refresh.
    if (finishing && state.thread.workspaceMode === 'worktree') {
      const latest = getThreadById(this.db, state.thread.id)
      if (latest) this.activate(state.project, latest)
    }
    if (isThreadArchived(state.thread) || !this.store.canTrack(state.thread.id)) {
      state.watcher.close()
      state.watcher.touch()
      state.scope = await resolveArtifactRoots(this.paths, state.project, state.thread)
      return
    }
    if (!state.scope || reloadScope)
      state.scope = await resolveArtifactRoots(this.paths, state.project, state.thread)
    const directAgentId = state.thread.directAgentId
    const previous = new Map(
      this.store.rows(state.thread.id, directAgentId).map((row) => [row.logicalPath, row])
    )
    const scanningWorkspace = !directAgentId || state.turns.size > 0
    const scan = scanningWorkspace ? await scanArtifacts(state.scope) : undefined
    if (this.closed || !this.store.canTrack(state.thread.id)) return
    state.refreshedAt = Date.now()
    if (scan) {
      state.limit = scan.truncateReason
      state.watcher.watch(scan)
    }
    if (scan && !directAgentId && !this.store.getBaseline(state.thread.id))
      await this.captureBaseline(state.thread, scan, false)
    const baseline = directAgentId
      ? (state.directTurnBaseline ?? new Map<string, ArtifactFingerprint>())
      : this.store.fingerprints(state.thread.id)
    // A watcher or UI refresh can catch an intermediate index during a rebase.
    const deferGit = state.turns.size > 0 && !finishing
    const gitRoots = scan?.gitRoots ?? state.scope.git.map(({ scope }) => scope)
    const changes: Parameters<ThreadArtifactStore['recordChanges']>[1][number][] = []
    const fingerprint = createArtifactFingerprinter()
    for (const [path, file] of scan?.files ?? []) {
      const git = scan?.gitChanges.get(path)
      if (git && deferGit && file.path !== humanPath) continue
      const last = previous.get(path)
      const actor = attributeArtifactChange(state, path, file.path, humanPath, git)
      if (directAgentId) {
        if (actor.kind !== 'agent' && !(last && actor.kind === 'human')) continue
        if (sameFile(baseline.get(path), file)) continue
      }
      const prior = last ?? baseline.get(path)
      if (last?.status !== 'deleted' && sameFile(prior, file)) continue
      const scanned = classifyArtifactCategory(path) ? await fingerprint(file) : file
      if (
        prior?.contentHash &&
        last?.status !== 'deleted' &&
        prior.contentHash === scanned.contentHash
      ) {
        this.store.noteUnchangedContents(state.thread.id, path, file.mtimeMs, !last)
        continue
      }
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
    // A clean Git path or a truncated scan can omit a file that still exists.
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
        const file: ArtifactFingerprint = last.category ? await fingerprint(info) : info
        if (last.contentHash && last.contentHash === file.contentHash) {
          this.store.noteUnchangedContents(state.thread.id, path, file.mtimeMs, false)
          continue
        }
        changes.push({ path, file, status: 'modified', actor: owner })
        continue
      }
      const missing = await lstat(target).then(
        () => false,
        (error: NodeJS.ErrnoException) => error.code === 'ENOENT'
      )
      if (missing)
        changes.push({
          path,
          file: last,
          status: 'deleted',
          actor: owner
        })
    }
    if (changes.length && !this.closed) {
      this.store.recordChanges(state.thread, changes)
      this.publish(state)
    }
    return scan
  }

  private publish(state: ActiveThread) {
    this.broadcast({
      kind: 'thread_artifacts_updated',
      projectId: state.project.id,
      threadId: state.thread.id,
      hasGitRepos: Boolean(state.scope?.git.length),
      totalDeliverables: this.store.count(state.thread.id, state.thread.directAgentId),
      updatedAt: Date.now()
    })
  }
}
