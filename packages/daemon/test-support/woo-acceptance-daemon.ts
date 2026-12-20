import { handleBridgeToolCall } from '../src/mcp/cowoo-mcp-bridge-tools.js'
import type { AgentTurnInput } from '@cowoo/agent-engine'
import { CreateProjectResultSchema, MessageSchema, WOO_OPERATIONS } from '@cowoo/shared'
import { expect, vi } from 'vitest'
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import type { CowooMcpToolResult } from '../src/mcp/cowoo-mcp-tool-executor.js'
import { startDaemonServer, type RunningDaemon } from '../src/server/daemon-http-server.js'
import { fakeAcceptanceFeishu } from './woo-acceptance-fixtures.js'

const wooMessagesPath = '/api/woo/messages'
const profilePath = '/api/woo/files/shared-notes'

async function withRunningDaemon(
  run: (harness: ReturnType<typeof ownerRoutes>, home: string) => Promise<void>
) {
  const home = await mkdtemp(join(tmpdir(), 'cowoo-woo-c14-'))
  const cowooHome = join(home, 'cowoo')
  let daemon: RunningDaemon | undefined
  const origin = () => (daemon ? `http://${daemon.host}:${daemon.port}` : '')
  vi.stubEnv('HOME', home)
  vi.stubEnv('COWOO_DAEMON_RUNTIME_FILE', join(home, 'daemon.json'))
  vi.stubEnv('CODEX_HOME', join(home, 'codex'))
  vi.stubEnv('CLAUDE_CONFIG_DIR', join(home, 'claude'))
  const network = fakeAcceptanceFeishu(new Map(), origin)
  try {
    await mkdir(cowooHome)
    await writeFile(
      join(cowooHome, 'engine-settings.json'),
      JSON.stringify({
        claude: { executableOverride: process.execPath }
      })
    )
    daemon = await startDaemonServer({ cowooHome, port: 0 })
    const harness = ownerRoutes(origin(), daemon.token)
    const { settings } = await harness.request('/api/settings/woo')
    await harness.request('/api/settings/woo', 'PUT', { ...settings, engine: 'claude' })
    await run(harness, home)
    expect(network.unansweredRequests).toEqual([])
    expect(network.requests).toEqual([])
  } finally {
    try {
      await daemon?.close()
    } finally {
      vi.restoreAllMocks()
      vi.unstubAllEnvs()
      await rm(home, { recursive: true, force: true, maxRetries: 4 })
    }
  }
}

function ownerRoutes(origin: string, token: string) {
  async function request(path: string, method = 'GET', body?: unknown, status = 200) {
    const response = await fetch(origin + path, {
      method,
      headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
      ...(body !== undefined ? { body: JSON.stringify(body) } : {})
    })
    const payload = await response.text()
    expect(response.status, `${method} ${path}: ${payload}`).toBe(status)
    return JSON.parse(payload)
  }
  async function history(path: string) {
    return MessageSchema.array().parse((await request(path)).messages)
  }
  async function waitForMessage(path: string, expectedContent: string) {
    return vi.waitFor(
      async () => {
        const messages = await history(path)
        const message = messages.find((item) => item.content === expectedContent)
        expect(
          message,
          `Waiting for "${expectedContent}": ${JSON.stringify(
            messages.map(({ content, status }) => ({ content, status }))
          )}`
        ).toMatchObject({ status: 'done' })
        return message!
      },
      { timeout: 5000 }
    )
  }
  return { origin, request, history, waitForMessage }
}

function turnCredentials(input: AgentTurnInput) {
  const env = input.mcpServers?.find(({ name }) => name === 'cowoo')?.env
  if (!env) throw new Error('Missing test turn credentials')
  return {
    origin: env.COWOO_DAEMON_URL,
    token: env.COWOO_DAEMON_TOKEN,
    caller: {
      projectId: env.COWOO_PROJECT_ID,
      threadId: env.COWOO_THREAD_ID!,
      agentId: env.COWOO_AGENT_ID,
      sourceMessageId: env.COWOO_MESSAGE_ID
    }
  }
}

async function turnRequest<T>(input: AgentTurnInput, path: string, body: object) {
  const { origin, token } = turnCredentials(input)
  const response = await fetch(origin + path, {
    method: 'POST',
    headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
    body: JSON.stringify(body)
  })
  const result = await response.json()
  expect(response.status, JSON.stringify(result)).toBe(200)
  return result as T
}

async function toolResult(
  input: AgentTurnInput,
  name: string,
  args: unknown = {}
): Promise<CowooMcpToolResult> {
  const { origin, token, caller } = turnCredentials(input)
  const op = WOO_OPERATIONS.find((entry) => entry.name === name)
  if (!op && name !== 'send_message') throw new Error('Missing CLI command for ' + name)
  const params =
    name === 'send_message'
      ? { name, args }
      : {
          name: 'cowoo',
          args: {
            args: [op!.domain, op!.verb, ...(op!.method === 'GET' ? [] : ['--stdin']), '--json'],
            stdin: JSON.stringify(args)
          }
        }
  const result = await handleBridgeToolCall({
    baseUrl: origin!,
    token: token!,
    threadId: caller.threadId,
    ...params
  })
  const content = result.content[0]
  if (!content || content.type !== 'text') throw new Error('Expected text')
  return { isError: result.isError, content: [content] }
}

async function tool<T = unknown>(
  input: AgentTurnInput,
  name: string,
  args: unknown = {}
): Promise<T> {
  const result = await toolResult(input, name, args)
  expect(result.isError, JSON.stringify(result)).toBeFalsy()
  return JSON.parse(result.content[0]!.text) as T
}

async function createProject(harness: ReturnType<typeof ownerRoutes>, name: string) {
  return CreateProjectResultSchema.parse(
    await harness.request(
      '/api/projects',
      'POST',
      {
        name,
        repoPaths: [],
        defaultWorkspaceMode: 'local'
      },
      201
    )
  )
}

export {
  wooMessagesPath,
  profilePath,
  withRunningDaemon,
  turnCredentials,
  turnRequest,
  toolResult,
  tool,
  createProject
}
