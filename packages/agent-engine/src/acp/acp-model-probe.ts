import { homedir } from 'node:os'
import type { EngineKind, EngineModelCatalog, EngineModelOption } from '@cowoo/shared'
import { JsonRpcStdioClient } from '../jsonrpc-stdio-client.js'
import { dedupeModels } from '../model-options.js'
import {
  acpEffortLevels,
  acpModelOption,
  acpOptionChoices,
  acpThoughtLevelOption,
  type AcpSessionOptions
} from './acp-session-options.js'

export interface AcpModelProbeOptions {
  readonly engine: EngineKind
  readonly executable: string
  readonly args: readonly string[]
  readonly env?: Record<string, string>
  readonly cwd?: string
  readonly sessionCwd?: string
  readonly nodeExecutable?: string
  readonly timeoutMs?: number
}

export async function probeAcpModelCatalog(
  probe: AcpModelProbeOptions
): Promise<EngineModelCatalog> {
  const cwd = probe.cwd ?? homedir()
  const client = new JsonRpcStdioClient(probe.executable, [...probe.args], {
    cwd,
    env: probe.env,
    ...(probe.nodeExecutable ? { nodeExecutable: probe.nodeExecutable } : {})
  })
  const signal = AbortSignal.timeout(probe.timeoutMs ?? 30_000)
  try {
    const initialized = await client.request<{
      agentCapabilities?: { sessionCapabilities?: { close?: object } }
    }>(
      'initialize',
      {
        protocolVersion: 1,
        clientInfo: { name: 'cowoo', version: '0.0.1' },
        clientCapabilities: { fs: { readTextFile: false, writeTextFile: false } }
      },
      signal
    )
    const session = await client.request<
      AcpSessionOptions & { sessionId?: string; _meta?: Record<string, unknown> }
    >('session/new', { cwd: probe.sessionCwd ?? cwd, mcpServers: [] }, signal)
    const sessionId = session?.sessionId
    if (!sessionId) throw new Error('ACP engine did not return a session id.')
    try {
      const modelOption = acpModelOption(session)
      const listed = modelOption
        ? acpOptionChoices(modelOption)
        : (session?.models?.availableModels ?? []).map((model) => ({
            value: model.modelId,
            name: model.name ?? model.modelId,
            ...(model.description ? { description: model.description } : {})
          }))
      if (listed.length === 0) throw new Error('ACP engine did not advertise any models.')
      const currentModel = modelOption?.currentValue ?? session?.models?.currentModelId ?? null
      let current: AcpSessionOptions = session
      const models: EngineModelOption[] = []
      for (const choice of listed) {
        if (modelOption && choice.value !== currentModel) {
          try {
            const result = await client.request<AcpSessionOptions>(
              'session/set_config_option',
              { sessionId, configId: modelOption.id, value: choice.value },
              signal
            )
            current = {
              ...current,
              configOptions: result.configOptions ?? current.configOptions
            }
          } catch {
            // Keep probing other models when one option cannot be selected.
          }
        }
        const thought = acpThoughtLevelOption(current)
        const levels = acpEffortLevels(thought)
        const defaultEffort =
          thought?.currentValue && levels.includes(thought.currentValue)
            ? thought.currentValue
            : undefined
        models.push({
          id: choice.value,
          label: choice.name || choice.value,
          ...(choice.description ? { description: choice.description } : {}),
          ...(levels.length > 0
            ? {
                reasoningLevels: levels,
                ...(choice.value === (currentModel ?? listed[0]?.value) && defaultEffort
                  ? { defaultReasoning: defaultEffort }
                  : {})
              }
            : {})
        })
      }
      return {
        engine: probe.engine,
        defaultModel: currentModel ?? listed[0]?.value ?? null,
        models: dedupeModels(models)
      }
    } finally {
      if (initialized?.agentCapabilities?.sessionCapabilities?.close) {
        await client.request('session/close', { sessionId }, signal).catch(() => undefined)
      }
    }
  } finally {
    client.close()
  }
}
