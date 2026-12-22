import { chmod, mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { AgentTurnInput, EngineSession } from '../engine-adapter-contract.js'
import { PiRpcAdapter } from './pi-rpc-adapter.js'
import { refreshPiModels } from './pi-models.js'
import { PiRpcClient } from './pi-rpc-client.js'

const FAKE_PI = `#!/usr/bin/env node
const fs = require('node:fs');
const path = require('node:path');
const readline = require('node:readline');
const args = process.argv.slice(2);
if (process.env.ONCE) fs.writeFileSync(process.env.ONCE, 'started', {flag:'wx'});
if (args.includes('--version')) { console.log('custom-dev-build'); process.exit(0); }
const arg = (name) => args.includes(name) ? args[args.indexOf(name) + 1] : undefined;
const file = arg('--session') || (arg('--session-dir') && path.join(arg('--session-dir'), 'session.jsonl'));
const send = (record) => process.stdout.write(JSON.stringify(record) + '\\r\\n');
const response = (command, data) => send({ type: 'response', id: command.id, command: command.type, success: true, data });
const assistant = (text, stopReason) => send({ type: 'message_end', message: { role: 'assistant', stopReason, content: [{ type: 'text', text }] } });
for (const chunk of ['diagnostic only']) process.stderr.write(chunk);
readline.createInterface({ input: process.stdin }).on('line', (line) => {
  const command = JSON.parse(line);
  if (command.type === 'get_state') response(command, { sessionId: 'test-session', sessionFile: file, thinkingLevel: 'high', model: { provider: 'first', id: 'same/path' } });
  if (command.type === 'get_available_models') response(command, {models: [
    { provider: 'first', id: 'same/path', name: 'First', reasoning: true, contextWindow: 100000, thinkingLevelMap: { off: null, minimal: null, low: 'low', medium: 'medium', high: 'high', xhigh: 'xhigh', max: null } },
    { provider: 'second', id: 'same/path' }
  ]});
  if (command.type === 'get_available_thinking_levels') response(command, { levels: ['low'] });
  if (command.type === 'set_model' || command.type === 'set_thinking_level' || command.type === 'abort') response(command, {});
  if (command.type === 'extension_ui_response') {
    assistant(command.value || 'cancelled', 'stop');
    send({type: 'agent_settled', aborted: false});
  }
  if (command.type === 'steer') {
    response(command, { disposition: 'queued' });
    assistant(command.message, 'stop');
    return send({type: 'agent_settled', aborted: false});
  }
  if (command.type !== 'prompt') return;
  if (command.message === 'incompatible') return response(command, {});
  if (command.message === 'handled') return response(command, { disposition: 'handled' });
  if (command.message === 'exit') return process.exit(3);
  if (command.message === 'malformed') return process.stdout.write('secret invalid record\\n');
  if (command.message === 'wait') return response(command, { disposition: 'started' });
  if (command.message === 'dialog') {
    response(command, { disposition: 'started' });
    return send({type: 'extension_ui_request', method: 'input', id: 'same-dialog', title: 'Answer'});
  }
  if (file) fs.writeFileSync(file, JSON.stringify({ type: 'session', cwd: process.cwd(), id: 'test-session' }) + '\\n');
  if (command.message === 'retry') {
    assistant('', 'error');
    send({ type: 'agent_end' });
    send({ type: 'agent_start' });
  }
  if (command.message === 'images' && command.images?.[0]?.data !== 'AAE=') return process.exit(3);
  const text = 'Hi\\u2028there\\u2029!';
  send({type: 'message_update', assistantMessageEvent: {type: 'text_delta', contentIndex: 0, delta: text}});
  assistant(text, 'stop');
  send({type: 'tool_execution_start', toolCallId: 'tool', toolName: 'read', args: { path: 'sample' }});
  send({type: 'tool_execution_end', toolCallId: 'tool', isError: false, result: { content: [{ type: 'text', text: 'done' }] }});
  send({type: 'agent_settled', aborted: false});
  response(command, { disposition: 'started' });
});
`

describe.skipIf(process.platform === 'win32')('Pi RPC adapter', () => {
  let cwd: string
  let executable: string
  let input: AgentTurnInput

  beforeEach(async () => {
    cwd = await mkdtemp(join(tmpdir(), 'cowoo-pi-test-'))
    executable = join(cwd, 'pi.cjs')
    await writeFile(executable, FAKE_PI)
    await chmod(executable, 0o700)
    input = {
      cwd,
      executableOverride: executable,
      engine: 'pi',
      systemContext: '',
      permissionMode: 'full-access',
      prompt: 'hello',
      signal: new AbortController().signal
    }
  })

  afterEach(async () => rm(cwd, { recursive: true, force: true }))

  it('sends a steer command on the active RPC process', async () => {
    const adapter = new PiRpcAdapter()
    const controller = new AbortController()
    const steer = vi.spyOn(PiRpcClient.prototype, 'request')
    const done = Array.fromAsync(
      adapter.runTurn({ ...input, prompt: 'wait', turnKey: 'active', signal: controller.signal })
    )
    try {
      await vi.waitFor(() => expect(steer).toHaveBeenCalledWith('prompt', { message: 'wait' }), {
        timeout: 15_000
      })
      await vi.waitFor(async () => {
        expect(await adapter.steerTurn('active', 'Change course', cwd)).toBe('accepted')
      })
      expect(await done).toContainEqual({ type: 'message_delta', text: 'Change course' })
      expect(steer.mock.calls.filter(([command]) => command === 'steer')).toHaveLength(1)
    } finally {
      controller.abort()
      await done
      steer.mockRestore()
    }
  }, 30000)

  it('rejects an incompatible prompt response even when Pi accepts the command', async () => {
    const events = await Array.fromAsync(
      new PiRpcAdapter().runTurn({ ...input, prompt: 'incompatible' })
    )
    expect(events).toEqual([
      { type: 'turn_model', model: 'first/same/path' },
      { type: 'error', message: expect.stringContaining('prompt disposition') }
    ])
  })

  it('keeps the verified Pi process across turns and releases its session directory', async () => {
    const adapter = new PiRpcAdapter()
    const session: EngineSession = { invalidate: vi.fn() }
    const config = {
      ...input,
      nativeSessionDirectory: join(cwd, 'sessions'),
      session,
      env: { ONCE: join(cwd, 'started') }
    }
    const first = await Array.fromAsync(adapter.runTurn(config))
    const init = first.find((event) => event.type === 'session_init')!
    const resumeHandle = {
      engine: 'pi' as const,
      transport: adapter.transport,
      nativeSessionId: init.nativeSessionId
    }
    try {
      const second = await Array.fromAsync(
        adapter.runTurn({ ...config, resumeHandle, systemContext: 'updated' })
      )
      expect(second.at(-1)).toEqual({ type: 'turn_complete' })
      expect(second.filter((e) => e.type === 'message_delta')).toHaveLength(1)
    } finally {
      await session.resource?.close()
    }
    const cold = await Array.fromAsync(
      adapter.runTurn({
        ...input,
        nativeSessionDirectory: config.nativeSessionDirectory,
        resumeHandle
      })
    )
    expect(cold.at(-1)).toEqual({ type: 'turn_complete' })
  })

  it('streams Unicode and tools once, then persists and resumes the verified session', async () => {
    const adapter = new PiRpcAdapter()
    const nativeSessionDirectory = join(cwd, 'sessions')
    const events = await Array.fromAsync(
      adapter.runTurn({ ...input, nativeSessionDirectory, prompt: 'retry' })
    )

    expect(events.map(({ type }) => type)).toEqual([
      'turn_model',
      'message_delta',
      'tool_start',
      'tool_end',
      'session_init',
      'turn_complete'
    ])
    expect(events[1]).toEqual({ type: 'message_delta', text: 'Hi\u2028there\u2029!' })
    const init = events.find((event) => event.type === 'session_init')!
    const resumeHandle = {
      transport: 'pi-rpc',
      engine: 'pi',
      nativeSessionId: init.nativeSessionId
    } as const
    const resumed = await Array.fromAsync(
      adapter.runTurn({ ...input, nativeSessionDirectory, resumeHandle })
    )
    expect(resumed.at(-1)).toEqual({ type: 'turn_complete' })
    expect(resumed.some(({ type }) => type === 'session_init')).toBe(false)

    await rm(join(nativeSessionDirectory, 'session.jsonl'))
    await expect(
      Array.fromAsync(adapter.runTurn({ ...input, nativeSessionDirectory, resumeHandle }))
    ).resolves.toEqual([
      expect.objectContaining({ type: 'error', resumeFailure: 'failed', canFork: false })
    ])
  })

  it('refreshes provider-qualified models and validates effort on the selected model', async () => {
    const catalog = await refreshPiModels(executable, {
      enabled: true,
      executableOverride: '',
      extraArgs: '',
      defaultModel: null,
      autoApprove: false,
      env: {}
    })
    expect(catalog.defaultModel).toBe('first/same/path')
    expect(catalog.models.map(({ id }) => id)).toEqual(['first/same/path', 'second/same/path'])
    expect(catalog.models[0]).toMatchObject({
      contextWindow: 100000,
      reasoningLevels: ['low', 'medium', 'high', 'xhigh'],
      defaultReasoning: 'high'
    })
    expect(catalog.models[1]?.reasoningLevels).toBeUndefined()

    const events = await Array.fromAsync(
      new PiRpcAdapter().runTurn({ ...input, model: 'second/same/path', effort: 'high' })
    )
    expect(events).toEqual([
      { type: 'error', message: 'The selected Pi model does not support this thinking level.' }
    ])
  })

  it('sends validated attachments as base64 and completes a handled prompt without settlement', async () => {
    const adapter = new PiRpcAdapter()
    const path = join(cwd, 'image.png')
    await writeFile(path, Buffer.from([0, 1]))
    const events = await Array.fromAsync(
      adapter.runTurn({
        ...input,
        prompt: 'images',
        images: [{ name: 'image.png', mimeType: 'image/png', path }]
      })
    )
    expect(events.at(-1)).toEqual({ type: 'turn_complete' })

    await expect(
      Array.fromAsync(adapter.runTurn({ ...input, prompt: 'handled' }))
    ).resolves.toEqual([
      { type: 'turn_model', model: 'first/same/path' },
      { type: 'turn_complete' }
    ])
  })

  it.each(['exit', 'malformed'])('returns a sanitized error after %s', async (prompt) => {
    const events = await Array.fromAsync(new PiRpcAdapter().runTurn({ ...input, prompt }))
    expect(events).toEqual([
      { type: 'turn_model', model: 'first/same/path' },
      expect.objectContaining({ type: 'error' })
    ])
    expect(JSON.stringify(events)).not.toContain('secret invalid record')
  })

  it('isolates dialog responses across concurrent turns and cancels a pending dialog', async () => {
    const adapter = new PiRpcAdapter()
    const controller = new AbortController()
    const run = async (value: string, cancel = false) => {
      const events = []
      for await (const event of adapter.runTurn({
        ...input,
        prompt: 'dialog',
        signal: cancel ? controller.signal : input.signal
      })) {
        if (event.type !== 'turn_model') events.push(event)
        if (event.type !== 'ask_user_request') continue
        if (cancel) controller.abort()
        else
          await adapter.respondInteraction(event.requestId, {
            kind: 'ask_user',
            answers: { 'same-dialog': [value] }
          })
      }
      return events
    }

    const [first, second] = await Promise.all([run('first'), run('second')])
    expect(first[0]).not.toEqual(second[0])
    expect(first[1]).toEqual({ type: 'message_delta', text: 'first' })
    expect(second[1]).toEqual({ type: 'message_delta', text: 'second' })
    expect((await run('unused', true)).map(({ type }) => type)).toEqual(['ask_user_request'])
  })

  it('rejects unverified permission modes before launching Pi', async () => {
    const events = await Array.fromAsync(
      new PiRpcAdapter().runTurn({
        ...input,
        executableOverride: 'missing',
        permissionMode: 'auto'
      })
    )
    expect(events).toEqual([{ type: 'error', message: 'Unsupported Pi permission mode: auto' }])
  })
})
