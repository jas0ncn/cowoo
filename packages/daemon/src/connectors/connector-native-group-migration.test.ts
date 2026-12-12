import { once } from 'node:events'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { WebSocket } from 'ws'
import { expect, it } from 'vitest'
import { AgentGrowthStore } from '../agents/agent-growth-store.js'
import { createUserMessage, insertMessageRow } from '../chat/messages/thread-message-store.js'
import { CowooInternalSessionProvider } from '../chat/session-history/cowoo-internal-session-provider.js'
import { listDirectThreadSummaries } from '../chat/threads/direct-thread-summary-store.js'
import { listThreadStatusSummaries } from '../chat/threads/thread-status-summary-store.js'
import { listMyWork, listProjectWork } from '../coordinator/work/agent-work-ledger.js'
import { CowooDatabase } from '../db/cowoo-database.js'
import { migrateConnectorNativeGroups } from '../db/migrate-connector-native-groups.js'
import { ProjectRepository } from '../db/project-repository.js'
import { startDaemonServer } from '../server/daemon-http-server.js'
import { ConnectorRepository } from './connector-repository.js'

it('migrates native sessions idempotently and excludes them from Desktop reads and broadcasts', async () => {
  const home = await mkdtemp(join(tmpdir(), 'cowoo-native-visibility-'))
  const daemon = await startDaemonServer({ cowooHome: home })
  const database = new CowooDatabase(daemon.paths.dbFile)
  const { db } = database
  const ws = new WebSocket(`ws://${daemon.host}:${daemon.port}/ws?token=${daemon.token}`)
  try {
    await once(ws, 'open')
    const projects = new ProjectRepository(db, daemon.paths)
    const connector = new ConnectorRepository(db)
    const { project, manager } = projects.createProjectWithManager(
      {
        name: 'Native visibility',
        repoPaths: [],
        defaultWorkspaceMode: 'local'
      },
      'claude'
    )
    const bot = connector.upsertBot({
      provider: 'feishu',
      scope: 'agent',
      agentId: manager.id,
      defaultProjectId: null,
      externalAppId: 'cli_agent',
      botOpenId: 'ou_bot',
      botName: 'Agent',
      domain: 'feishu',
      secretCiphertext: 'fake',
      secretHint: '',
      status: 'connected',
      enabled: true,
      lastError: null,
      missingRequiredScopes: [],
      missingOptionalScopes: []
    })
    const visible = projects.getOrCreateDirectThread(project.id, manager.id)!
    const now = Date.now()
    const hiddenId = connector.native.resolveSession(
      {
        provider: 'feishu',
        receivingBotId: bot.id,
        messageId: 'om_native',
        chatId: 'oc_group',
        chatType: 'group',
        senderType: 'user',
        text: 'Native group turn',
        rawText: 'Native group turn',
        mentions: [],
        attachments: [],
        createTimeMs: now
      },
      project.id,
      manager.id,
      now,
      'owner'
    )
    migrateConnectorNativeGroups(db)
    migrateConnectorNativeGroups(db)
    expect(
      db.prepare('SELECT COUNT(*) AS n FROM schema_migrations WHERE version = 41').get()?.n
    ).toBe(1)
    const hidden = projects.getThreadById(hiddenId)!
    expect(hidden.directAgentId).toBeUndefined()
    const nativeMessage = createUserMessage(hiddenId, manager.id, 'Hidden text', now)
    for (const message of [
      nativeMessage,
      createUserMessage(visible.id, manager.id, 'Visible text', now)
    ]) {
      insertMessageRow(db, message)
    }
    const sessions = new CowooInternalSessionProvider(db)
    const workOptions = { includeArchived: true, limit: 10 }
    const caller = { projectId: project.id, agentId: manager.id }
    const growth = new AgentGrowthStore(db, daemon.paths)
    for (const threadId of [hiddenId, visible.id]) {
      growth.recordDistillationSignal({
        threadId,
        agentId: manager.id,
        reason: 'test',
        activityAt: now - 600_000
      })
    }

    expect(projects.listProjectThreads(project.id).map(({ id }) => id)).toContain(visible.id)
    for (const projection of [
      projects.listProjectThreads(project.id),
      listThreadStatusSummaries(db),
      listDirectThreadSummaries(db),
      sessions.listSummaries(),
      listMyWork(db, caller, workOptions),
      listProjectWork(db, caller, workOptions),
      growth.listDueDistillationStates(now)
    ])
      expect(JSON.stringify(projection)).not.toContain(hiddenId)
    expect(sessions.readTranscript(hiddenId)).toBeNull()
    expect(growth.listDueDistillationStates(now).map(({ threadId }) => threadId)).toEqual([
      visible.id
    ])

    const response = await fetch(
      `http://${daemon.host}:${daemon.port}/api/threads/${hiddenId}/messages`,
      {
        headers: { authorization: `Bearer ${daemon.token}` }
      }
    )
    expect(response.status).toBe(404)

    const received: string[] = []
    ws.on('message', (data) => received.push(data.toString()))
    daemon.broadcast({ kind: 'thread_updated', thread: hidden })
    daemon.broadcast({ kind: 'thread_status_changed', threadId: hiddenId, status: 'running' })
    daemon.broadcast({ kind: 'message_created', message: nativeMessage })
    daemon.broadcast({ kind: 'thread_updated', thread: visible })
    await once(ws, 'message')
    expect(received).toHaveLength(1)
    expect(received[0]).toContain(visible.id)

    connector.deleteBot(bot.id)
    expect(projects.getThreadById(hiddenId)).toBeNull()
    expect(projects.getThreadById(visible.id)).not.toBeNull()
  } finally {
    ws.terminate()
    database.close()
    await daemon.close()
    await rm(home, { recursive: true, force: true })
  }
})
