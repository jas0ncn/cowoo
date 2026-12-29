import { mentionToken, WOO_AGENT_ID, WOO_THREAD_ID } from '@cowoo/shared'
import { Hono } from 'hono'
import { mkdirSync, mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { expect, it } from 'vitest'
import { AgentMemoryStore } from '../agents/agent-memory-store.js'
import {
  createStreamingAgentMessage,
  createUserMessage,
  insertMessageRow
} from '../chat/messages/thread-message-store.js'
import { SessionIndexService } from '../chat/session-history/session-index-service.js'
import { SessionContextService } from '../chat/session-history/session-context-loader.js'
import { CowooDatabase } from '../db/cowoo-database.js'
import { ProjectRepository } from '../db/project-repository.js'
import { resolveCowooPaths } from '../paths/cowoo-paths.js'
import { ExternalSessionSettingsStore } from '../settings/external-session-settings-store.js'
import { WOO_STORAGE_PROJECT_ID } from '../woo/woo-identity.js'
import { registerAgentCapabilityRoutes } from './daemon-agent-capability-routes.js'
import { registerHiddenThreadGuard, setupCliPolicyAndContext } from './daemon-cli-context-routes.js'

it('limits long session reads and searches to explicit references in local Woo owner turns', async () => {
  const root = mkdtempSync(join(tmpdir(), 'woo-context-'))
  const paths = resolveCowooPaths(join(root, '.cowoo'))
  const database = new CowooDatabase(paths.dbFile)
  const db = database.db
  const memoryStore = new AgentMemoryStore(paths)
  const repository = new ProjectRepository(db, paths, memoryStore)
  const settingsStore = new ExternalSessionSettingsStore(paths)
  const index = new SessionIndexService({
    db,
    paths,
    repository,
    settingsStore,
    externalProviders: []
  })
  const sessionContextService = new SessionContextService(db, index, settingsStore)
  try {
    await settingsStore.update({ accessPolicy: 'project_search' })
    const repo = join(root, 'repo')
    mkdirSync(repo)
    const project = repository.createProject({
      name: 'Demo',
      repoPaths: [repo],
      defaultWorkspaceMode: 'local'
    })
    const thread = repository.createThread({ projectId: project.id, title: 'Design' })
    const agent = repository.listProjectAgents(project.id)[0]!
    for (let i = 0; i < 205; i++) {
      insertMessageRow(
        db,
        createUserMessage(thread.id, agent.id, i ? 'Later revision' : 'Original decision', i + 1)
      )
    }
    const path = 'cowoo:' + thread.id
    const content = mentionToken({ kind: 'session', path, name: thread.title })
    const request = createUserMessage(WOO_THREAD_ID, WOO_AGENT_ID, content)
    const response = createStreamingAgentMessage(WOO_THREAD_ID, WOO_AGENT_ID)
    insertMessageRow(db, request)
    insertMessageRow(db, response)
    db.prepare(
      "INSERT INTO woo_turns (id,request_message_id,response_message_id,state) VALUES ('run',?,?,'running')"
    ).run(request.id, response.id)
    const caller = {
      projectId: WOO_STORAGE_PROJECT_ID,
      threadId: WOO_THREAD_ID,
      agentId: WOO_AGENT_ID,
      sourceMessageId: response.id
    }
    const app = new Hono()
    app.use('*', async (c, next) => {
      c.set('principal', {
        kind: 'agent_turn',
        grant: { caller, browser: false, permissionMode: 'ask' }
      })
      await next()
    })
    setupCliPolicyAndContext(app, { db, sessionContextService })
    registerHiddenThreadGuard(app, db)
    registerAgentCapabilityRoutes(app, {
      db,
      paths,
      repository,
      memoryStore,
      sessionContextService,
      broadcast: () => {}
    })
    const base = '/api/threads/current/session-context'
    const read = () => app.request(base + '?mode=range&startTurn=1&limit=1&sessionRef=' + path)
    expect((await read()).status).toBe(403)
    expect(await sessionContextService.buildPromptContextForMessage(WOO_THREAD_ID, content)).toBe(
      ''
    )
    await sessionContextService.validateAndRecordThreadReferences(WOO_THREAD_ID, content)
    const prompt = await sessionContextService.buildPromptContextForMessage(WOO_THREAD_ID, content)
    expect(prompt).toContain('mode="summary"')
    expect(prompt).not.toContain('Original decision')
    expect(await (await read()).text()).toContain('Original decision')
    expect(
      await (await app.request(base + '/search?query=Original&sessionRef=' + path)).text()
    ).toContain('Original decision')
    expect(await (await app.request(base + '?sessionRef=cowoo:other')).text()).toContain(
      'Access denied'
    )
    db.prepare("UPDATE messages SET origin_json='{}' WHERE id=?").run(request.id)
    expect((await read()).status).toBe(403)
    db.prepare('UPDATE messages SET origin_json=NULL WHERE id=?').run(request.id)
    db.prepare('UPDATE woo_turns SET source_message_id=?').run(request.id)
    expect((await read()).status).toBe(403)
  } finally {
    await index.close()
    database.close()
    rmSync(root, { recursive: true, force: true })
  }
})
