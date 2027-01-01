import type { DaemonWsEvent, TelegramDelivery, TelegramIssue } from '@cowoo/shared'
import { withTransaction } from '../../db/row-mappers.js'
import { settledTelegramCompletions } from './telegram-completion-queue.js'
import type { TelegramRequest, TelegramRequestStore } from './telegram-request-store.js'

export const uncertainDelivery: TelegramIssue = {
  code: 'delivery_uncertain',
  message: 'Telegram did not confirm the send. Check the original chat before resending.'
}

function splitReply(text: string): string[] {
  const chunks: string[] = []
  let chunk = ''
  for (const point of text) {
    if (chunk.length + point.length > 3800) {
      chunks.push(chunk)
      chunk = ''
    }
    chunk += point
  }
  if (chunk) chunks.push(chunk)
  return chunks
}

interface DeliveryRow {
  details_json: string
  chunks_json: string
  bot_generation: number | null
  group_bot_generation: number | null
}

export interface DeliveryJob {
  delivery: TelegramDelivery
  chunks: string[]
  botGeneration: number | null
  groupBotGeneration: number | null
}

function readJob(row: DeliveryRow): DeliveryJob {
  return {
    delivery: JSON.parse(row.details_json) as TelegramDelivery,
    chunks: JSON.parse(row.chunks_json) as string[],
    botGeneration: row.bot_generation,
    groupBotGeneration: row.group_bot_generation
  }
}

export class TelegramDeliveryStore {
  constructor(
    private readonly deps: {
      requests: TelegramRequestStore
      broadcast: (event: DaemonWsEvent) => void
      changed: () => void
      now: () => number
    }
  ) {}

  private get db() {
    return this.deps.requests.db
  }

  recover(): void {
    for (const row of this.db
      .prepare("SELECT * FROM telegram_deliveries WHERE status = 'sending'")
      .all() as unknown as DeliveryRow[]) {
      this.update(readJob(row), 'uncertain', uncertainDelivery)
    }
  }

  list(threadId: string): TelegramDelivery[] {
    const rows = this.db
      .prepare(
        `SELECT details_json FROM telegram_deliveries WHERE thread_id = ? ORDER BY rowid DESC LIMIT 500`
      )
      .all(threadId) as { details_json: string }[]
    return rows.map(({ details_json }) => JSON.parse(details_json) as TelegramDelivery)
  }

  responseAuthor(messageId: string): { id: string; name: string } | undefined {
    return this.db
      .prepare(`SELECT author.id, author.name FROM messages message
      JOIN agents author ON author.id = message.sender_agent_id WHERE message.id = ?`)
      .get(messageId) as { id: string; name: string } | undefined
  }

  ready(): DeliveryJob[] {
    const rows = this.db
      .prepare(`SELECT * FROM telegram_deliveries
      WHERE status IN ('pending', 'rate_limited') ORDER BY rowid LIMIT 256`)
      .all() as unknown as DeliveryRow[]
    return rows.map(readJob)
  }

  botRateLimited(botId: string): boolean {
    return Boolean(
      this.db
        .prepare(`SELECT 1 FROM telegram_deliveries WHERE status = 'rate_limited'
      AND retry_at > ? AND json_extract(details_json, '$.sendingBotId') = ? LIMIT 1`)
        .get(this.deps.now(), botId)
    )
  }

  collect(): void {
    this.collectFirstReplies()
    this.collectCompletions()
  }

  private collectFirstReplies(): void {
    const { requests, broadcast, changed } = this.deps
    for (const finished of requests.finishedTurns()) {
      const request = requests.get(finished.id)!
      const { responseId } = finished
      if (
        !request.threadId ||
        !responseId ||
        !this.db.prepare('SELECT 1 FROM threads WHERE id = ?').get(request.threadId)
      ) {
        requests.finish(request.id, responseId)
        continue
      }
      const { messageId, text } = this.publicReply(request, responseId)
      const reply = this.draftReply(request, {
        id: responseId,
        threadId: request.threadId,
        responseMessageId: messageId,
        text,
        turnStatus: finished.status
      })
      const inserted = withTransaction(this.db, () => {
        const created = this.insertReply(reply)
        if (request.approvalStatus === 'approved') requests.cancel(request, unavailableCompletion)
        else requests.finish(request.id, responseId)
        return created
      })
      if (request.approvalStatus === 'approved') changed()
      if (inserted) broadcast({ kind: 'telegram_delivery_updated', delivery: reply.delivery })
    }
  }

  private collectCompletions(): void {
    const { requests, broadcast } = this.deps
    for (const completion of settledTelegramCompletions(this.db)) {
      const request = completion.eligible ? requests.get(completion.request_id) : null
      const reply =
        request?.state === 'finished'
          ? this.draftReply(request, {
              id: completion.message_id,
              threadId: completion.thread_id,
              responseMessageId: completion.message_id,
              text: completion.content.trim(),
              turnStatus: 'done'
            })
          : null
      const inserted = withTransaction(this.db, () => {
        const consumed = this.db
          .prepare('DELETE FROM telegram_completion_candidates WHERE message_id = ?')
          .run(completion.message_id)
        return consumed.changes && reply && this.insertReply(reply)
      })
      if (inserted && reply)
        broadcast({ kind: 'telegram_delivery_updated', delivery: reply.delivery })
    }
  }

