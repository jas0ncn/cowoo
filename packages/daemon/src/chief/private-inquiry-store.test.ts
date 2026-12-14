import { CHIEF_AGENT_ID } from '@cowoo/shared'
import { Hono } from 'hono'
import { describe, expect, it } from 'vitest'
import { CowooDatabase } from '../db/cowoo-database.js'
import { registerChiefActionRoutes } from '../server/daemon-chief-action-routes.js'
import { PrivateInquiryError, PrivateInquiryStore } from './private-inquiry-store.js'

function setup() {
  const { db } = new CowooDatabase(':memory:')
  const now = Date.now()
  for (const p of ['pw', 'pd']) {
    db.prepare(
      `INSERT INTO projects (id, name, repos_json, created_at, updated_at) VALUES (?, ?, '[]', ?, ?)`
    ).run(p, p, now, now)
    db.prepare(
      `INSERT INTO threads (id, project_id, title, created_at, updated_at) VALUES (?, ?, 't', ?, ?)`
    ).run(`${p}-t1`, p, now, now)
  }
  for (const [id, project] of [
    ['web', 'pw'],
    ['desk', 'pd']
  ]) {
    db.prepare(`INSERT INTO agents (id, scope, project_id, name, engine, transport, created_at, updated_at)
      VALUES (?, 'project', ?, ?, 'claude', 'claude-sdk', ?, ?)`).run(id, project, id, now, now)
  }
  return { db, store: new PrivateInquiryStore(db) }
}

const ask = (
  store: PrivateInquiryStore,
  o: Partial<Parameters<PrivateInquiryStore['ask']>[0]> = {}
) =>
  store.ask({
    originKey: 'delegation-1',
    projectId: 'pw',
    recipientAgentId: 'web',
    content: 'Is the date at risk?',
    sourceThreadIds: ['pw-t1'],
    idempotencyKey: 'k1',
    ...o
  })

