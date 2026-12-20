import type { DatabaseSync } from 'node:sqlite'
import type { CowooPaths } from '../paths/cowoo-paths.js'
import { GrowthAssetStore, type AgentGrowthStoreOptions } from './growth-asset-store.js'
import {
  scrubForgottenMemoryGrowthRevisions,
  type ForgottenMemoryAssetKind
} from './agent-growth-forgetting.js'
import {
  GrowthEventStore,
  type RecordGrowthEventInput,
  type RecordAssetRevisionInput
} from './growth-event-store.js'
import { GrowthRetention } from './growth-retention.js'
import { DistillationStateStore } from './distillation-state-store.js'
import { GrowthUsageStore } from './growth-usage-store.js'
import type {
  AgentGrowthEvent,
  AgentAssetRevision,
  RevertGrowthEventInput,
  RevertGrowthEventResult,
  RevertGrowthEventConflict
} from '@cowoo/shared'
import { withTransaction } from '../db/row-mappers.js'

export type { AgentGrowthStoreOptions } from './growth-asset-store.js'
export type * from './growth-event-store.js'
export type * from './growth-retention.js'
export type * from './distillation-state-store.js'
export type * from './growth-usage-store.js'

function processHasExited(pid: number): boolean {
  try {
    process.kill(pid, 0)
    return false
  } catch (error) {
    return (error as NodeJS.ErrnoException).code === 'ESRCH'
  }
}

export class AgentGrowthStore extends GrowthEventStore {
  private readonly assets: GrowthAssetStore
  private assetMutationTail = Promise.resolve()
  readonly getDistillationState: DistillationStateStore['getDistillationState']
  readonly listDistillationStatesForThread: DistillationStateStore['listDistillationStatesForThread']
  readonly recordDistillationSignal: DistillationStateStore['recordDistillationSignal']
  readonly touchThreadActivity: DistillationStateStore['touchThreadActivity']
  readonly listDueDistillationStates: DistillationStateStore['listDueDistillationStates']
  readonly markDistilled: DistillationStateStore['markDistilled']
  readonly incrementSkillUsage: GrowthUsageStore['incrementSkillUsage']
  readonly listSkillUsage: GrowthUsageStore['listSkillUsage']
  readonly createSystemSession: GrowthUsageStore['createSystemSession']
  readonly updateSystemSession: GrowthUsageStore['updateSystemSession']
  readonly getSystemSession: GrowthUsageStore['getSystemSession']
  readonly listSystemSessions: GrowthUsageStore['listSystemSessions']
  readonly pruneRetention: GrowthRetention['pruneRetention']

  constructor(db: DatabaseSync, paths: CowooPaths, options?: AgentGrowthStoreOptions) {
    super(db)
    this.assets = new GrowthAssetStore(db, paths, options)
    const distillation = new DistillationStateStore(db)
    this.getDistillationState = distillation.getDistillationState.bind(distillation)
    this.listDistillationStatesForThread =
      distillation.listDistillationStatesForThread.bind(distillation)
    this.recordDistillationSignal = distillation.recordDistillationSignal.bind(distillation)
    this.touchThreadActivity = distillation.touchThreadActivity.bind(distillation)
    this.listDueDistillationStates = distillation.listDueDistillationStates.bind(distillation)
    this.markDistilled = distillation.markDistilled.bind(distillation)
    const usage = new GrowthUsageStore(db)
    this.incrementSkillUsage = usage.incrementSkillUsage.bind(usage)
    this.listSkillUsage = usage.listSkillUsage.bind(usage)
    this.createSystemSession = usage.createSystemSession.bind(usage)
    this.updateSystemSession = usage.updateSystemSession.bind(usage)
    this.getSystemSession = usage.getSystemSession.bind(usage)
    this.listSystemSessions = usage.listSystemSessions.bind(usage)
    const retention = new GrowthRetention(db)
    this.pruneRetention = retention.pruneRetention.bind(retention)
  }

  withAssetMutation<T>(mutate: () => Promise<T>): Promise<T> {
    const result = this.assetMutationTail.then(mutate)
    this.assetMutationTail = result.then(
      () => undefined,
      () => undefined
    )
    return result
  }

