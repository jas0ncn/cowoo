import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import type { Agent, AgentSkillSummary, Project, Thread } from '@cowoo/shared'
import { AgentMemoryStore } from '../../agents/agent-memory-store.js'
import { resolveCowooPaths } from '../../paths/cowoo-paths.js'
import {
  appendTurnSystemNotes,
  buildAgentSystemContext,
  MEMORY_INDEX_HARD_LINE_CAP,
  MEMORY_INDEX_SOFT_LINE_CAP,
  truncateMemoryIndex
} from './agent-system-context.js'

const tempDirs: string[] = []

afterEach(() => {
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop()
    if (dir) rmSync(dir, { recursive: true, force: true })
  }
})

function createContextFixtures() {
  const root = mkdtempSync(join(tmpdir(), 'cowoo-sys-ctx-'))
  tempDirs.push(root)
  const paths = resolveCowooPaths(root)
  const memoryStore = new AgentMemoryStore(paths)

  const project: Project = {
    id: 'proj-1',
    name: 'Checkout',
    repos: [],
    defaultWorkspaceMode: 'local',
    managerAgentId: 'lead-1',
    createdAt: 1,
    updatedAt: 1
  }
  const lead: Agent = {
    id: 'lead-1',
    scope: 'project',
    projectId: 'proj-1',
    name: 'Lead',
    scopeSummary: 'Coordinates project.',
    engine: 'claude',
    transport: 'claude-sdk',
    model: null,
    config: {},
    createdAt: 1,
    updatedAt: 1
  }
  const specialist: Agent = {
    id: 'fe-1',
    scope: 'project',
    projectId: 'proj-1',
    name: 'FE',
    scopeSummary: 'Owns frontend.',
    engine: 'codex',
    transport: 'codex-app-server',
    model: 'gpt-5.4',
    config: {},
    createdAt: 1,
    updatedAt: 1
  }
  const thread: Thread = {
    id: 'thread-1',
    projectId: 'proj-1',
    title: 'Checkout bug',
    workspaceMode: 'local',
    createdAt: 1,
    updatedAt: 1
  }

  return { memoryStore, project, lead, specialist, thread }
}