  private draftReply(
    request: TelegramRequest,
    input: {
      id: string
      threadId: string
      responseMessageId: string
      text: string
      turnStatus: string
    }
  ): Pick<DeliveryJob, 'delivery' | 'chunks'> {
    const { id, threadId, responseMessageId, text, turnStatus } = input
    const chunks = splitReply(text)
    const success = turnStatus === 'done' && chunks.length > 0
    return {
      delivery: {
        id,
        threadId,
        requestMessageId: request.id,
        responseMessageId,
        source: request.source,
        sendingBotId: null,
        updatedAt: this.deps.now(),
        sentParts: 0,
        totalParts: Math.max(1, chunks.length),
        externalMessageIds: [],
        status: success ? 'pending' : turnStatus === 'aborted' ? 'cancelled' : 'failed',
        issue: success
          ? null
          : {
              code: 'agent_unavailable',
              message: 'The Cowoo turn did not finish with a text reply.'
            }
      },
      chunks: success ? chunks : []
    }
  }

  private insertReply({ delivery, chunks }: Pick<DeliveryJob, 'delivery' | 'chunks'>): boolean {
    const { id, requestMessageId, responseMessageId, threadId, status } = delivery
    const result = this.db
      .prepare(`INSERT INTO telegram_deliveries
        (id, request_id, response_message_id, thread_id, status, details_json, chunks_json)
        VALUES (?, ?, ?, ?, ?, ?, ?) ON CONFLICT DO NOTHING`)
      .run(
        id,
        requestMessageId,
        responseMessageId,
        threadId,
        status,
        JSON.stringify(delivery),
        JSON.stringify(chunks)
      )
    return Boolean(result.changes)
  }

  private publicReply(
    request: TelegramRequest,
    responseId: string
  ): { messageId: string; text: string } {
    const anchor = this.db
      .prepare(`SELECT id, content, turn_anchor, status FROM messages WHERE id = ? AND thread_id = ?
      AND reply_to_message_id = ? AND sender_type = 'agent' AND sender_agent_id = ?`)
      .get(responseId, request.threadId, request.id, request.agentId) as
      | {
          id: string
          content: string
          turn_anchor: number
          status: string
        }
      | undefined
    if (anchor?.status !== 'done') return { messageId: responseId, text: '' }
    if (!anchor.turn_anchor) return { messageId: anchor.id, text: anchor.content.trim() }
    const publication = this.db
      .prepare(`SELECT publication.id, publication.content FROM messages publication
      WHERE publication.turn_id = ? AND publication.thread_id = ? AND publication.sender_agent_id = ?
        AND publication.status = 'done' AND publication.turn_anchor = 0 AND publication.turn_pending = 0
        AND trim(publication.content) <> ''
        AND (publication.reply_to_message_id IS NULL OR publication.reply_to_message_id = ?)
        AND NOT EXISTS (SELECT 1 FROM handoff_events handoff
          WHERE handoff.thread_id = publication.thread_id AND handoff.source_message_id = publication.id)
      ORDER BY publication.rowid DESC LIMIT 1`)
      .get(responseId, request.threadId, request.agentId, request.id) as
      | { id: string; content: string }
      | undefined
    return publication
      ? { messageId: publication.id, text: publication.content.trim() }
      : { messageId: responseId, text: '' }
  }

  acceptPart(job: DeliveryJob, request: TelegramRequest, botId: string, externalId: string): void {
    job.delivery = {
      ...job.delivery,
      sentParts: job.delivery.sentParts + 1,
      externalMessageIds: [...job.delivery.externalMessageIds, externalId]
    }
    const status = job.delivery.sentParts === job.delivery.totalParts ? 'sent' : 'pending'
    withTransaction(this.db, () => {
      this.db
        .prepare(`INSERT INTO telegram_sent_messages
        (chat_id, sending_bot_id, external_message_id, thread_id, cowoo_message_id, request_id) VALUES (?, ?, ?, ?, ?, ?)`)
        .run(
          request.source.chatId,
          botId,
          externalId,
          job.delivery.threadId,
          job.delivery.responseMessageId,
          request.id
        )
      this.update(job, status, null, false)
    })
    this.deps.broadcast({ kind: 'telegram_delivery_updated', delivery: job.delivery })
  }

  update(
    job: DeliveryJob,
    status: TelegramDelivery['status'],
    issue: TelegramIssue | null,
    emit = true
  ): void {
    job.delivery = {
      ...job.delivery,
      status,
      issue,
      updatedAt: Math.max(job.delivery.updatedAt + 1, this.deps.now())
    }
    const terminal = ['sent', 'failed', 'uncertain', 'cancelled'].includes(status)
    this.db
      .prepare(`UPDATE telegram_deliveries SET status = ?, retry_at = ?, details_json = ?,
      chunks_json = ?, bot_generation = ?, group_bot_generation = ? WHERE id = ?`)
      .run(
        status,
        issue?.retryAt ?? null,
        JSON.stringify(job.delivery),
        JSON.stringify(terminal ? [] : job.chunks),
        job.botGeneration,
        job.groupBotGeneration,
        job.delivery.id
      )
    if (emit) this.deps.broadcast({ kind: 'telegram_delivery_updated', delivery: job.delivery })
  }
}

const unavailableCompletion: TelegramIssue = {
  code: 'full_access_unavailable',
  message: 'The approved turn ended before it claimed the single-turn grant.'
}