  applyAssetChanges(input: RecordGrowthEventInput): Promise<AgentGrowthEvent> {
    return this.withAssetMutation(() => this.applyPendingAssetChanges(input))
  }

  async invalidateForgottenMemoryAsset(
    agentId: string,
    assetKind: ForgottenMemoryAssetKind,
    assetKey: string
  ): Promise<void> {
    await this.withAssetMutation(async () => {
      withTransaction(this.db, () => {
        scrubForgottenMemoryGrowthRevisions(this.db, agentId, assetKind, assetKey)
      })
    })
  }

  private async applyPendingAssetChanges(
    input: RecordGrowthEventInput,
    finish?: (pending: AgentGrowthEvent) => void
  ): Promise<AgentGrowthEvent> {
    for (const revision of input.revisions ?? []) {
      await this.assets.requireUnchangedAsset({
        ...revision,
        projectId: revision.projectId ?? input.projectId,
        agentId: revision.agentId ?? input.agentId
      })
    }

    const pending = this.insertGrowthEvent(input, true)
    const revisions = this.listRevisionsForEvent(pending.id)
    const attempted: AgentAssetRevision[] = []
    const source = input.kind === 'distilled' || input.kind === 'memory_gc' ? 'distilled' : 'manual'

    try {
      for (const revision of revisions) {
        const checked = await this.assets.requireUnchangedAsset(revision)
        attempted.push(revision)
        await this.assets.writeAssetRevision(revision, {
          source,
          expectedRevision: checked ? checked.revision : undefined
        })
      }

      if (finish) {
        withTransaction(this.db, () => {
          finish(pending)
          this.deletePendingEvent(pending.id)
        })
      } else {
        this.db
          .prepare('UPDATE agent_growth_events SET apply_owner_pid = NULL WHERE id = ?')
          .run(pending.id)
      }

      return pending
    } catch (error) {
      try {
        await this.rollbackAssetChanges(pending.id, attempted)
      } catch (rollbackError) {
        throw new AggregateError([error, rollbackError], 'Asset write and recovery failed', {
          cause: rollbackError
        })
      }

      throw error
    }
  }

  async recoverPendingAssetChanges(): Promise<void> {
    const pending = this.db
      .prepare(
        'SELECT id, apply_owner_pid FROM agent_growth_events WHERE apply_owner_pid IS NOT NULL ORDER BY rowid DESC'
      )
      .all() as { id: string; apply_owner_pid: number }[]
    const claim = this.db.prepare(
      'UPDATE agent_growth_events SET apply_owner_pid = ? WHERE id = ? AND apply_owner_pid = ?'
    )
    for (const { id, apply_owner_pid: owner } of pending) {
      if (!processHasExited(owner)) {
        continue
      }
      if (claim.run(process.pid, id, owner).changes === 0) {
        continue
      }
      await this.rollbackAssetChanges(id, this.listRevisionsForEvent(id))
    }
  }

  private async rollbackAssetChanges(
    eventId: string,
    revisions: readonly AgentAssetRevision[]
  ): Promise<void> {
    const errors: unknown[] = []

    for (const revision of revisions.toReversed()) {
      try {
        if (await this.assets.isMemoryAssetForgotten(revision)) {
          continue
        }

        const snapshot = await this.assets.readMemoryAssetSnapshot(revision)
        const current = snapshot
          ? snapshot.content
          : await this.assets.readCurrentAssetContent(revision)
        if (current === revision.afterContent && current !== revision.beforeContent) {
          await this.assets.writeAssetContent(
            revision,
            revision.beforeContent,
            snapshot ? { expectedRevision: snapshot.revision } : undefined
          )
        }

        if (
          revision.afterScopeSummary != null &&
          revision.beforeScopeSummary != null &&
          this.assets.readScopeSummary(revision.agentId) === revision.afterScopeSummary
        ) {
          this.assets.writeScopeSummary(revision.agentId, revision.beforeScopeSummary)
        }
      } catch (error) {
        errors.push(error)
      }
    }

    if (errors.length > 0) {
      throw new AggregateError(errors, 'Could not restore all pending assets')
    }

    withTransaction(this.db, () => this.deletePendingEvent(eventId))
  }

