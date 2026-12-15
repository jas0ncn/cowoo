import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import {
  CreateProjectResultSchema,
  DirectThreadSummariesResponseSchema,
  MessageSchema
} from '@cowoo/shared'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { EngineSettingsStore } from '../settings/engine-settings-store.js'
import { ClaudeSdkAdapter } from '@cowoo/agent-engine'
import { startDaemonServer } from './daemon-http-server.js'
import { readDaemonRuntimeFile } from './daemon-runtime-file.js'

const tempDirs: string[] = []

afterEach(() => {
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop()
    if (dir) {
      rmSync(dir, { recursive: true, force: true })
    }
  }
})

it('keeps the development and default daemon connection files separate in one data directory', async () => {
  const home = mkdtempSync(join(tmpdir(), 'cowoo-daemon-runtime-'))
  tempDirs.push(home)
  const defaultFile = join(home, 'daemon.json')
  const developmentFile = join(home, 'daemon-dev.json')
  // Clear any host-exported runtime path so the default file stays under `home`.
  vi.stubEnv('COWOO_DAEMON_RUNTIME_FILE', '')
  delete process.env.COWOO_DAEMON_RUNTIME_FILE
  const daemon = await startDaemonServer({ cowooHome: home })

  vi.stubEnv('COWOO_DAEMON_RUNTIME_FILE', developmentFile)
  try {
    const developmentDaemon = await startDaemonServer({ cowooHome: home })
    try {
      expect(developmentDaemon.paths.dbFile).toBe(daemon.paths.dbFile)
      expect(readDaemonRuntimeFile(defaultFile)?.port).toBe(daemon.port)
      expect(readDaemonRuntimeFile(developmentFile)?.port).toBe(developmentDaemon.port)
    } finally {
      await developmentDaemon.close()
    }

    expect(existsSync(developmentFile)).toBe(false)
    expect(readDaemonRuntimeFile(defaultFile)?.port).toBe(daemon.port)
  } finally {
    vi.unstubAllEnvs()
    await daemon.close()
  }
})

