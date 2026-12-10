import type {
  Agent,
  AgentGrowthEvent,
  AgentGrowthTriggerSource,
  UpsertAgentSkillInput
} from '@cowoo/shared'
import type { AgentGrowthStore, RecordAssetRevisionInput } from './agent-growth-store.js'
import type { AgentSkillStore } from './agent-skill-store.js'
import type { ProjectDomainMapStore } from './project-domain-map-store.js'

export interface GrowthAssetActor {
  readonly agentId: string
  readonly projectId: string | null
  readonly threadId?: string
  readonly triggerSource: Extract<AgentGrowthTriggerSource, 'manual' | 'mcp'>
}

async function recordChange(
  growth: AgentGrowthStore,
  actor: GrowthAssetActor,
  revision: Omit<RecordAssetRevisionInput, 'operation'>,
  label: string,
  publish?: (event: AgentGrowthEvent) => void
): Promise<void> {
  if (revision.beforeContent === revision.afterContent) return
  const action =
    revision.afterContent === null
      ? 'Deleted'
      : revision.beforeContent === null
        ? 'Created'
        : 'Updated'
  const title = `${action} ${label}`
  const event = await growth.applyAssetChanges({
    agentId: actor.agentId,
    projectId: actor.projectId,
    threadId: actor.threadId,
    triggerSource: actor.triggerSource,
    kind: 'hot_path_update',
    title,
    summary: title,
    metadata: { assetKind: revision.assetKind, assetKey: revision.assetKey },
    revisions: [
      {
        ...revision,
        operation:
          revision.afterContent === null
            ? 'delete'
            : revision.beforeContent === null
              ? 'create'
              : 'update'
      }
    ]
  })
  publish?.(event)
}

export async function saveAuditedDomainMap(
  store: ProjectDomainMapStore,
  growth: AgentGrowthStore | undefined,
  actor: GrowthAssetActor & { projectId: string },
  content: string,
  publish?: (event: AgentGrowthEvent) => void
): Promise<{ updatedAt: number | null }> {
  if (!growth) return store.write(actor.projectId, content)
  await recordChange(
    growth,
    actor,
    {
      assetKind: 'domain_map',
      assetKey: 'DOMAIN_MAP.md',
      beforeContent: await store.readSnapshot(actor.projectId),
      afterContent: content
    },
    'DOMAIN_MAP.md',
    publish
  )
  return store.readWithMetadata(actor.projectId)
}

export async function saveAuditedAgentSkill(
  store: AgentSkillStore,
  growth: AgentGrowthStore | undefined,
  actor: GrowthAssetActor,
  agent: Agent,
  slug: string,
  input: UpsertAgentSkillInput,
  publish?: (event: AgentGrowthEvent) => void
) {
  if (!growth) return store.writeSkill(agent, slug, input)
  const content = store.prepareSkillContent(slug, input)
  await recordChange(
    growth,
    actor,
    {
      assetKind: 'skill',
      assetKey: slug,
      beforeContent: (await store.readSkill(agent, slug))?.content ?? null,
      afterContent: content
    },
    `skill ${slug}`,
    publish
  )
  const saved = await store.readSkill(agent, slug)
  if (!saved) throw new Error(`Skill not found: ${slug}`)
  return saved
}

export async function deleteAuditedAgentSkill(
  store: AgentSkillStore,
  growth: AgentGrowthStore | undefined,
  actor: GrowthAssetActor,
  agent: Agent,
  slug: string,
  publish?: (event: AgentGrowthEvent) => void
): Promise<boolean> {
  if (!growth) return store.deleteSkill(agent, slug)
  const before = await store.readSkill(agent, slug)
  if (!before) return false
  await recordChange(
    growth,
    actor,
    {
      assetKind: 'skill',
      assetKey: slug,
      beforeContent: before.content,
      afterContent: null
    },
    `skill ${slug}`,
    publish
  )
  return true
}
