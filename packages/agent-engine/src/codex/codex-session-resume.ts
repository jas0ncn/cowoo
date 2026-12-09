import { setTimeout as delay } from 'node:timers/promises'
import type { JsonRpcStdioClient } from '../jsonrpc-stdio-client.js'

export async function openSavedCodexSession(
  client: JsonRpcStdioClient,
  threadId: string,
  options: Record<string, unknown>,
  signal: AbortSignal,
  fork = false
) {
  if (fork) {
    const result = await client.request<{
      model?: string
      thread?: { id?: string; name?: string | null }
    }>('thread/fork', { ...options, threadId }, signal)
    const id = result?.thread?.id
    if (!id || id === threadId) throw new Error('Codex did not create a separate session.')
    return { id, name: result.thread?.name, model: result.model }
  }
  const resume = async () => {
    const result = await client.request<{
      model?: string
      thread?: { id?: string; name?: string | null }
    }>('thread/resume', { ...options, threadId }, signal)
    if (result?.thread?.id !== threadId)
      throw new Error('Codex did not resume the requested session.')
    return { id: threadId, name: result.thread.name, model: result.model }
  }
  try {
    return await resume()
  } catch {
    await delay(5000, undefined, { signal })
    return resume()
  }
}
