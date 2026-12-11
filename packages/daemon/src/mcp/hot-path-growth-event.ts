import type { Agent, AgentAssetKind, AgentAssetOperation } from '@cowoo/shared'
import type { CowooMcpCallerContext } from './cowoo-mcp-tool-executor.js'
import type { GrowthMcpDeps } from './growth-mcp-tools.js'

export interface HotPathAssetRevisionInput {
  readonly assetKind: AgentAssetKind
  readonly assetKey: string
  readonly operation: AgentAssetOperation
  readonly beforeContent: string | null
  readonly afterContent: string | null
  readonly beforeScopeSummary?: string
  readonly afterScopeSummary?: string
  readonly title: string
  readonly summary: string
}

function hotPathAssetLabel(assetKind: AgentAssetKind, assetKey: string): string {
  return assetKind === 'memory_topic' ? `memory/${assetKey}.md` : assetKey
}

/** Records an in-flow asset write, merging all writes from the same agent turn into one event. */
export function recordHotPathAssetRevision(
  deps: GrowthMcpDeps,
  caller: CowooMcpCallerContext,
  callerAgent: Agent,
  input: HotPathAssetRevisionInput
): void {
  if (!deps.growthStore) return
  const revision = {
    projectId: caller.projectId,
    agentId: callerAgent.id,
    assetKind: input.assetKind,
    assetKey: input.assetKey,
    operation: input.operation,
    beforeContent: input.beforeContent,
    afterContent: input.afterContent,
    ...(input.beforeScopeSummary !== undefined && {
      beforeScopeSummary: input.beforeScopeSummary,
      afterScopeSummary: input.afterScopeSummary ?? null
    })
  }
  const label = hotPathAssetLabel(input.assetKind, input.assetKey)
  const open = deps.growthStore.findOpenTurnHotPathEvent(
    callerAgent.id,
    caller.threadId,
    caller.sourceMessageId
  )
  if (!open) {
    const event = deps.growthStore.recordGrowthEvent({
      projectId: caller.projectId,
      agentId: callerAgent.id,
      threadId: caller.threadId,
      kind: 'hot_path_update',
      triggerSource: 'mcp',
      title: input.title,
      summary: input.summary,
      metadata: {
        assetKind: input.assetKind,
        assetKey: input.assetKey,
        operation: input.operation,
        turnId: caller.sourceMessageId,
        changedAssets: [label]
      },
      revisions: [revision]
    })
    deps.onGrowthEventCreated?.(event)
    logHotPathWrite(deps, caller, label, event.id, false)
    return
  }
  const previous = Array.isArray(open.metadata.changedAssets)
    ? (open.metadata.changedAssets as string[])
    : []
  const changedAssets = previous.includes(label) ? previous : [...previous, label]
  const merged = changedAssets.length > 1
  const event = deps.growthStore.appendRevisionsToEvent(
    open.id,
    {
      title: merged ? `Updated ${changedAssets.join(', ')}` : input.title,
      summary: merged ? `@${callerAgent.name} updated ${changedAssets.join(', ')}.` : input.summary,
      metadata: { ...open.metadata, changedAssets }
    },
    [revision]
  )
  deps.onGrowthEventUpdated?.(event)
  logHotPathWrite(deps, caller, label, event.id, true)
}

function logHotPathWrite(
  deps: GrowthMcpDeps,
  caller: CowooMcpCallerContext,
  asset: string,
  eventId: string,
  merged: boolean
): void {
  deps.log?.({
    event: 'growth_hot_path_write',
    agentId: caller.agentId,
    threadId: caller.threadId,
    turnId: caller.sourceMessageId,
    asset,
    eventId,
    merged
  })
}