it('registers custom engines and requires an agent assignment for automations', async () => {
  const home = mkdtempSync(join(tmpdir(), 'cowoo-custom-engines-'))
  tempDirs.push(home)
  const daemon = await startDaemonServer({ cowooHome: home })
  const post = (path: string, body: unknown) =>
    fetch(`http://${daemon.host}:${daemon.port}${path}`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${daemon.token}`, 'Content-Type': 'application/json' },
      body: JSON.stringify(body)
    })
  try {
    const first = {
      name: 'First CLI',
      executableOverride: process.execPath,
      extraArgs: '--profile first',
      env: { PROFILE: 'first' }
    }
    const second = {
      name: 'Second CLI',
      executableOverride: join(home, 'missing-cli'),
      extraArgs: '--stdio'
    }
    expect((await post('/api/settings/engines', first)).status).toBe(201)
    const response = await post('/api/settings/engines', second)
    expect(response.status).toBe(201)
    const { engines, settings } = await response.json()
    expect(engines).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ engine: 'custom:First CLI', available: true, transport: 'acp' }),
        expect.objectContaining({ engine: 'custom:Second CLI', available: false, transport: 'acp' })
      ])
    )
    expect((await post('/api/settings/engines', { ...second, name: first.name })).status).toBe(409)
    const ids = (list: { engine: string; available: boolean }[]) =>
      list.filter((p) => p.available && settings[p.engine].enabled).map((p) => p.engine)
    const order = ['custom:First CLI', ...ids(engines).filter((id) => id !== 'custom:First CLI')]
    const change = (path: string, method: string, body: unknown) =>
      fetch(`http://${daemon.host}:${daemon.port}/api/settings/engines/${path}`, {
        method,
        headers: { Authorization: `Bearer ${daemon.token}`, 'Content-Type': 'application/json' },
        body: JSON.stringify(body)
      })
    expect((await change('order', 'PUT', { order: [...order, 'custom:Second CLI'] })).status).toBe(
      400
    )
    const sorted = await change('order', 'PUT', { order })
    expect(ids((await sorted.json()).engines)).toEqual(order)
    await change('custom:First CLI', 'PATCH', { enabled: false })
    expect((await change('order', 'PUT', { order })).status).toBe(400)
    const enabled = await change('custom:First CLI', 'PATCH', { enabled: true })
    const expected = [...order.slice(1), 'custom:First CLI']
    expect(ids((await enabled.json()).engines)).toEqual(expected)
    const reloaded = new EngineSettingsStore(daemon.paths)
    expect(Object.keys(reloaded.getAll()).slice(0, expected.length)).toEqual(expected)
    expect(reloaded.get('custom:First CLI')).toMatchObject({
      executableOverride: first.executableOverride,
      extraArgs: first.extraArgs,
      env: first.env
    })
    expect(reloaded.get('custom:Second CLI')).toMatchObject({
      executableOverride: second.executableOverride,
      extraArgs: second.extraArgs,
      env: {}
    })
    const project = await post('/api/projects', {
      name: 'Profiles',
      repoPaths: [],
      defaultWorkspaceMode: 'local'
    })
    const {
      project: { id }
    } = await project.json()
    const agent = await post(`/api/projects/${id}/agents`, {
      name: 'Worker',
      engine: 'custom:First CLI'
    })
    const { agent: worker } = await agent.json()
    expect(worker).toMatchObject({ engine: 'custom:First CLI', transport: 'acp' })
    const task = {
      name: 'Review',
      prompt: 'Review',
      schedule: '0 9 * * *',
      enabled: false
    }
    expect((await post('/api/automations', { ...task, projectId: id })).status).toBe(400)
    expect(
      (await post('/api/automations', { ...task, projectId: id, engine: 'custom:Second CLI' }))
        .status
    ).toBe(400)
    const automation = await post('/api/automations', {
      ...task,
      projectId: id,
      agentId: worker.id
    })
    expect(automation.status).toBe(201)
    expect(await automation.json()).toMatchObject({
      automation: { projectId: id, agentId: worker.id }
    })
  } finally {
    await daemon.close()
  }
}, 30000)

