import { CHIEF_AGENT_ID, CHIEF_THREAD_ID } from '@cowoo/shared'
import { Hono } from 'hono'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { CHIEF_STORAGE_PROJECT_ID } from '../chief/chief-identity.js'
import { ProfileLearningLedger } from '../chief/profile-learning-ledger.js'
import { UserProfileStore } from '../chief/user-profile-store.js'
import { CowooDatabase } from '../db/cowoo-database.js'
import { resolveCowooPaths } from '../paths/cowoo-paths.js'
import { registerChiefActionRoutes } from './daemon-chief-action-routes.js'

const roots: string[] = []
afterEach(() => roots.splice(0).forEach((r) => rmSync(r, { recursive: true, force: true })))

function setup(tier: 'owner' | 'collaborator') {
  const root = mkdtempSync(join(tmpdir(), 'cowoo-mcp-profile-'))
  roots.push(root)
  const paths = resolveCowooPaths(root)
  const database = new CowooDatabase(paths.dbFile)
  const db = database.db
  const now = Date.now()
  db.prepare(
    `INSERT INTO messages (id, thread_id, sender_type, content, status, created_at)
     VALUES ('owner-msg', ?, 'user', 'Lead with conclusions', 'done', ?)`
  ).run(CHIEF_THREAD_ID, now)
  db.prepare(
    `INSERT INTO messages (id, thread_id, sender_type, sender_agent_id, content, status, created_at)
     VALUES ('turn', ?, 'agent', ?, '', 'streaming', ?)`
  ).run(CHIEF_THREAD_ID, CHIEF_AGENT_ID, now)
  const profile = new UserProfileStore(paths)
  const caller = {
    projectId: CHIEF_STORAGE_PROJECT_ID,
    threadId: CHIEF_THREAD_ID,
    agentId: CHIEF_AGENT_ID,
    sourceMessageId: 'turn'
  }
  const app = new Hono()
  app.use('*', async (c, next) => {
    c.set('principal', {
      kind: 'agent_turn',
      grant: { caller, browser: false, permissionMode: 'ask' }
    })
    await next()
  })
  registerChiefActionRoutes(app, {
    db,
    profileLedger: new ProfileLearningLedger(paths, profile),
    canUseTurnConversation: () => true,
    getActiveTurnOrigin: () => ({ senderTrustTier: tier }) as never
  })
  const post = async (path: string, body: unknown) =>
    (
      await app.request(path, {
        method: 'POST',
        body: JSON.stringify(body),
        headers: { 'content-type': 'application/json' }
      })
    ).json()
  return { post, caller, profile, db }
}

describe('Chief profile learning over /api/chief/actions', () => {
  it('lists and runs learn/explain/forget for an active owner Chief turn', async () => {
    const { post, profile } = setup('owner')
    const { tools } = await post('/api/chief/actions/list', {})
    expect(tools.map((t: { name: string }) => t.name)).toEqual(
      expect.arrayContaining(['chief_learn_preference', 'chief_forget_preference'])
    )
    const call = async (name: string, args: unknown) => {
      const result = await post('/api/chief/actions/call', { name, arguments: args })
      return { result, data: result.isError ? null : JSON.parse(result.content[0].text) }
    }
    const learned = await call('chief_learn_preference', {
      text: 'Lead with conclusions',
      strength: 'explicit',
      oneOff: false,
      sensitive: false,
      messageIds: ['owner-msg']
    })
    expect(learned.data.status).toBe('recorded')
    expect((await profile.readEffective({ kind: 'chief' }))?.content).toContain(
      'Lead with conclusions'
    )
    const id = learned.data.entry.id
    expect(
      (await call('chief_explain_preference', { preferenceId: id })).data.evidenceRefs
    ).toEqual(['owner-msg'])
    await call('chief_forget_preference', { preferenceId: id })
    expect((await profile.readEffective({ kind: 'chief' }))?.content ?? '').not.toContain(
      'conclusions'
    )
  })

  it('rejects collaborator-origin Chief turns and forged callers', async () => {
    const { post } = setup('collaborator')
    expect(await post('/api/chief/actions/list', {})).toEqual({ tools: [] })
    const denied = await post('/api/chief/actions/call', {
      name: 'chief_learn_preference',
      arguments: {
        text: 'x',
        strength: 'explicit',
        oneOff: false,
        sensitive: false,
        messageIds: ['owner-msg']
      }
    })
    expect(denied.isError).toBe(true)
    const forged = setup('owner')
    expect(
      await forged.post('/api/chief/actions/list', {
        caller: { ...forged.caller, sourceMessageId: 'owner-msg' }
      })
    ).toHaveProperty('error')
  })
})
