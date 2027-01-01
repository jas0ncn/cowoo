import { access, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import type { UnifiedAgentEvent } from '@cowoo/shared'
import { describe, expect, it, vi } from 'vitest'
import { CodexAppServerAdapter } from './codex-app-server-adapter.js'

async function writeFakeTraeAppServer(directory: string): Promise<string> {
  const scriptPath = join(directory, 'fake-trae-app-server.mjs')
  await writeFile(
    scriptPath,
    `import { appendFileSync, writeFileSync } from 'node:fs'
import { createInterface } from 'node:readline'

const args = process.argv.slice(2)
const logFile = process.env.COWOO_TRAE_B_LOG
const pidFile = process.env.COWOO_TRAE_B_PID
if (pidFile) writeFileSync(pidFile, String(process.pid))
const record = (entry) => {
  if (logFile) appendFileSync(logFile, JSON.stringify(entry) + '\\n')
}
record({ type: 'argv', args })

const send = (frame) => process.stdout.write(JSON.stringify(frame) + '\\n')
const pending = new Map()
let nextServerId = 500
let threadId = 'trae-thread-1'
let steered = false
let releaseSteerTurn = null

const sendRequest = (method, params) =>
  new Promise((resolve) => {
    const id = nextServerId++
    pending.set(id, resolve)
    send({ jsonrpc: '2.0', id, method, params })
  })

createInterface({ input: process.stdin }).on('line', async (line) => {
  const msg = JSON.parse(line)
  if (!msg.method && msg.id !== undefined) {
    const resolve = pending.get(msg.id)
    if (resolve) {
      pending.delete(msg.id)
      resolve(msg.result)
    }
    return
  }
  const { id, method, params } = msg
  if (method) record({ type: 'rpc', method, params })

  if (method === 'initialize') {
    send({ jsonrpc: '2.0', id, result: { traeHome: '/tmp/.trae' } })
    return
  }
  if (method === 'initialized') return

  if (method === 'thread/start') {
    threadId = 'trae-thread-1'
    send({
      jsonrpc: '2.0',
      id,
      result: { model: params.model || 'trae-pro', thread: { id: threadId, name: null } }
    })
    return
  }

  if (method === 'thread/resume') {
    threadId = params.threadId
    send({
      jsonrpc: '2.0',
      id,
      result: { model: 'trae-pro', thread: { id: threadId, name: null } }
    })
    return
  }

  if (method === 'thread/fork') {
    threadId = params.threadId + '-fork'
    send({
      jsonrpc: '2.0',
      id,
      result: {
        model: params.model || 'trae-pro',
        thread: {
          id: threadId,
          name: null,
          turns: params.lastTurnId ? [{ id: params.lastTurnId }] : []
        }
      }
    })
    return
  }

  if (method === 'turn/steer') {
    steered = true
    send({ jsonrpc: '2.0', id, result: {} })
    if (releaseSteerTurn) releaseSteerTurn()
    return
  }

  if (method === 'turn/start') {
    const turnId = 'turn-1'
    const text = (params.input ?? []).map((item) => item.text ?? '').join('\\n')
    send({ jsonrpc: '2.0', id, result: { turn: { id: turnId } } })
    send({ jsonrpc: '2.0', method: 'turn/started', params: { threadId, turn: { id: turnId } } })
    // Emit a rateLimits notification to verify Trae does NOT pollute Codex quota callbacks.
    send({
      jsonrpc: '2.0',
      method: 'account/rateLimits/updated',
      params: { rateLimits: { primary: { usedPercent: 50 } } }
    })

    if (text.includes('HANG_ABORT')) {
      send({
        jsonrpc: '2.0',
        method: 'item/reasoning/textDelta',
        params: { threadId, delta: 'Waiting for abort...' }
      })
      return
    }

    if (text.includes('WAIT_STEER')) {
      send({
        jsonrpc: '2.0',
        method: 'item/reasoning/textDelta',
        params: { threadId, delta: 'Ready for steer' }
      })
      await new Promise((resolve) => {
        releaseSteerTurn = resolve
      })
      send({
        jsonrpc: '2.0',
        method: 'item/agentMessage/delta',
        params: { threadId, delta: 'Steered=' + steered }
      })
      send({
        jsonrpc: '2.0',
        method: 'turn/completed',
        params: { threadId, turn: { id: turnId, status: 'completed' } }
      })
      return
    }

    send({
      jsonrpc: '2.0',
      method: 'item/reasoning/textDelta',
      params: { threadId, delta: 'Reasoning effort=' + (params.effort ?? 'default') }
    })

    if (text.includes('ASK_APPROVAL')) {
      const approval = await sendRequest('item/commandExecution/requestApproval', {
        threadId,
        itemId: 'cmd-1',
        command: 'echo ok'
      })
      record({ type: 'approval', approval })
    }

    if (text.includes('ASK_USER')) {
      const answer = await sendRequest('item/tool/requestUserInput', {
        threadId,
        questions: [
          {
            id: 'env',
            header: 'Target',
            question: 'Select target?',
            options: [
              { label: 'Local', description: 'Local env' },
              { label: 'Staging', description: 'Staging env' }
            ]
          }
        ]
      })
      record({ type: 'user_input', answer })
    }

    send({
      jsonrpc: '2.0',
      method: 'item/agentMessage/delta',
      params: { threadId, delta: 'Done on ' + threadId }
    })
    send({
      jsonrpc: '2.0',
      method: 'thread/tokenUsage/updated',
      params: {
        threadId,
        tokenUsage: {
          last: { inputTokens: 100, cachedInputTokens: 20, outputTokens: 40, totalTokens: 160 },
          modelContextWindow: 200000
        }
      }
    })
    send({
      jsonrpc: '2.0',
      method: 'turn/completed',
      params: { threadId, turn: { id: turnId, status: 'completed' } }
    })
  }
})
`
  )
  return scriptPath
}

describe('TRAE CLI App-Server real subprocess integration', () => {
  it('supports memories=false, MCP TOML, auto_review, writable_roots, reasoning effort, approval, ask-user, steer, resume/fork, abort, and Codex rate-limit isolation', async () => {
    const dir = await mkdtemp(join(tmpdir(), 'cowoo-trae-app-server-int-'))
    const logFile = join(dir, 'events.jsonl')
    const pidFile = join(dir, 'abort.pid')
    const onCodexRateLimits = vi.fn()
    const onTraeRateLimits = vi.fn()
    try {
      const executable = await writeFakeTraeAppServer(dir)
      const adapter = new CodexAppServerAdapter(undefined, onCodexRateLimits, onTraeRateLimits)

      // 1. Auto mode with writable_roots (excluding readonlyAttachmentDir), MCP TOML, effort, approval & ask_user.
      const events1: UnifiedAgentEvent[] = []
      for await (const evt of adapter.runTurn({
        engine: 'trae',
        executableOverride: executable,
        cwd: dir,
        workspaceMountPaths: ['/repo/a', '/repo/b'],
        readonlyAttachmentDir: '/readonly/attachments',
        prompt: 'Run ASK_APPROVAL and ASK_USER',
        systemContext: 'System prompt',
        model: 'trae-pro',
        effort: 'high',
        permissionMode: 'auto',
        mcpServers: [
          {
            name: 'cowoo',
            command: process.execPath,
            args: ['shim.js'],
            env: { COWOO_TOKEN: 'tok' },
            alwaysAutoApproveTools: ['read_memory'],
            autoApproveTools: ['send_message']
          }
        ],
        env: { COWOO_TRAE_B_LOG: logFile },
        signal: new AbortController().signal
      })) {
        events1.push(evt)
        if (evt.type === 'permission_request') {
          await adapter.respondInteraction(evt.requestId, {
            kind: 'approval',
            decision: 'allow_once'
          })
        } else if (evt.type === 'ask_user_request') {
          await adapter.respondInteraction(evt.requestId, {
            kind: 'ask_user',
            cancelled: false,
            answers: { env: ['Local'] }
          })
        }
      }

      expect(onCodexRateLimits).not.toHaveBeenCalled()
      expect(onTraeRateLimits).toHaveBeenCalledTimes(1)
      expect(events1).toContainEqual({ type: 'session_init', nativeSessionId: 'trae-thread-1' })
      expect(events1).toContainEqual({ type: 'thinking_delta', text: 'Reasoning effort=high' })
      expect(events1).toContainEqual({ type: 'message_delta', text: 'Done on trae-thread-1' })
      expect(events1.at(-1)).toMatchObject({ type: 'turn_complete', nativeTurnId: 'turn-1' })

      const entries = (await readFile(logFile, 'utf8'))
        .trim()
        .split('\n')
        .map((line) => JSON.parse(line))
      expect(entries[0].args).toEqual(
        expect.arrayContaining([
          'app-server',
          '-c',
          'features.memories=false',
          'mcp_servers.cowoo.tools.read_memory.approval_mode="approve"',
          'mcp_servers.cowoo.tools.send_message.approval_mode="approve"'
        ])
      )
      const threadStart = entries.find((e) => e.method === 'thread/start')
      expect(threadStart.params).toMatchObject({
        approvalPolicy: 'on-request',
        approvalsReviewer: 'auto_review',
        sandbox: 'workspace-write',
        config: { 'sandbox_workspace_write.writable_roots': ['/repo/a', '/repo/b'] }
      })
      expect(entries.find((e) => e.method === 'turn/start').params).toMatchObject({
        model: 'trae-pro',
        effort: 'high'
      })
      expect(entries.find((e) => e.type === 'approval')?.approval).toEqual({ decision: 'accept' })
      expect(entries.find((e) => e.type === 'user_input')?.answer).toEqual({
        answers: { env: { answers: ['Local'] } }
      })

      // 2. Live steering during active turn.
      const steerEvents: UnifiedAgentEvent[] = []
      for await (const evt of adapter.runTurn({
        engine: 'trae',
        executableOverride: executable,
        turnKey: 'trae-steer-key',
        cwd: dir,
        prompt: 'WAIT_STEER',
        systemContext: '',
        resumeHandle: {
          engine: 'trae',
          transport: 'codex-app-server',
          nativeSessionId: 'trae-thread-1'
        },
        signal: new AbortController().signal
      })) {
        steerEvents.push(evt)
        if (evt.type === 'thinking_delta') {
          await expect(adapter.steerTurn('trae-steer-key', 'Switch plan', dir)).resolves.toBe(
            'accepted'
          )
        }
      }
      expect(steerEvents).toContainEqual({ type: 'message_delta', text: 'Steered=true' })

      // 3. Fork with lastTurnId checkpoint.
      const forkEvents = await Array.fromAsync(
        adapter.runTurn({
          engine: 'trae',
          executableOverride: executable,
          cwd: dir,
          prompt: 'Fork check',
          systemContext: '',
          forkSession: true,
          forkAt: 'turn-1',
          resumeHandle: {
            engine: 'trae',
            transport: 'codex-app-server',
            nativeSessionId: 'trae-thread-1'
          },
          signal: new AbortController().signal
        })
      )
      expect(forkEvents).toContainEqual({
        type: 'session_init',
        nativeSessionId: 'trae-thread-1-fork'
      })

      // 4. Verify Codex invokes only onCodexRateLimits without triggering onTraeRateLimits.
      const traeCountBeforeCodex = onTraeRateLimits.mock.calls.length
      await Array.fromAsync(
        adapter.runTurn({
          engine: 'codex',
          executableOverride: executable,
          cwd: dir,
          prompt: 'Codex quota check',
          systemContext: '',
          permissionMode: 'auto',
          signal: new AbortController().signal
        })
      )
      expect(onCodexRateLimits).toHaveBeenCalledTimes(1)
      expect(onTraeRateLimits).toHaveBeenCalledTimes(traeCountBeforeCodex)

      // 5. Abort terminates child cleanly.
      const controller = new AbortController()
      for await (const evt of adapter.runTurn({
        engine: 'trae',
        executableOverride: executable,
        cwd: dir,
        prompt: 'HANG_ABORT',
        systemContext: '',
        env: { COWOO_TRAE_B_PID: pidFile },
        signal: controller.signal
      })) {
        if (evt.type === 'thinking_delta') controller.abort()
      }
      await vi.waitFor(() => access(pidFile))
      const childPid = Number(await readFile(pidFile, 'utf8'))
      await vi.waitFor(() => expect(() => process.kill(childPid, 0)).toThrow())
    } finally {
      await rm(dir, { recursive: true, force: true, maxRetries: 5 })
    }
  })
})
