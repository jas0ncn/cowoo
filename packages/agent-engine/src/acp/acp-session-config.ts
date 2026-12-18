import { engineDisplayName, type EngineKind } from '@cowoo/shared'
import type { JsonRpcStdioClient } from '../jsonrpc-stdio-client.js'
import {
  acpModelOption,
  acpThoughtLevelOption,
  type AcpSessionOptions
} from './acp-session-options.js'

export async function configureAcpSession(
  client: Pick<JsonRpcStdioClient, 'request'>,
  sessionId: string,
  initial: AcpSessionOptions | undefined,
  input: {
    readonly engine: EngineKind
    readonly model?: string | null
    readonly effort?: string
    readonly signal: AbortSignal
  }
): Promise<{ sessionOptions: AcpSessionOptions | undefined; model: string | undefined }> {
  let sessionOptions = initial
  let model = initial?.models?.currentModelId ?? acpModelOption(initial)?.currentValue
  if (input.model && input.engine === 'cursor') {
    model ??= input.model
  } else if (input.model) {
    const option = acpModelOption(sessionOptions)
    if (option) {
      if (option.currentValue !== input.model) {
        const result = await client.request<AcpSessionOptions>(
          'session/set_config_option',
          { sessionId, configId: option.id, value: input.model },
          input.signal
        )
        if (acpModelOption(result)?.currentValue !== input.model)
          throw new Error(`${engineDisplayName(input.engine)} did not confirm the selected model.`)
        sessionOptions = {
          ...sessionOptions,
          configOptions: result.configOptions ?? sessionOptions?.configOptions
        }
      }
      model = input.model
    } else {
      try {
        await client.request('session/set_model', { sessionId, modelId: input.model }, input.signal)
        model = input.model
      } catch (error) {
        if (input.engine === 'deepseek_harness') throw error
      }
    }
  }
  if (input.effort) {
    const option = acpThoughtLevelOption(sessionOptions)
    if (option) {
      if (option.currentValue !== input.effort) {
        const result = await client.request<AcpSessionOptions>(
          'session/set_config_option',
          { sessionId, configId: option.id, value: input.effort },
          input.signal
        )
        const applied = acpThoughtLevelOption(result)
        if (applied && applied.currentValue !== input.effort)
          throw new Error(
            `${engineDisplayName(input.engine)} did not confirm thinking level ${input.effort}.`
          )
      }
    } else if (input.engine === 'opencode') {
      throw new Error(
        `${engineDisplayName(input.engine)} does not support thinking level ${input.effort} for this model.`
      )
    }
  }
  return { sessionOptions, model }
}