describe('PrivateInquiryStore', () => {
  it('isolates sessions by coordination x project x recipient and reuses on follow-up', () => {
    const { store } = setup()
    const a = ask(store)
    const again = ask(store, { idempotencyKey: 'k2', content: 'follow up' })
    const other = ask(store, {
      projectId: 'pd',
      recipientAgentId: 'desk',
      idempotencyKey: 'k3',
      sourceThreadIds: ['pd-t1']
    })
    const unrelated = ask(store, { originKey: 'delegation-2', idempotencyKey: 'k4' })
    expect(again.threadId).toBe(a.threadId)
    expect(other.threadId).not.toBe(a.threadId)
    expect(unrelated.threadId).not.toBe(a.threadId)
    expect(a.coordinationId).toBe(other.coordinationId)
  })

  it('is idempotent per key and hides sessions from project listings', () => {
    const { db, store } = setup()
    const a = ask(store)
    expect(ask(store).id).toBe(a.id)
    expect(
      db.prepare('SELECT COUNT(*) AS n FROM messages WHERE thread_id = ?').get(a.threadId)
    ).toEqual({ n: 1 })
    expect(db.prepare('SELECT hidden FROM threads WHERE id = ?').get(a.threadId)).toEqual({
      hidden: 1
    })
    expect(store.isPrivateThread(a.threadId)).toBe(true)
    expect(store.isPrivateThread('pw-t1')).toBe(false)
  })

  it('rejects an idempotency key used for a different coordination', () => {
    const { store } = setup()
    ask(store)

    expect(() => ask(store, { originKey: 'another matter' })).toThrow(/different inquiry/)
  })

  it('refuses confidential matters, foreign recipients and foreign source threads', () => {
    const { store } = setup()
    store.markConfidential('secret')
    expect(() => ask(store, { originKey: 'secret' })).toThrow(PrivateInquiryError)
    expect(() => ask(store, { recipientAgentId: 'desk' })).toThrow(/not on the project/)
    expect(() => ask(store, { recipientAgentId: CHIEF_AGENT_ID })).toThrow(/not on the project/)
    expect(() => ask(store, { sourceThreadIds: ['pd-t1'] })).toThrow(/outside the project/)
  })

  it('serializes within a session and allows parallel recipients', () => {
    const { store } = setup()
    const a1 = ask(store)
    ask(store, { idempotencyKey: 'k2' })
    const b = ask(store, {
      projectId: 'pd',
      recipientAgentId: 'desk',
      idempotencyKey: 'k3',
      sourceThreadIds: []
    })
    expect(store.claimNext(a1.threadId)?.id).toBe(a1.id)
    expect(store.claimNext(a1.threadId)).toBeNull()
    expect(store.claimNext(b.threadId)?.id).toBe(b.id)
    store.recordReply(a1.id, 'web', 'ok')
    expect(store.claimNext(a1.threadId)).not.toBeNull()
  })

  it('delivers live replies once and rejects wrong repliers', () => {
    const { store } = setup()
    const a = ask(store)
    store.claimNext(a.threadId)
    expect(() => store.recordReply(a.id, 'desk', 'x')).toThrow(/Only the recipient/)
    expect(store.recordReply(a.id, 'web', 'No risk').deliver).toBe(true)
    expect(store.listUndeliveredReplies().map((e) => e.id)).toEqual([a.id])
    store.markReplyDelivered(a.id)
    expect(store.listUndeliveredReplies()).toEqual([])
    expect(() => store.recordReply(a.id, 'web', 'again')).toThrow(/Already answered/)
  })

  it('cancellation drops queued work, releases handles and keeps late replies undelivered', () => {
    const { db, store } = setup()
    const a = ask(store)
    ask(store, { idempotencyKey: 'k2' })
    store.claimNext(a.threadId)
    db.prepare(
      `INSERT INTO thread_agent_sessions VALUES (?, 'web', 'claude-sdk', 'claude', 'n1', 0)`
    ).run(a.threadId)
    store.endCoordination('delegation-1', 'cancelled')
    expect(db.prepare('SELECT COUNT(*) AS n FROM thread_agent_sessions').get()).toEqual({ n: 0 })
    expect(store.claimNext(a.threadId)).toBeNull()
    const late = store.recordReply(a.id, 'web', 'too late')
    expect(late.deliver).toBe(false)
    expect(store.listUndeliveredReplies()).toEqual([])
    expect(() => ask(store, { idempotencyKey: 'k9' })).toThrow(/no longer active/)
    const record = store.readRecord(a.coordinationId, 'user')
    expect(record.state).toBe('cancelled')
    expect(record.entries.some((e) => e.late && e.content === 'too late')).toBe(true)
  })

  it('suppresses pending replies when a coordination is closed before delivery', () => {
    const { store } = setup()
    const exchange = ask(store)
    store.claimNext(exchange.threadId)
    store.recordReply(exchange.id, 'web', 'No risk')

    store.endCoordination('delegation-1', 'cancelled')

    expect(store.listUndeliveredReplies()).toEqual([])
    expect(store.readRecord(exchange.coordinationId, 'user').entries).toHaveLength(2)
    expect(() => ask(store)).toThrow(/no longer active/)
  })

  it('revokes a queued answer when its coordination becomes confidential', () => {
    const { store } = setup()
    const exchange = ask(store)
    store.claimNext(exchange.threadId)
    const { replyMessageId } = store.recordReply(exchange.id, 'web', 'No risk')
    expect(store.deliverableReply(exchange.threadId, replyMessageId)).not.toBeNull()

    store.markConfidential('delegation-1')

    expect(store.deliverableReply(exchange.threadId, replyMessageId)).toBeNull()
    expect(store.listUndeliveredReplies()).toEqual([])
  })

  it('does not reopen a coordination cancelled before the first question', () => {
    const { store } = setup()
    store.endCoordination('delegation-1', 'cancelled')

    expect(() => ask(store)).toThrow(/no longer active/)
  })

  it('stops pending work and source reads when the matter becomes confidential', () => {
    const { store } = setup()
    const first = ask(store)
    const second = ask(store, { idempotencyKey: 'k2' })
    store.claimNext(first.threadId)
    store.fail(second.id, 'Retry requested')

    store.markConfidential('delegation-1')

    expect(store.canRecipientRead(first.threadId, 'web', 'pw-t1')).toBe(false)
    expect(store.recordReply(first.id, 'web', 'Late reply').deliver).toBe(false)
    expect(() => store.retry(second.id)).toThrow(/Confidential matters/)
    expect(() => ask(store)).toThrow(/Confidential matters/)
  })

  it('retries only failed exchanges of active coordinations', () => {
    const { store } = setup()
    const a = ask(store)
    expect(() => store.retry(a.id)).toThrow(/Only failed/)
    store.claimNext(a.threadId)
    store.fail(a.id, 'engine crashed')
    expect(store.retry(a.id).state).toBe('queued')
    expect(store.claimNext(a.threadId)?.attempts).toBe(2)
    store.fail(a.id, 'again')
    store.endCoordination('delegation-1', 'superseded')
    expect(() => store.retry(a.id)).toThrow(/no longer active/)
  })

  it('limits recipient reads to whitelisted threads of an active coordination', () => {
    const { store } = setup()
    const a = ask(store)
    expect(store.canRecipientRead(a.threadId, 'web', 'pw-t1')).toBe(true)
    expect(store.canRecipientRead(a.threadId, 'web', 'pd-t1')).toBe(false)
    expect(store.canRecipientRead(a.threadId, 'desk', 'pw-t1')).toBe(false)
    expect(store.canRecipientRead('pw-t1', 'web', 'pw-t1')).toBe(false)
    store.endCoordination('delegation-1', 'cancelled')
    expect(store.canRecipientRead(a.threadId, 'web', 'pw-t1')).toBe(false)
  })

  it('blocks ordinary tool discovery and publication from a private inquiry', async () => {
    const { db, store } = setup()
    const exchange = ask(store)
    const app = new Hono()
    const caller = {
      projectId: 'pw',
      threadId: exchange.threadId,
      agentId: 'web',
      sourceMessageId: 'active-turn'
    }
    db.prepare(`INSERT INTO messages (id, thread_id, sender_type, sender_agent_id,
        turn_anchor, status, content, created_at) VALUES (?, ?, 'agent', ?, 1, 'streaming', '', 0)`).run(
      caller.sourceMessageId,
      caller.threadId,
      caller.agentId
    )
    app.use('*', async (c, next) => {
      c.set('principal', {
        kind: 'agent_turn',
        grant: { caller, browser: false, permissionMode: 'ask' }
      })
      await next()
    })
    registerChiefActionRoutes(app, { db })
    const post = (route: string, payload: object) =>
      app.request(route, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload)
      })

    const tools = await post('/api/chief/actions/list', {})
    const publication = await post('/api/chief/actions/call', {
      name: 'send_message',
      arguments: { text: 'Private details' }
    })

    expect(await tools.json()).toEqual({ tools: [] })
    expect(await publication.json()).toMatchObject({ isError: true })
    expect(store.readRecord(exchange.coordinationId, 'chief').entries).toHaveLength(1)
  })

  it('builds a chronological cross-project record scoped to chief_only', () => {
    const { store } = setup()
    const a = ask(store)
    const b = ask(store, {
      projectId: 'pd',
      recipientAgentId: 'desk',
      idempotencyKey: 'k3',
      sourceThreadIds: []
    })
    store.claimNext(a.threadId)
    store.recordReply(a.id, 'web', 'fine')
    const record = store.readRecord(a.coordinationId, 'chief')
    expect(record.entries).toHaveLength(3)
    expect(record.entries.every((e) => e.scope === 'chief_only')).toBe(true)
    expect(record.entries.map((e) => e.projectId)).toContain(b.projectId)
    expect(record.entries.find((e) => e.content === 'fine')).toMatchObject({
      senderAgentId: 'web',
      recipientAgentId: CHIEF_AGENT_ID
    })
    expect(() => store.readRecord(a.coordinationId, 'agent' as never)).toThrow(/user and Chief/)
  })
})
