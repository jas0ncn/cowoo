import { CreateAgentInputSchema, resolveThreadAgent } from '@cowoo/shared'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { CowooDatabase } from '../../db/cowoo-database.js'
import { ProjectRepository } from '../../db/project-repository.js'
import { updateThreadAgentOptionsRow } from './thread-agent-options-store.js'
import { resolveCowooPaths } from '../../paths/cowoo-paths.js'
import {
  currentAgentPermission,
  currentAgentTurnModel
} from '../../agents/agent-engine-preferences.js'

const tempDirs: string[] = []

afterEach(() => {
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop()
    if (dir) rmSync(dir, { recursive: true, force: true })
  }
})

describe('thread-scoped agent options', () => {
  it('stores model and permission overrides per thread without mutating the agent or other threads', () => {
    const root = mkdtempSync(join(tmpdir(), 'cowoo-thread-overrides-'))
    tempDirs.push(root)
    const paths = resolveCowooPaths(root)
    const db = new CowooDatabase(':memory:')
    const repo = new ProjectRepository(db.db, paths)

    const project = repo.createProject({
      name: 'Demo',
      repoPaths: [],
      defaultWorkspaceMode: 'local'
    })
    const specialist =
      repo.updateAgentConfig(
        repo.createAgent({
          ...CreateAgentInputSchema.parse({
            scope: 'project',
            name: 'Reviewer',
            scopeSummary: 'Reviews PRs',
            engine: 'claude',
            model: 'claude-opus-4-1'
          }),
          projectId: project.id
        }).id,
        { permissionMode: 'ask' }
      ) ?? null
    expect(specialist).not.toBeNull()
    if (!specialist) throw new Error('Expected specialist')
    const threadA = repo.createThread({ projectId: project.id, title: 'Thread A' })
    const threadB = repo.createThread({ projectId: project.id, title: 'Thread B' })

    expect(
      updateThreadAgentOptionsRow(db.db, repo.getThreadById(threadA.id), specialist, {
        agentId: specialist.id,
        model: 'claude-sonnet-4-5',
        permissionMode: 'full-access'
      })
    ).toBe(true)
    const updatedA1 = repo.getThreadById(threadA.id)
    expect(updatedA1?.agentOverrides?.[specialist.id]).toEqual({
      model: 'claude-sonnet-4-5',
      permissionMode: 'full-access'
    })

    // Global agent and Thread B remain untouched.
    expect(repo.getAgentById(specialist.id)?.model).toBe('claude-opus-4-1')
    expect(repo.getAgentById(specialist.id)?.permissionMode).toBe('ask')
    expect(repo.getThreadById(threadB.id)?.agentOverrides).toBeUndefined()
    const draftOptions = {
      [specialist.id]: { model: null, permissionMode: 'full-access' as const }
    }
    const draftThread = repo.createThread({ projectId: project.id, agentOverrides: draftOptions })
    expect(repo.getThreadById(draftThread.id)?.agentOverrides).toEqual(draftOptions)

    const resolvedA = resolveThreadAgent(specialist, updatedA1)
    expect(currentAgentTurnModel({}, resolvedA).model).toBe('claude-sonnet-4-5')
    expect(currentAgentPermission({}, resolvedA)).toBe('full-access')

    // Explicit null overrides an agent's configured model/permission back to engine default.
    updateThreadAgentOptionsRow(db.db, updatedA1, specialist, {
      agentId: specialist.id,
      model: null,
      permissionMode: null
    })
    const updatedA2 = repo.getThreadById(threadA.id)
    const resolvedDefault = resolveThreadAgent(specialist, updatedA2)
    expect(currentAgentTurnModel({}, resolvedDefault).model).toBeNull()
    expect(currentAgentPermission({}, resolvedDefault)).toBe('auto')

    // Setting back to the agent's base values removes the redundant override entry.
    updateThreadAgentOptionsRow(db.db, updatedA2, specialist, {
      agentId: specialist.id,
      model: 'claude-opus-4-1',
      permissionMode: 'ask'
    })
    expect(repo.getThreadById(threadA.id)?.agentOverrides).toBeUndefined()
    db.close()
  })
})
