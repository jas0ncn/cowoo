import { WooSettingsSchema } from '../domain/woo-settings-schema.js'
import { ArtifactAuthorKindSchema } from '../domain/thread-artifact-schema.js'
import {
  DiscussionMessageSchema,
  ThreadDiscussionSchema
} from '../domain/thread-discussion-schema.js'
import { z } from 'zod'
import { AgentSchema, EngineModelCatalogSchema } from '../domain/agent-schema.js'
import {
  AgentGrowthEventSchema,
  ProjectDomainMapFreshnessSchema
} from '../domain/agent-growth-schema.js'
import { EngineQuotaSnapshotSchema } from '../domain/engine-quota-schema.js'
import { AutomationRunSchema, AutomationSchema } from '../domain/automation-schema.js'
import { BrowserCommandRequestSchema } from '../domain/browser-schema.js'
import {
  ConnectorAuthSessionSchema,
  ConnectorPairingSessionSchema,
  ConnectorProviderIdSchema,
  ConnectorProviderOverviewSchema
} from '../domain/connector-schema.js'
import {
  WeixinConnectorOverviewSchema,
  WeixinQrSessionSchema
} from '../domain/weixin-connector-schema.js'
import {
  TelegramConnectorOverviewSchema,
  TelegramDeliverySchema
} from '../domain/telegram-connector-schema.js'

import { ProjectSchema } from '../domain/project-schema.js'
import { HandoffEventSchema } from '../domain/handoff-schema.js'
import { PendingInteractionSchema } from '../domain/interaction-schema.js'
import { MessageSchema, QueuedTurnItemSchema } from '../domain/message-schema.js'
import { ExternalSessionSourceKindSchema } from '../domain/session-reference-schema.js'
import { ThreadSchema, ThreadStatusSchema } from '../domain/thread-schema.js'
import { UnifiedAgentEventSchema } from './unified-agent-event.js'
import { UsageEventSchema } from './usage-events.js'

export const DaemonRuntimeInfoSchema = z.object({
  pid: z.number().int().positive(),
  host: z.string().min(1),
  port: z.number().int().positive(),
  token: z.string().min(16),
  startedAt: z.number().int(),
  instanceId: z.uuid().optional(),
  // Daemons that predate this field are reported as incompatible so the desktop restarts them.
  appVersion: z.string().min(1).default('unknown')
})
export type DaemonRuntimeInfo = z.infer<typeof DaemonRuntimeInfoSchema>

