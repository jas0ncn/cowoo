import { mkdirSync, mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { CowooDatabase } from '../db/cowoo-database.js'
import { ProjectRepository } from '../db/project-repository.js'
import { AgentMemoryStore } from '../agents/agent-memory-store.js'
import {
  createUserMessage,
  insertMessageRow,
  listThreadMessagesFromDb
} from '../chat/messages/thread-message-store.js'
import { resolveCowooPaths } from '../paths/cowoo-paths.js'
import { ConnectorRepository } from './connector-repository.js'

const tempDirs: string[] = []

afterEach(() => {
  for (const dir of tempDirs.splice(0)) rmSync(dir, { recursive: true, force: true })
})

describe('connector SQLite migration v35', () => {
  it('creates all 6 connector tables, origin_json on messages, partial unique indexes, and cascades on delete', () => {
    const dir = mkdtempSync(join(tmpdir(), 'cowoo-v35-'))
    tempDirs.push(dir)
    const repoPath = join(dir, 'repo')
    mkdirSync(repoPath)
    const paths = resolveCowooPaths(join(dir, 'data'))
    const database = new CowooDatabase(paths.dbFile)
    const memoryStore = new AgentMemoryStore(paths)
    const projectRepo = new ProjectRepository(database.db, paths, memoryStore)
    const connectorRepo = new ConnectorRepository(database.db)

    const migration = database.db
      .prepare('SELECT version FROM schema_migrations WHERE version = 35')
      .get() as { version: number } | undefined
    expect(migration?.version).toBe(35)

    const { project, manager: managerAgent } = projectRepo.createProjectWithManager(
      { name: 'demo', repoPaths: [repoPath], defaultWorkspaceMode: 'local' },
      'claude'
    )
    const thread = projectRepo.createThread({
      projectId: project.id,
      title: 'Test thread',
      workspaceMode: 'local'
    })

    // Verify messages.origin_json round-trip.
    const msg = createUserMessage(
      thread.id,
      managerAgent.id,
      'hello from feishu',
      Date.now(),
      [],
      [],
      [managerAgent.id],
      {
        provider: 'feishu',
        externalMessageId: 'om_1',
        externalChatId: 'oc_1'
      }
    )
    insertMessageRow(database.db, msg)
    const loaded = listThreadMessagesFromDb(database.db, thread.id)
    expect(loaded[0]?.origin).toEqual({
      provider: 'feishu',
      externalMessageId: 'om_1',
      externalChatId: 'oc_1'
    })

    // Create global bot & verify partial unique index enforces single global bot per provider.
    const globalBot = connectorRepo.upsertBot({
      provider: 'feishu',
      scope: 'global',
      agentId: null,
      defaultProjectId: null,
      externalAppId: 'cli_global_1',
      botName: 'Cowoo Default',
      botOpenId: 'ou_global_1',
      domain: 'feishu',
      secretCiphertext: 'v1:encrypted',
      secretHint: '••••1111',
      status: 'connected',
      enabled: true,
      lastError: null,
      missingRequiredScopes: [],
      missingOptionalScopes: []
    })

    expect(() =>
      database.db
        .prepare(
          `INSERT INTO connector_bots
            (id, provider, scope, external_app_id, secret_ciphertext, created_at, updated_at)
           VALUES ('dup-global', 'feishu', 'global', 'cli_global_2', 'v1:x', 1, 1)`
        )
        .run()
    ).toThrow()

    // Create project binding + thread link and verify cascade deletion when project is deleted.
    connectorRepo.createBinding({
      provider: 'feishu',
      scope: 'project',
      projectId: project.id,
      threadId: null,
      externalChatId: 'oc_proj_1',
      chatMode: 'thread',
      groupName: '[Cowoo] demo',
      creatingBotId: globalBot.id,
      warning: null
    })
    connectorRepo.upsertThreadLink({
      provider: 'feishu',
      externalChatId: 'oc_proj_1',
      externalThreadKey: 'omt_1',
      threadId: thread.id,
      rootMessageId: 'om_root_1',
      lastAddressedAgentId: managerAgent.id
    })

    database.db.prepare('DELETE FROM projects WHERE id = ?').run(project.id)
    expect(connectorRepo.getProjectBinding('feishu', project.id)).toBeNull()
    expect(connectorRepo.getThreadLinkByThreadId('feishu', thread.id)).toBeNull()

    database.close()
  })
})
