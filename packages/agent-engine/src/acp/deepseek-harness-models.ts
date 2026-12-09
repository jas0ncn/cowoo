import { mkdtemp, rm, writeFile } from 'node:fs/promises'
import { homedir, tmpdir } from 'node:os'
import { join } from 'node:path'
import { enginePreset, type EngineCliSettings, type EngineModelCatalog } from '@cowoo/shared'
import { splitCliArgs } from '../cli-arg-parser.js'
import { JsonRpcStdioClient } from '../jsonrpc-stdio-client.js'
import { dedupeModels } from '../model-options.js'
import { acpModelOption, type AcpSessionOptions } from './acp-session-options.js'

export async function refreshDeepSeekHarnessModels(
  executable: string,
  settings: EngineCliSettings,
  nodeExecutable?: string
): Promise<EngineModelCatalog> {
  const cwd = await mkdtemp(join(tmpdir(), 'cowoo-dsh-models-'))
  try {
    // Keep the probe session out of native history while using the configured providers.
    const patch = join(cwd, 'catalog.yml')
    await writeFile(
      patch,
      JSON.stringify([
        { id: 'session-persistence-jsonl', config: { root: join(cwd, 'sessions') } },
        { id: 'session-projection-cache', disabled: true }
      ])
    )
    const client = new JsonRpcStdioClient(
      executable,
      [
        ...enginePreset('deepseek_harness').args,
        ...splitCliArgs(settings.extraArgs),
        '--patch',
        patch
      ],
      { cwd: homedir(), env: settings.env, nodeExecutable }
    )
    const signal = AbortSignal.timeout(15_000)
    try {
      const initialized = await client.request<{
        agentCapabilities?: { sessionCapabilities?: { close?: object } }
      }>(
        'initialize',
        {
          protocolVersion: 1,
          clientCapabilities: {},
          clientInfo: { name: 'cowoo', version: '0.1.0' }
        },
        signal
      )
      const session = await client.request<AcpSessionOptions & { sessionId?: string }>(
        'session/new',
        { cwd, mcpServers: [] },
        signal
      )
      if (!session?.sessionId)
        throw new Error('DeepSeek Harness did not open a model catalog session.')
      if (initialized?.agentCapabilities?.sessionCapabilities?.close) {
        await client.request('session/close', { sessionId: session.sessionId }, signal)
      }

      const option = acpModelOption(session)
      if (!option?.options) throw new Error('DeepSeek Harness did not advertise model options.')
      const choices = option.options.flatMap((item) => ('group' in item ? item.options : [item]))
      return {
        engine: 'deepseek_harness',
        defaultModel: option.currentValue || null,
        models: dedupeModels(
          choices.map(({ value, name, description }) => ({ id: value, label: name, description }))
        )
      }
    } finally {
      client.close()
    }
  } finally {
    await rm(cwd, { recursive: true, force: true, maxRetries: 5 })
  }
}