export const DaemonWsEventSchema = z.discriminatedUnion('kind', [
  z.object({ kind: z.literal('woo_settings_updated'), settings: WooSettingsSchema }),
  z.object({ kind: z.literal('woo_plans_changed') }),
  z.object({ kind: z.literal('memories_changed') }),
  z.object({ kind: z.literal('usage_event'), event: UsageEventSchema }),
  z.object({
    kind: z.literal('daemon_ready'),
    version: z.string()
  }),
  z.object({
    kind: z.literal('message_created'),
    message: MessageSchema
  }),
  z.object({
    kind: z.literal('message_updated'),
    quiet: z.literal(true).optional(),
    message: MessageSchema
  }),
  z.object({
    kind: z.literal('agent_event'),
    threadId: z.string(),
    messageId: z.string(),
    agentId: z.string(),
    event: UnifiedAgentEventSchema
  }),
  z.object({
    kind: z.literal('handoff_updated'),
    handoff: HandoffEventSchema,
    guardReason: z.string().optional()
  }),
  z.object({
    kind: z.literal('agent_updated'),
    agent: AgentSchema
  }),
  z.object({
    kind: z.literal('project_created'),
    project: ProjectSchema
  }),
  z.object({
    kind: z.literal('project_agents_reordered'),
    projectId: z.string().min(1),
    agentIds: z.array(z.string().min(1))
  }),
  z.object({
    kind: z.literal('engine_quota_updated'),
    quotas: z.array(EngineQuotaSnapshotSchema)
  }),
  z.object({
    kind: z.literal('engine_models_updated'),
    catalog: EngineModelCatalogSchema
  }),
  z.object({
    kind: z.literal('thread_deleted'),
    projectId: z.string(),
    threadId: z.string()
  }),
  z.object({
    kind: z.literal('thread_updated'),
    thread: ThreadSchema
  }),
  z.object({
    kind: z.literal('thread_status_changed'),
    threadId: z.string(),
    status: ThreadStatusSchema,
    projectId: z.string().optional(),
    directAgentId: z.string().optional()
  }),
  z.object({
    kind: z.literal('interaction_requested'),
    interaction: PendingInteractionSchema
  }),
  z.object({
    kind: z.literal('interaction_resolved'),
    threadId: z.string(),
    requestId: z.string()
  }),
  z.object({
    kind: z.literal('browser_command'),
    projectId: z.string().min(1),
    threadId: z.string().min(1),
    requestId: z.string().min(1),
    command: BrowserCommandRequestSchema
  }),
  z.object({
    kind: z.literal('thread_queue_updated'),
    threadId: z.string().min(1),
    queue: z.array(QueuedTurnItemSchema)
  }),
  z.object({
    kind: z.literal('automation_updated'),
    automation: AutomationSchema
  }),
  z.object({
    kind: z.literal('automation_deleted'),
    automationId: z.string().min(1)
  }),
  z.object({
    kind: z.literal('automation_run_updated'),
    run: AutomationRunSchema
  }),
  z.object({
    kind: z.literal('external_session_updated'),
    source: ExternalSessionSourceKindSchema,
    sessionId: z.string(),
    updatedAt: z.number().int(),
    revision: z.string()
  }),
  z.object({
    kind: z.literal('workspace_file_updated'),
    projectId: z.string(),
    threadId: z.string().nullable(),
    path: z.string(),
    revision: z.string().nullable(),
    deleted: z.boolean(),
    updatedByAgentId: z.string().nullable().optional(),
    updatedByKind: ArtifactAuthorKindSchema.optional()
  }),
  z.object({
    kind: z.literal('thread_artifacts_updated'),
    projectId: z.string(),
    threadId: z.string(),
    totalCount: z.number().int().nonnegative(),
    deliverableCount: z.number().int().nonnegative(),
    totalDeliverables: z.number().int().nonnegative(),
    hasGitRepos: z.boolean(),
    updatedAt: z.number().int()
  }),
  z.object({
    kind: z.literal('connector_updated'),
    overview: ConnectorProviderOverviewSchema
  }),
  z.object({
    kind: z.literal('connector_auth_session_updated'),
    session: ConnectorAuthSessionSchema
  }),
  z.object({
    kind: z.literal('connector_pairing_updated'),
    provider: ConnectorProviderIdSchema,
    pairing: ConnectorPairingSessionSchema.nullable()
  }),
  z.object({
    kind: z.literal('weixin_connector_updated'),
    overview: WeixinConnectorOverviewSchema
  }),
  z.object({
    kind: z.literal('weixin_qr_session_updated'),
    session: WeixinQrSessionSchema
  }),
  z.object({
    kind: z.literal('telegram_connector_updated'),
    overview: TelegramConnectorOverviewSchema
  }),
  z.object({
    kind: z.literal('telegram_delivery_updated'),
    delivery: TelegramDeliverySchema
  }),
  z.object({
    kind: z.literal('agent_growth_event_created'),
    event: AgentGrowthEventSchema
  }),
  z.object({
    kind: z.literal('agent_growth_event_updated'),
    event: AgentGrowthEventSchema
  }),
  z.object({
    kind: z.literal('project_freshness_updated'),
    projectId: z.string().min(1),
    freshness: ProjectDomainMapFreshnessSchema
  }),
  z.object({
    kind: z.literal('discussion_started'),
    discussion: ThreadDiscussionSchema
  }),
  z.object({
    kind: z.literal('discussion_updated'),
    discussion: ThreadDiscussionSchema
  }),
  z.object({
    kind: z.literal('discussion_message_added'),
    threadId: z.string().min(1),
    discussionId: z.string().min(1),
    message: DiscussionMessageSchema
  }),
  z.object({
    kind: z.literal('discussion_closed'),
    discussion: ThreadDiscussionSchema
  })
])
export type DaemonWsEvent = z.infer<typeof DaemonWsEventSchema>
