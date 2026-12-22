import type { AgentTurnInput } from '@cowoo/agent-engine'
import { withAuthorizedHistory } from '../../memory/memory-session-history.js'
import {
  WOO_THREAD_ID,
  diagnosticErrorCode,
  type Message,
  type UnifiedAgentEvent
} from '@cowoo/shared'
import { isLockConflict } from './turn-settlement.js'
import type { ThreadTurnRunnerDeps } from './thread-turn-runner-deps.js'
import type { ThreadTurnRequest } from './thread-turn-input.js'
import { saveAgentSessionHandle } from './agent-session-store.js'
import {
  completeHandoff,
  discardPendingHandoff,
  discardPendingHandoffsForThreadAgent,
  loadAgentHandoffsForThreadAgent,
  loadRawAgentSessionRecord,
  markHandoffHistoryInjected,
  prepareEngineSwitchHandoff,
  type AgentHandoffRow,
  type SelectedModel
} from './agent-session-handoff.js'
import { buildHandoffHistory } from './agent-handoff-history.js'
import {
  applyModelSwitch,
  composeHandoffPrompt,
  confirmEngineSwitch,
  confirmModelSwitch
} from './agent-switch-notice.js'

const MODEL_ACCEPTANCE_EVENTS = new Set<UnifiedAgentEvent['type']>([
  'message_delta',
  'thinking_delta',
  'tool_start',
  'tool_update',
  'tool_end'
])

export class TurnHandoffCoordinator {
  readonly prompt: string
  private readonly handoff?: AgentHandoffRow
  private confirmed = false
  private modelChecked = false
  private modelRejected = false
  private settledNotices: Message[] = []

  constructor(
    private readonly deps: ThreadTurnRunnerDeps,
    private readonly params: ThreadTurnRequest,
    private readonly messageId: string,
    private readonly selectedModel: SelectedModel,
    input: AgentTurnInput,
    protectedHistory: boolean
  ) {
    const { thread, agent } = params
    this.modelChecked = protectedHistory || Boolean(params.origin?.nativeGroupBotId)
    const hasResumeHandle = Boolean(input.resumeHandle)
    let prompt = input.prompt
    if (!hasResumeHandle && !protectedHistory && !params.origin?.nativeGroupBotId) {
      const previousSession = loadRawAgentSessionRecord(deps.db, thread.id, agent.id)
      if (previousSession && previousSession.engine !== agent.engine) {
        const history = buildHandoffHistory(deps.db, {
          threadId: thread.id,
          agentId: agent.id,
          triggerMessageId: params.triggerMessageId,
          anchorMessageId: messageId
        })
        this.handoff = prepareEngineSwitchHandoff(deps.db, {
          projectId: params.project.id,
          threadId: thread.id,
          agent,
          turnId: messageId,
          previous: previousSession,
          selectedModel,
          history
        })
        const refs = loadAgentHandoffsForThreadAgent(deps.db, thread.id, agent.id)
        prompt = composeHandoffPrompt(history, refs, prompt)
      } else {
        discardPendingHandoffsForThreadAgent(deps.db, thread.id, agent.id)
      }
    } else if (hasResumeHandle && !params.origin?.nativeGroupBotId) {
      discardPendingHandoffsForThreadAgent(deps.db, thread.id, agent.id)
    }
    this.prompt = this.handoff
      ? prompt
      : withAuthorizedHistory(deps.db, input, {
          woo: thread.id === WOO_THREAD_ID,
          threadId: thread.id,
          agentId: agent.id,
          responseId: messageId,
          requestId: params.triggerMessageId,
          origin: params.origin,
          internal: Boolean(params.wooInternalReport || params.memoryTask)
        }).prompt
  }

  markInjected(): void {
    if (this.handoff) markHandoffHistoryInjected(this.deps.db, this.handoff.id)
  }

  onEvent(event: UnifiedAgentEvent, options?: { readonly persistSessionHandle?: boolean }): void {
    if (event.type === 'turn_model') {
      this.modelRejected = !event.model
    }
    if (event.type === 'session_init') {
      this.onSessionInit(event.nativeSessionId, options?.persistSessionHandle ?? true)
    }
    if (MODEL_ACCEPTANCE_EVENTS.has(event.type)) {
      this.confirmModel()
    }
  }

  private onSessionInit(nativeSessionId: string, persistSessionHandle: boolean): void {
    const { thread, agent } = this.params
    if (this.handoff) {
      const notice = confirmEngineSwitch({
        db: this.deps.db,
        handoff: this.handoff,
        agent,
        nativeSessionId
      })
      this.confirmed = true
      if (notice) this.deps.broadcast({ kind: 'message_created', message: notice })
    } else if (persistSessionHandle) {
      saveAgentSessionHandle(this.deps.db, thread.id, agent, nativeSessionId)
    }
    this.deps.onNativeSessionRecorded?.(nativeSessionId)
  }

  private confirmModel(): void {
    if (this.modelChecked || this.modelRejected || (this.handoff && !this.confirmed)) {
      return
    }
    try {
      const notice = confirmModelSwitch({
        db: this.deps.db,
        threadId: this.params.thread.id,
        agent: this.params.agent,
        turnId: this.messageId,
        handoff: this.handoff,
        model: this.selectedModel
      })
      this.modelChecked = true
      if (notice) {
        this.deps.broadcast({
          kind: this.handoff ? 'message_updated' : 'message_created',
          message: notice
        })
      }
    } catch (error) {
      if (!isLockConflict(error)) throw error
    }
  }

  /** Runs inside the retryable turn settlement transaction. */
  settle(status: Message['status']): void {
    if (this.handoff && !this.confirmed) {
      discardPendingHandoff(this.deps.db, this.handoff.id)
      return
    }
    if (status !== 'done') {
      return
    }
    if (!this.modelChecked && !this.modelRejected) {
      const notice = applyModelSwitch({
        db: this.deps.db,
        threadId: this.params.thread.id,
        agent: this.params.agent,
        turnId: this.messageId,
        handoff: this.handoff,
        model: this.selectedModel
      })
      this.settledNotices = notice ? [notice] : []
    }
    if (this.handoff && this.confirmed) completeHandoff(this.deps.db, this.handoff.id)
  }

  broadcastSettledNotices(): void {
    for (const message of this.settledNotices) {
      try {
        this.deps.broadcast({ kind: this.handoff ? 'message_updated' : 'message_created', message })
      } catch (error) {
        this.deps.log?.({
          event: 'message_update_failed',
          messageId: message.id,
          code: diagnosticErrorCode(error)
        })
      }
    }
    this.settledNotices = []
  }
}
