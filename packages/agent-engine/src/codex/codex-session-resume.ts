import { setTimeout as delay } from 'node:timers/promises'
import type { JsonRpcStdioClient } from '../jsonrpc-stdio-client.js'
import type { CodexThreadResponse } from './codex-session.js'

export async function openSavedCodexSession(
  client: JsonRpcStdioClient,
  threadId: string,
  options: Record<string, unknown>,
  signal: AbortSignal,
  fork = false,
  lastTurnId?: string
) {
  if (fork) {
    const result = await client.request<CodexThreadResponse>(
      'thread/fork',
      { ...options, threadId, ...(lastTurnId && { lastTurnId }) },
      signal
    )
    const id = result?.thread?.id
    if (!id || id === threadId) throw new Error('Codex did not create a separate session.')
    if (lastTurnId && result.thread?.turns?.at(-1)?.id !== lastTurnId)
      throw new Error('Codex did not fork through the requested turn.')
    return { ...result, id, name: result.thread?.name }
  }
  const resume = async () => {
    const result = await client.request<CodexThreadResponse>(
      'thread/resume',
      { ...options, threadId },
      signal
    )
    if (result?.thread?.id !== threadId)
      throw new Error('Codex did not resume the requested session.')
    return { ...result, id: threadId, name: result.thread.name }
  }
  try {
    return await resume()
  } catch {
    await delay(5000, undefined, { signal })
    return resume()
  }
}
