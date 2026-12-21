import {
  WOO_THREAD_ID,
  type Agent,
  type DaemonWsEvent,
  type NotificationType,
  type Thread
} from '@cowoo/shared'
import type { TFunction } from 'i18next'
import { useAutomationsStore } from './automations-store'
import { useWorkspaceStore } from './workspace-store'

const BODY_MAX_LENGTH = 180

export interface NotificationCandidate {
  type: NotificationType
  dedupeKey: string
  projectId: string | null
  threadId: string | null
  automationId: string | null
  title: string
  body: string
  coalesceThreadId: string | null
}

interface ThreadLocation {
  readonly thread: Thread
  readonly projectId: string
}

function findThread(threadId: string): ThreadLocation | null {
  const { threadsByProject } = useWorkspaceStore.getState()
  for (const [projectId, threads] of Object.entries(threadsByProject)) {
    const thread = threads.find((item) => item.id === threadId)
    if (thread) return { thread, projectId }
  }
  return null
}

function findAgentName(agentId: string | null): string | null {
  if (!agentId) return null
  const { agentsByProject } = useWorkspaceStore.getState()
  for (const agents of Object.values(agentsByProject)) {
    const agent = agents.find((item: Agent) => item.id === agentId)
    if (agent) return agent.name
  }
  return null
}

function threadTitle(threadId: string, t: TFunction): string {
  const location = findThread(threadId)
  return location?.thread.title ?? t('notifications.someThread', 'a conversation')
}

// Collapse whitespace and cut long detail text so the OS body stays readable.
function truncateDetail(text: string): string {
  const normalized = text.replace(/\s+/g, ' ').trim()
  if (normalized.length <= BODY_MAX_LENGTH) return normalized
  return `${normalized.slice(0, BODY_MAX_LENGTH - 1)}…`
}

export function buildNotificationCandidate(
  event: DaemonWsEvent,
  t: TFunction
): NotificationCandidate | null {
  switch (event.kind) {
    case 'message_updated': {
      if (event.quiet) return null
      const message = event.message
      if (
        message.senderType !== 'agent' ||
        message.turnId ||
        (message.threadId === WOO_THREAD_ID && message.turnAnchor)
      )
        return null
      if (message.status !== 'done' && message.status !== 'error') return null
      if (message.status === 'done' && !message.completedAt) return null

      const location = findThread(message.threadId)
      const agentName =
        findAgentName(message.senderAgentId) ?? t('notifications.anAgent', 'An agent')
      const failed = message.status === 'error'
      const detail =
        truncateDetail(message.content) ||
        (failed
          ? t('notifications.agentFailed', '{{agent}} failed', { agent: agentName })
          : t('notifications.agentFinished', '{{agent}} finished', { agent: agentName }))
      return {
        type: failed ? 'turn_failed' : 'turn_completed',
        dedupeKey: `${failed ? 'turn_failed' : 'turn_completed'}:${message.threadId}:${message.id}`,
        projectId: location?.projectId ?? null,
        threadId: message.threadId,
        automationId: null,
        title:
          message.threadId === WOO_THREAD_ID
            ? t('woo.name', 'Woo')
            : threadTitle(message.threadId, t),
        body: detail,
        coalesceThreadId: failed ? null : message.threadId
      }
    }
    case 'interaction_requested': {
      const interaction = event.interaction
      const location = findThread(interaction.threadId)
      const agentName = findAgentName(interaction.agentId) ?? t('notifications.anAgent', 'An agent')
      const title = threadTitle(interaction.threadId, t)

      if (interaction.kind === 'approval') {
        const detail = `${interaction.title}${interaction.action ? ` · ${interaction.action}` : ''}`
        return {
          type: 'approval_required',
          dedupeKey: `approval_required:${interaction.requestId}`,
          projectId: location?.projectId ?? null,
          threadId: interaction.threadId,
          automationId: null,
          title,
          body:
            truncateDetail(detail) || t('notifications.detailFallback', 'Open Cowoo to review.'),
          coalesceThreadId: null
        }
      }

      if (interaction.kind === 'connector_auth') {
        const body = interaction.targetAgentName
          ? t('connectors.authorizeAgentBotTitle', {
              name: interaction.targetAgentName,
              defaultValue: 'Authorize Feishu Bot for @{{name}}'
            })
          : t('connectors.authorizeDefaultBotTitle', 'Authorize Feishu Woo Bot')
        return {
          type: 'approval_required',
          dedupeKey: `connector_auth:${interaction.requestId}`,
          projectId: location?.projectId ?? null,
          threadId: interaction.threadId,
          automationId: null,
          title,
          body: truncateDetail(body),
          coalesceThreadId: null
        }
      }

      const questionText =
        interaction.questions
          .map((question) => question.question)
          .filter((value) => value.trim().length > 0)
          .join(' / ') ||
        t('notifications.questionFallback', '{{agent}} asked a question', { agent: agentName })
      return {
        type: 'question_asked',
        dedupeKey: `question_asked:${interaction.requestId}`,
        projectId: location?.projectId ?? null,
        threadId: interaction.threadId,
        automationId: null,
        title,
        body: truncateDetail(questionText),
        coalesceThreadId: null
      }
    }
    case 'handoff_updated': {
      if (!event.guardReason) return null
      const handoff = event.handoff
      const location = findThread(handoff.threadId)
      const detail =
        truncateDetail(handoff.content) ||
        truncateDetail(handoff.title) ||
        t('notifications.detailFallback', 'Open Cowoo to review.')
      return {
        type: 'handoff_confirmation',
        dedupeKey: `handoff_confirmation:${handoff.id}`,
        projectId: location?.projectId ?? null,
        threadId: handoff.threadId,
        automationId: null,
        title: threadTitle(handoff.threadId, t),
        body: detail,
        coalesceThreadId: null
      }
    }
    case 'automation_run_updated': {
      const run = event.run
      if (run.status !== 'done' && run.status !== 'error') return null
      const automation = useAutomationsStore
        .getState()
        .automations.find((item) => item.id === run.automationId)
      const name = automation?.name ?? t('notifications.anAutomation', 'An automation')
      const detail =
        truncateDetail(run.status === 'error' ? (run.errorMessage ?? '') : run.output) ||
        t('notifications.detailFallback', 'Open Cowoo to review.')
      return {
        type: 'automation_finished',
        dedupeKey: `automation_finished:${run.automationId}:${run.id}`,
        projectId: automation?.projectId ?? null,
        threadId: run.threadId,
        automationId: run.automationId,
        title: name,
        body: detail,
        coalesceThreadId: null
      }
    }
    default:
      return null
  }
}
