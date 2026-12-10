import { readFile } from 'node:fs/promises'
import type { SDKUserMessage } from '@anthropic-ai/claude-agent-sdk'
import type { AgentTurnImageAttachment } from './engine-adapter-contract.js'
import { engineMentionInput } from './engine-mention-input.js'

export function buildClaudeIsolationEnv(
  baseEnv: NodeJS.ProcessEnv = process.env,
  extraEnv?: Record<string, string>
): Record<string, string> {
  const merged: Record<string, string> = {}
  for (const [key, value] of Object.entries(baseEnv)) {
    if (typeof value === 'string') merged[key] = value
  }
  if (extraEnv) Object.assign(merged, extraEnv)
  // Disable Claude native auto-memory per subprocess so project agents never overwrite each other.
  merged['CLAUDE_CODE_DISABLE_AUTO_MEMORY'] = '1'
  return merged
}

export async function buildClaudeUserMessage(
  text: string,
  images: readonly AgentTurnImageAttachment[] | undefined,
  sessionId: string
): Promise<SDKUserMessage> {
  const message = {
    type: 'user' as const,
    parent_tool_use_id: null,
    session_id: sessionId
  }
  if (!images?.length) return { ...message, message: { role: 'user', content: text } }
  const content: Array<
    | {
        type: 'image'
        source: { type: 'base64'; media_type: AgentTurnImageAttachment['mimeType']; data: string }
      }
    | { type: 'text'; text: string }
  > = []

  // Place images before text so Claude preserves trailing text and slash-command expansion.
  for (const image of images) {
    const bytes = await readFile(image.path)
    content.push({
      type: 'image',
      source: {
        type: 'base64',
        media_type: image.mimeType,
        data: bytes.toString('base64')
      }
    })
  }
  if (text.trim().length > 0) {
    content.push({ type: 'text', text })
  }

  return { ...message, message: { role: 'user', content } }
}

export function buildCodexPromptInput(
  prompt: string,
  cwd: string,
  singleMountName: string | undefined,
  images?: readonly AgentTurnImageAttachment[]
) {
  return [
    ...engineMentionInput(prompt, cwd, singleMountName).codex,
    ...(images ?? []).map((image) => ({ type: 'localImage' as const, path: image.path }))
  ]
}

export async function buildAcpPromptBlocks(
  promptText: string,
  images: readonly AgentTurnImageAttachment[] | undefined
): Promise<
  Array<
    | { type: 'text'; text: string }
    | { type: 'image'; mimeType: AgentTurnImageAttachment['mimeType']; data: string }
  >
> {
  const blocks: Array<
    | { type: 'text'; text: string }
    | { type: 'image'; mimeType: AgentTurnImageAttachment['mimeType']; data: string }
  > = []

  for (const image of images ?? []) {
    try {
      const bytes = await readFile(image.path)
      blocks.push({
        type: 'image',
        mimeType: image.mimeType,
        data: bytes.toString('base64')
      })
    } catch {
      blocks.push({ type: 'text', text: `[Attached image: ${image.path}]` })
    }
  }
  if (promptText.trim().length > 0 || blocks.length === 0) {
    blocks.push({ type: 'text', text: promptText })
  }
  return blocks
}