  private deletePendingEvent(eventId: string): void {
    this.db.prepare('DELETE FROM agent_asset_revisions WHERE growth_event_id = ?').run(eventId)
    this.db
      .prepare('DELETE FROM agent_growth_events WHERE id = ? AND apply_owner_pid IS NOT NULL')
      .run(eventId)
  }

  async revertGrowthEvent(
    eventId: string,
    options?: RevertGrowthEventInput
  ): Promise<RevertGrowthEventResult> {
    return this.withAssetMutation(() => this.revertEvent(eventId, options))
  }

  private async revertEvent(
    eventId: string,
    options?: RevertGrowthEventInput
  ): Promise<RevertGrowthEventResult> {
    const event = this.getGrowthEvent(eventId)
    if (!event) {
      throw new Error(`Growth event not found: ${eventId}`)
    }
    if (event.revertedAt !== null) {
      return { status: 'already_reverted', event }
    }

    const revisions = this.listRevisionsForEvent(eventId).toReversed()
    if (revisions.length === 0) {
      throw new Error('Growth event has no available revisions')
    }

    const conflicts: RevertGrowthEventConflict[] = []
    const restore = new Map<string, RecordAssetRevisionInput>()
    let hasForgottenConflict = false
    for (const revision of revisions) {
      const { agentId, projectId, assetKind, assetKey } = revision
      if (await this.assets.isMemoryAssetForgotten(revision)) {
        hasForgottenConflict = true
        conflicts.push({
          revisionId: revision.id,
          assetKind,
          assetKey,
          expectedContent: revision.afterContent,
          currentContent: null
        })
        continue
      }

      const key = JSON.stringify([assetKind, assetKey, agentId, projectId])
      const existing = restore.get(key)
      const currentContent = existing
        ? existing.beforeContent
        : await this.assets.readCurrentAssetContent(revision)
      const currentSummary =
        revision.afterScopeSummary == null
          ? undefined
          : (existing?.beforeScopeSummary ?? this.assets.readScopeSummary(agentId))
      const contentConflict = !existing && currentContent !== revision.afterContent
      const summaryConflict =
        existing?.beforeScopeSummary == null &&
        currentSummary !== undefined &&
        currentSummary !== revision.afterScopeSummary
      if (contentConflict || summaryConflict) {
        conflicts.push({
          revisionId: revision.id,
          assetKind,
          assetKey,
          expectedContent: revision.afterContent,
          currentContent
        })
      }
      restore.set(key, {
        projectId,
        agentId,
        assetKind,
        assetKey,
        operation:
          revision.beforeContent === null
            ? 'delete'
            : currentContent === null
              ? 'create'
              : 'update',
        beforeContent: currentContent,
        afterContent: revision.beforeContent,
        beforeScopeSummary: currentSummary ?? existing?.beforeScopeSummary ?? null,
        afterScopeSummary: revision.beforeScopeSummary ?? existing?.afterScopeSummary ?? null
      })
    }

    if (conflicts.length > 0 && (!options?.force || hasForgottenConflict)) {
      return { status: 'conflict', event, conflicts }
    }

    await this.applyPendingAssetChanges(
      {
        projectId: event.projectId,
        agentId: event.agentId,
        threadId: event.threadId,
        kind: 'reverted',
        triggerSource: 'manual',
        title: event.title,
        summary: event.summary,
        revisions: [...restore.values()]
      },
      () => {
        const revertedAt = Date.now()
        this.db
          .prepare(
            'UPDATE agent_asset_revisions SET reverted_at = ? WHERE growth_event_id = ? AND reverted_at IS NULL'
          )
          .run(revertedAt, eventId)
        this.db
          .prepare('UPDATE agent_growth_events SET reverted_at = ? WHERE id = ?')
          .run(revertedAt, eventId)
      }
    )

    return {
      status: 'reverted',
      event: this.getGrowthEvent(eventId)!,
      revertedRevisionIds: revisions.map((revision) => revision.id)
    }
  }
}
