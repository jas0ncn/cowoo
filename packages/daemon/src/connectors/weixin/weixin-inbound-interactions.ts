import type { PendingAskUserInteraction } from '@cowoo/shared'
import type { ThreadTurnRunner } from '../../coordinator/turns/thread-turn-runner.js'
import type { ProjectRepository } from '../../db/project-repository.js'
import { parseAskUserReply, parseConnectorSlashCommand } from '../connector-inbound-helpers.js'
import { ensureAskUserCursor, type AskUserCursor } from '../connector-inbound-interactions.js'
import { formatWeixinAskUserQuestion } from './weixin-outbound-format.js'
import type { WeixinOutboundService } from './weixin-outbound-service.js'

export interface WeixinBlockingInteractionDeps {
  readonly askUserCursors: Map<string, AskUserCursor>
  readonly repository: ProjectRepository
  readonly turnRunner: Pick<
    ThreadTurnRunner,
    | 'listThreadInteractions'
    | 'listThreadHandoffs'
    | 'respondToInteraction'
    | 'approveHandoff'
    | 'cancelHandoff'
  >
  readonly outbound: WeixinOutboundService
}

export async function tryHandleWeixinBlockingInteraction(
  deps: WeixinBlockingInteractionDeps,
  threadId: string,
  text: string
): Promise<boolean> {
  const slash = parseConnectorSlashCommand(text)
  const pending = deps.turnRunner
    .listThreadInteractions(threadId)
    .filter((item) => item.kind !== 'connector_auth')

  const active = pending[0]
  if (active?.kind === 'approval') {
    if (
      slash?.command === 'allow' ||
      slash?.command === 'allow-session' ||
      slash?.command === 'deny'
    ) {
      const decision =
        slash.command === 'allow'
          ? 'allow_once'
          : slash.command === 'allow-session'
            ? 'allow_session'
            : 'deny'
      await deps.turnRunner.respondToInteraction(active.requestId, {
        kind: 'approval',
        decision
      })
      await deps.outbound.sendDirectReply(
        decision === 'deny' ? 'Denied.' : `Approved (${decision.replace('_', ' ')}).`,
        threadId
      )
      return true
    }
    return false
  }

  if (active?.kind === 'ask_user') {
    return handleAskUserReply(deps, threadId, active, text, slash?.command ?? null)
  }

  if (slash?.command === 'allow' || slash?.command === 'deny') {
    const pendingHandoff = deps.turnRunner
      .listThreadHandoffs(threadId)
      .find((h) => h.status === 'pending_confirm')
    if (pendingHandoff) {
      if (slash.command === 'allow') {
        deps.turnRunner.approveHandoff(pendingHandoff.id)
        await deps.outbound.sendDirectReply('Handoff approved and resumed.', threadId)
      } else {
        deps.turnRunner.cancelHandoff(pendingHandoff.id)
        await deps.outbound.sendDirectReply('Handoff cancelled.', threadId)
      }
      return true
    }
  }

  return false
}

async function handleAskUserReply(
  deps: WeixinBlockingInteractionDeps,
  threadId: string,
  interaction: PendingAskUserInteraction,
  text: string,
  slashCommand: string | null
): Promise<boolean> {
  if (slashCommand === 'dismiss') {
    deps.askUserCursors.delete(interaction.requestId)
    await deps.turnRunner.respondToInteraction(interaction.requestId, {
      kind: 'ask_user',
      cancelled: true,
      answers: {}
    })
    await deps.outbound.sendDirectReply('Question dismissed.', threadId)
    return true
  }

  if (slashCommand) return false

  const cursor = ensureAskUserCursor(deps.askUserCursors, interaction.requestId)
  const question = interaction.questions[cursor.questionIndex]
  if (!question) return false

  if (question.isSecret) {
    await deps.outbound.sendDirectReply(
      '[Sensitive Input Required] Please answer this question in Cowoo Desktop.',
      threadId
    )
    return true
  }

  const parsed = parseAskUserReply(question, text)
  if (!parsed.ok) {
    await deps.outbound.sendDirectReply(parsed.error, threadId)
    return true
  }

  cursor.answers[question.id] = parsed.values
  cursor.questionIndex += 1

  if (cursor.questionIndex < interaction.questions.length) {
    const nextQuestion = interaction.questions[cursor.questionIndex]!
    const agentName = deps.repository.getAgentById(interaction.agentId)?.name ?? 'Agent'
    const prompt = formatWeixinAskUserQuestion(
      nextQuestion,
      cursor.questionIndex,
      interaction.questions.length,
      agentName
    )
    await deps.outbound.sendDirectReply(prompt, threadId)
    return true
  }

  const answers = { ...cursor.answers }
  deps.askUserCursors.delete(interaction.requestId)
  await deps.turnRunner.respondToInteraction(interaction.requestId, {
    kind: 'ask_user',
    answers
  })
  await deps.outbound.sendDirectReply('Answers submitted.', threadId)
  return true
}