describe('agent-system-context', () => {
  it('exports memory index line caps and truncates MEMORY.md above 120 lines', () => {
    expect(MEMORY_INDEX_SOFT_LINE_CAP).toBe(100)
    expect(MEMORY_INDEX_HARD_LINE_CAP).toBe(120)

    const withinCap = Array.from({ length: 120 }, (_, i) => `Line ${i + 1}`).join('\n')
    expect(truncateMemoryIndex(withinCap)).toBe(withinCap)

    const overCap = Array.from({ length: 145 }, (_, i) => `Line ${i + 1}`).join('\n')
    const truncated = truncateMemoryIndex(overCap)
    expect(truncated).toContain('Line 120')
    expect(truncated).not.toContain('Line 121')
    expect(truncated).toContain('cowoo memory topics')
    expect(truncated).toContain('cowoo memory read <topic>')
  })

  it('keeps IDENTITY.md but no longer injects the static MEMORY.md index', async () => {
    const { memoryStore, project, lead, specialist, thread } = createContextFixtures()
    const longMemory = Array.from({ length: 135 }, (_, i) => `- Fact ${i + 1}`).join('\n')
    await memoryStore.writeMemoryIndex(specialist, longMemory)
    await memoryStore.writeIdentity(specialist, 'Owns checkout rendering.')

    const context = await buildAgentSystemContext(
      memoryStore,
      project,
      specialist,
      [lead, specialist],
      { cwd: '/tmp/ws', mounts: [], mode: 'local' },
      thread
    )

    expect(context).toContain('Role Identity:\nOwns checkout rendering.')
    expect(context).not.toContain('Memory Index (MEMORY.md)')
    expect(context).not.toContain('- Fact 1')
    expect(context).not.toContain('- Fact 121')
    expect(context).not.toContain('DOMAIN_MAP')
  })

  it('injects compact personal skills index without full skill bodies', async () => {
    const { memoryStore, project, lead, specialist, thread } = createContextFixtures()
    const skills: AgentSkillSummary[] = [
      {
        slug: 'order-smoke-test',
        name: 'Order Smoke Test',
        description: 'Run checkout verification across order-svc and shop-fe.',
        triggers: {
          keywords: ['checkout'],
          paths: ['order-svc/src/checkout/**']
        }
      }
    ]

    const context = await buildAgentSystemContext(
      memoryStore,
      project,
      specialist,
      [lead, specialist],
      { cwd: '/tmp/ws', mounts: [], mode: 'local' },
      thread,
      {
        agentSkills: skills
      }
    )

    expect(context).toContain('Your Personal Cowoo Skills')
    expect(context).toContain('cowoo skill read')
    expect(context).toContain('do NOT use engine-native `Skill` tools')
    expect(context).toContain(
      '- order-smoke-test: Run checkout verification across order-svc and shop-fe. [triggers: keywords: checkout; paths: order-svc/src/checkout/**]'
    )
    expect(context).not.toContain('DOMAIN_MAP')
  })

  it('appends lightweight matchedSkillSlugs hints in appendTurnSystemNotes', () => {
    const prompt = appendTurnSystemNotes('Fix the checkout bug', {
      agentName: 'FE',
      matchedSkillSlugs: ['order-smoke-test', 'order-smoke-test', 'sqlite-migrations']
    })

    expect(prompt).toContain('Fix the checkout bug')
    expect(prompt).toContain('cowoo skill read order-smoke-test')
    expect(prompt).toContain('cowoo skill read sqlite-migrations')
  })

  it('includes internal discussion tool guidance in task threads and omits it in direct chats', async () => {
    const { memoryStore, project, lead, specialist, thread } = createContextFixtures()
    const taskContext = await buildAgentSystemContext(
      memoryStore,
      project,
      specialist,
      [lead, specialist],
      { cwd: '/tmp/ws', mounts: [], mode: 'local' },
      thread
    )
    expect(taskContext).toContain('cowoo discussion start')
    expect(taskContext).toContain('cowoo discussion send')
    expect(taskContext).toContain('cowoo discussion read')
    expect(taskContext).toContain('cowoo discussion close')

    const directContext = await buildAgentSystemContext(
      memoryStore,
      project,
      specialist,
      [lead, specialist],
      { cwd: '/tmp/ws', mounts: [], mode: 'local' },
      { ...thread, directAgentId: specialist.id }
    )
    expect(directContext).not.toContain('cowoo discussion')
  })

  it('injects local-mode subdirectory thread guidance only when defaultWorkspaceMode is local and repos exist', async () => {
    const { memoryStore, project, lead, specialist, thread } = createContextFixtures()
    const localWithRepo = {
      ...project,
      defaultWorkspaceMode: 'local' as const,
      repos: [{ name: 'cowoo', path: '/tmp/cowoo', isGit: true }]
    }
    const localCtx = await buildAgentSystemContext(
      memoryStore,
      localWithRepo,
      specialist,
      [lead, specialist],
      { cwd: '/tmp/ws', mounts: [{ name: 'cowoo', path: '/tmp/cowoo' }], mode: 'local' },
      thread
    )
    expect(localCtx).toContain('cowoo thread create')
    expect(localCtx).toContain('--subdir')
    expect(localCtx).toContain('--create-subdir')
    expect(localCtx).toContain('cowoo project subdirs')

    const worktreeCtx = await buildAgentSystemContext(
      memoryStore,
      { ...localWithRepo, defaultWorkspaceMode: 'worktree' },
      specialist,
      [lead, specialist],
      { cwd: '/tmp/ws', mounts: [], mode: 'worktree' },
      { ...thread, workspaceMode: 'worktree' }
    )
    expect(worktreeCtx).toContain('cowoo thread create')
    expect(worktreeCtx).not.toContain('--subdir')
    expect(worktreeCtx).not.toContain('cowoo project subdirs')

    const noRepoCtx = await buildAgentSystemContext(
      memoryStore,
      { ...project, defaultWorkspaceMode: 'local', repos: [] },
      specialist,
      [lead, specialist],
      { cwd: '/tmp/ws', mounts: [], mode: 'local' },
      thread
    )
    expect(noRepoCtx).not.toContain('--subdir')
    expect(noRepoCtx).not.toContain('cowoo project subdirs')
  })

  it('guides every project agent to address the owner by name when provided', async () => {
    const { memoryStore, project, lead, specialist, thread } = createContextFixtures()
    const context = await buildAgentSystemContext(
      memoryStore,
      project,
      specialist,
      [lead, specialist],
      { cwd: '/tmp/ws', mounts: [], mode: 'local' },
      thread
    )
    expect(context).toContain('address the user by that name when it fits naturally')
    expect(context).toContain('if no name is provided, do not guess one')
  })

  it('distinguishes skipping send_message from returning an empty native completion', async () => {
    const { memoryStore, project, lead, specialist, thread } = createContextFixtures()
    for (const targetThread of [thread, { ...thread, directAgentId: specialist.id }]) {
      const context = await buildAgentSystemContext(
        memoryStore,
        project,
        specialist,
        [lead, specialist],
        { cwd: '/tmp/ws', mounts: [], mode: 'local' },
        targetThread
      )

      expect(context).not.toContain('finish silently')
      expect(context).toContain('skip send_message')
      expect(context).toContain('brief non-empty native closing response')
      expect(context).toContain('instead of an empty completion')
    }
  })
})

it('only gives the active local task lead a scoped escalation path', async () => {
  const { memoryStore, project, lead, specialist, thread } = createContextFixtures()
  const run = (agent: Agent, localLeadTurn: boolean, direct = false) =>
    buildAgentSystemContext(
      memoryStore,
      project,
      agent,
      [lead, specialist],
      { cwd: '/', mounts: [], mode: 'local' },
      direct ? { ...thread, directAgentId: agent.id } : thread,
      { localLeadTurn }
    )
  expect(await run(lead, true)).toContain('cowoo-thread:proj-1/thread-1')
  for (const prompt of await Promise.all([
    run(lead, false),
    run(lead, true, true),
    run(specialist, true)
  ]))
    expect(prompt).not.toContain('cowoo woo report')
})