it('starts Lead familiarization only after confirmation and only once for a project with content', async () => {
  const fixture = mkdtempSync(join(tmpdir(), 'cowoo-project-onboarding-'))
  tempDirs.push(fixture)
  const home = join(fixture, 'cowoo')
  mkdirSync(home)
  writeFileSync(
    join(home, 'engine-settings.json'),
    JSON.stringify({ claude: { executableOverride: process.execPath } })
  )
  const repoPath = join(fixture, 'linked')
  const secondRepoPath = join(fixture, 'second')
  mkdirSync(join(repoPath, '.git'), { recursive: true })
  mkdirSync(join(secondRepoPath, '.git'), { recursive: true })
  const runTurn = vi
    .spyOn(ClaudeSdkAdapter.prototype, 'runTurn')
    .mockImplementation(async function* (input) {
      const env = input.mcpServers?.find((server) => server.name === 'cowoo')?.env
      if (!env) throw new Error('Cowoo MCP server missing')
      const response = await fetch(`${env.COWOO_DAEMON_URL}/api/mcp/call`, {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${env.COWOO_DAEMON_TOKEN}`,
          'Content-Type': 'application/json'
        },
        body: JSON.stringify({
          caller: {
            projectId: env.COWOO_PROJECT_ID,
            threadId: env.COWOO_THREAD_ID,
            agentId: env.COWOO_AGENT_ID,
            sourceMessageId: env.COWOO_MESSAGE_ID
          },
          name: 'send_message',
          arguments: { text: 'I found the project README.' },
          invocationId: 'lead-familiarization'
        })
      })
      expect(await response.json()).toMatchObject({
        content: [{ text: expect.stringContaining('message_id') }]
      })
      yield { type: 'message_delta', text: 'Unpublished native final.' }
    })
  const daemon = await startDaemonServer({ cowooHome: home })

  try {
    const request = (path: string, body?: unknown) =>
      fetch(`http://${daemon.host}:${daemon.port}${path}`, {
        method: body ? 'POST' : 'GET',
        headers: { Authorization: `Bearer ${daemon.token}`, 'Content-Type': 'application/json' },
        ...(body ? { body: JSON.stringify(body) } : {})
      })
    const createProject = async (name: string, repoPaths: string[]) => {
      const response = await request('/api/projects', {
        name,
        repoPaths,
        defaultWorkspaceMode: 'worktree'
      })
      expect(response.status).toBe(201)
      return CreateProjectResultSchema.parse(await response.json())
    }
    const messages = async (threadId: string) => {
      const response = await request(`/api/threads/${threadId}/messages`)
      return MessageSchema.array().parse((await response.json()).messages)
    }

    const startReview = (projectId: string) =>
      request(`/api/projects/${projectId}/lead/familiarization`, { language: 'zh-CN' })
    const empty = await createProject('Empty', [])
    expect(empty.hasContent).toBe(false)
    expect(empty.manager).toMatchObject({
      name: 'Lead',
      projectId: empty.project.id,
      scope: 'builtin',
      config: {
        avatar: {
          shape: 'dome',
          tone: expect.any(Number)
        }
      }
    })
    expect(empty.thread.directAgentId).toBe(empty.manager.id)
    expect(empty.thread.workspaceMode).toBe('local')
    expect(await messages(empty.thread.id)).toMatchObject([
      {
        senderType: 'agent',
        senderAgentId: empty.manager.id,
        content: expect.stringContaining('What would you like to do first?')
      }
    ])
    const identity = readFileSync(
      join(daemon.paths.projectsDir, empty.project.id, 'agents', empty.manager.id, 'IDENTITY.md'),
      'utf8'
    )
    expect(identity).toContain('Cowoo project "Empty"')
    expect(identity).toContain('create_agent')

    const gitOnly = await createProject('Fresh Git repository', [repoPath])
    expect(gitOnly.hasContent).toBe(false)
    expect((await startReview(gitOnly.project.id)).status).toBe(200)
    expect(await messages(gitOnly.thread.id)).toHaveLength(1)
    expect(runTurn).not.toHaveBeenCalled()

    writeFileSync(join(repoPath, 'README.md'), '# Existing project')
    const existing = await createProject('Existing', [repoPath, secondRepoPath])
    const duplicate = await request('/api/projects', {
      name: 'existing',
      repoPaths: [secondRepoPath, repoPath],
      defaultWorkspaceMode: 'worktree'
    })
    expect(duplicate.status).toBe(409)
    expect((await (await request('/api/projects')).json()).projects).toHaveLength(3)
    expect(existing.hasContent).toBe(true)
    expect(await messages(existing.thread.id)).toHaveLength(1)
    expect(runTurn).not.toHaveBeenCalled()
    const confirmations = await Promise.all([
      startReview(existing.project.id),
      startReview(existing.project.id)
    ])
    expect(confirmations.map((response) => response.status)).toEqual([200, 200])
    await vi.waitFor(() => expect(runTurn).toHaveBeenCalledTimes(1))
    expect(runTurn).toHaveBeenCalledExactlyOnceWith(
      expect.objectContaining({
        cwd: join(daemon.paths.projectsDir, existing.project.id, 'workspace-0'),
        prompt: expect.stringContaining('Use read-only operations on project files'),
        systemContext: expect.stringContaining(
          'Leave implementation and testing to specialist agents'
        )
      })
    )
    const { prompt, systemContext } = runTurn.mock.calls[0]![0]
    expect(prompt).toContain(
      'Ask whether the user wants you to create these agents now or adjust the plan first'
    )
    expect(prompt).toContain('locale zh-CN')
    expect(systemContext).toContain('Cowoo project "Existing"')
    await vi.waitFor(async () =>
      expect(await messages(existing.thread.id)).toMatchObject([
        {
          senderType: 'agent',
          content: expect.stringContaining('your project lead'),
          status: 'done'
        },
        { senderType: 'agent', content: '', status: 'done', turnAnchor: true },
        {
          senderType: 'agent',
          content: 'I found the project README.',
          status: 'done',
          turnId: expect.any(String)
        }
      ])
    )
  } finally {
    runTurn.mockRestore()
    await daemon.close()
  }
})

describe('daemon HTTP auth and loopback CORS', () => {
  it('allows loopback CORS preflight while enforcing Bearer auth and blocking external origins', async () => {
    const home = mkdtempSync(join(tmpdir(), 'cowoo-http-test-'))
    tempDirs.push(home)
    const daemon = await startDaemonServer({ cowooHome: home })

    try {
      const baseUrl = `http://${daemon.host}:${daemon.port}`

      const preflight = await fetch(`${baseUrl}/api/projects`, {
        method: 'OPTIONS',
        headers: {
          Origin: 'http://localhost:5173',
          'Access-Control-Request-Method': 'GET',
          'Access-Control-Request-Headers': 'authorization,content-type'
        }
      })
      expect(preflight.status).toBe(204)
      expect(preflight.headers.get('access-control-allow-origin')).toBe('http://localhost:5173')

      const evilPreflight = await fetch(`${baseUrl}/api/projects`, {
        method: 'OPTIONS',
        headers: {
          Origin: 'https://evil.example.com',
          'Access-Control-Request-Method': 'GET'
        }
      })
      expect(evilPreflight.headers.get('access-control-allow-origin')).toBeNull()

      const unauth = await fetch(`${baseUrl}/api/projects`, {
        headers: { Origin: 'http://localhost:5173' }
      })
      expect(unauth.status).toBe(401)

      const authed = await fetch(`${baseUrl}/api/projects`, {
        headers: {
          Origin: 'http://localhost:5173',
          Authorization: `Bearer ${daemon.token}`
        }
      })
      expect(authed.status).toBe(200)
      expect(authed.headers.get('access-control-allow-origin')).toBe('http://localhost:5173')
    } finally {
      await daemon.close()
    }
  })

  it('enforces auth and query validation on GET /api/direct-threads/summary', async () => {
    const home = mkdtempSync(join(tmpdir(), 'cowoo-dm-summary-http-'))
    tempDirs.push(home)
    const daemon = await startDaemonServer({ cowooHome: home })

    try {
      const baseUrl = `http://${daemon.host}:${daemon.port}`
      const authHeaders = {
        Authorization: `Bearer ${daemon.token}`,
        'Content-Type': 'application/json'
      }

      expect((await fetch(`${baseUrl}/api/direct-threads/summary`)).status).toBe(401)
      expect(
        (await fetch(`${baseUrl}/api/direct-threads/summary?since=abc`, { headers: authHeaders }))
          .status
      ).toBe(400)
      expect(
        (await fetch(`${baseUrl}/api/direct-threads/summary?since=-1`, { headers: authHeaders }))
          .status
      ).toBe(400)
      expect(
        (await fetch(`${baseUrl}/api/direct-threads/summary?since=1.5`, { headers: authHeaders }))
          .status
      ).toBe(400)
      expect(
        (await fetch(`${baseUrl}/api/direct-threads/summary?since=`, { headers: authHeaders }))
          .status
      ).toBe(400)

      const created = CreateProjectResultSchema.parse(
        await (
          await fetch(`${baseUrl}/api/projects`, {
            method: 'POST',
            headers: authHeaders,
            body: JSON.stringify({
              name: 'SummaryProject',
              repoPaths: [],
              defaultWorkspaceMode: 'local'
            })
          })
        ).json()
      )

      const okRes = await fetch(`${baseUrl}/api/direct-threads/summary?since=0`, {
        headers: authHeaders
      })
      expect(okRes.status).toBe(200)
      const payload = DirectThreadSummariesResponseSchema.parse(await okRes.json())
      expect(payload.summaries).toEqual([
        {
          threadId: created.thread.id,
          projectId: created.project.id,
          agentId: created.manager.id,
          status: 'idle',
          recentCompletions: []
        }
      ])
    } finally {
      await daemon.close()
    }
  })
})
