import { realpath } from 'node:fs/promises'
import { resolve } from 'node:path'
import type {
  ArtifactRevisionsResponse,
  DaemonWsEvent,
  Message,
  Project,
  Thread
} from '@cowoo/shared'
import type { DatabaseSync } from 'node:sqlite'
import type { CowooPaths } from '../../paths/cowoo-paths.js'
import {
  collectToolPaths,
  noteSharedTurnOverlap,
  type ArtifactTurn
} from './artifact-turn-attribution.js'
import {
  createArtifactFingerprinter,
  scanArtifacts,
  type ArtifactFingerprint
} from './thread-artifact-baseline.js'
import { exportArtifactPngFile, restoreArtifactRevisionFile } from './thread-artifact-export.js'
import { reconcileThreadArtifacts, type ActiveArtifactThread } from './thread-artifact-reconcile.js'
import { ThreadArtifactRevisionStore } from './thread-artifact-revisions.js'
import { resolveArtifactRoots } from './thread-artifact-roots.js'
import { ThreadArtifactStore } from './thread-artifact-store.js'
import { ThreadArtifactWatcher } from './thread-artifact-watcher.js'

type Scan = Awaited<ReturnType<typeof scanArtifacts>>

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
  private readonly revisions: ThreadArtifactRevisionStore
  private readonly pending = new Map<string, Promise<unknown>>()
  private readonly threads = new Map<string, ActiveArtifactThread>()
  private closed = false

  constructor(
    private readonly db: DatabaseSync,
    private readonly paths: CowooPaths,
    private readonly broadcast: (event: DaemonWsEvent) => void
  ) {
    this.store = new ThreadArtifactStore(db)
    this.revisions = new ThreadArtifactRevisionStore(db, paths)
  }

  captureBaselineAsync(project: Project, thread: Thread) {
    return this.enqueue(thread.id, async () => {
      if (this.store.getBaseline(thread.id) || thread.directAgentId) return
      const scope = await resolveArtifactRoots(this.paths, project, thread)
      await this.captureBaseline(thread, await scanArtifacts(scope), true)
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
        state.limit === 'file_limit' ? 'file_limit' : undefined,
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

  humanSave(project: Project, thread: Thread, path: string, previousContent?: string) {
    return this.enqueue(thread.id, async () => {
      const canonical = await realpath(path).catch(() => resolve(path))
      await this.reconcile(this.activate(project, thread), {
        humanPath: canonical,
        previousContent
      })
    })
  }

  dismiss(project: Project, thread: Thread, id: string) {
    return this.enqueue(thread.id, async () => {
      const dismissed = this.store.dismiss(thread.id, id, thread.directAgentId)
      if (dismissed) this.publish(this.activate(project, thread))
      return dismissed
    })
  }

  listRevisions(
    project: Project,
    thread: Thread,
    artifactId: string
  ): Promise<ArtifactRevisionsResponse | null> {
    return this.enqueue(thread.id, async () => {
      this.activate(project, thread)
      const artifact = this.store.getArtifactById(thread.id, artifactId, thread.directAgentId)
      return artifact
        ? {
            artifactId: artifact.id,
            logicalPath: artifact.logicalPath,
            revisions: this.revisions.listRevisions(thread.id, artifact.id)
          }
        : null
    })
  }

  readRevisionContent(project: Project, thread: Thread, artifactId: string, revId: string) {
    return this.enqueue(thread.id, async () => {
      this.activate(project, thread)
      const artifact = this.store.getArtifactById(thread.id, artifactId, thread.directAgentId)
      return artifact ? await this.revisions.readRevisionBlob(thread.id, artifact.id, revId) : null
    })
  }

  restoreRevision(project: Project, thread: Thread, artifactId: string, revId: string) {
    return this.enqueue(thread.id, async () => {
      const state = this.activate(project, thread)
      if (!state.scope) state.scope = await resolveArtifactRoots(this.paths, project, thread)
      return await restoreArtifactRevisionFile({
        project,
        thread,
        scope: state.scope,
        artifactId,
        revId,
        store: this.store,
        revisions: this.revisions,
        broadcast: this.broadcast,
        publish: () => this.publish(state)
      })
    })
  }

  exportImage(
    project: Project,
    thread: Thread,
    pngBytes: Buffer,
    rawFileName: string,
    sourcePath?: string
  ) {
    return this.enqueue(thread.id, async () => {
      const state = this.activate(project, thread)
      state.scope = await resolveArtifactRoots(this.paths, project, thread)
      return await exportArtifactPngFile({
        thread,
        scope: state.scope,
        pngBytes,
        rawFileName,
        sourcePath,
        store: this.store,
        revisions: this.revisions,
        reconcileHumanSave: async (canonicalDest) => {
          await this.reconcile(state, { humanPath: canonicalDest })
        },
        publish: () => this.publish(state)
      })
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
      if (beforeThread) baseline.set(path, await fingerprint(file))
    }
    this.store.saveBaseline(thread.id, baseline, scan.truncateReason)
  }

  private reconcile(
    state: ActiveArtifactThread,
    opts: {
      humanPath?: string
      previousContent?: string
      reloadScope?: boolean
      finishing?: boolean
    } = {}
  ) {
    return reconcileThreadArtifacts({
      db: this.db,
      paths: this.paths,
      store: this.store,
      revisions: this.revisions,
      state,
      isClosed: () => this.closed,
      activate: (p, t) => this.activate(p, t),
      captureBaseline: (t, s, f) => this.captureBaseline(t, s, f),
      publish: (s) => this.publish(s),
      ...opts
    })
  }

  private publish(state: ActiveArtifactThread) {
    const totalCount = this.store.count(state.thread.id, state.thread.directAgentId)
    const deliverableCount = this.store.deliverableCount(
      state.thread.id,
      state.thread.directAgentId
    )
    this.broadcast({
      kind: 'thread_artifacts_updated',
      projectId: state.project.id,
      threadId: state.thread.id,
      hasGitRepos: Boolean(state.scope?.git.length),
      totalCount,
      deliverableCount,
      totalDeliverables: deliverableCount,
      updatedAt: Date.now()
    })
  }
}
