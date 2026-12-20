import { z } from 'zod'
import { containsCredential } from '../woo/profile-file-access.js'
import { MEMORY_INDEX_KEY, TOPIC_SLUG_PATTERN, type MemoryAgent } from './agent-memory-keys.js'
import type { AgentMemoryStore } from './agent-memory-store.js'

export const AGENT_MEMORY_MARKDOWN_VERSION = 1
export const AGENT_MEMORY_MARKDOWN_MAX_FILES = 200
export const AGENT_MEMORY_MARKDOWN_MAX_BYTES = 1_000_000

export const AgentMemoryMarkdownFileSchema = z.strictObject({
  key: z.string().min(1).max(64),
  content: z.string().max(1_000_000)
})

export const AgentMemoryMarkdownBundleSchema = z.strictObject({
  version: z.literal(AGENT_MEMORY_MARKDOWN_VERSION),
  files: z.array(AgentMemoryMarkdownFileSchema).max(AGENT_MEMORY_MARKDOWN_MAX_FILES)
})

export type AgentMemoryMarkdownBundle = z.infer<typeof AgentMemoryMarkdownBundleSchema>
export type AgentMemoryMarkdownFile = z.infer<typeof AgentMemoryMarkdownFileSchema>

export interface AgentMemoryMarkdownExportOptions {
  readonly maxFiles?: number
  readonly maxBytes?: number
}

export interface AgentMemoryMarkdownImportOptions {
  readonly replace?: boolean
}

export interface AgentMemoryMarkdownImportResult {
  readonly written: number
  readonly removed: number
}

export interface AgentMemoryMarkdownSyncWriter {
  readMemoryIndexSnapshot(agent: MemoryAgent): string | null
  listTopics(agent: MemoryAgent): string[]
  writeMemoryIndex(agent: MemoryAgent, content: string): void
  writeTopicMemory(agent: MemoryAgent, topic: string, content: string): void
  deleteMemoryIndex(agent: MemoryAgent): boolean
  deleteTopicMemory(agent: MemoryAgent, topic: string): boolean
}

type AsyncMarkdownStore = Pick<
  AgentMemoryStore,
  | 'readMemoryIndexSnapshot'
  | 'listTopics'
  | 'writeMemoryIndex'
  | 'writeTopicMemory'
  | 'deleteMemoryIndex'
  | 'deleteTopicMemory'
>

function assertValidKey(key: string): void {
  if (key === MEMORY_INDEX_KEY) {
    return
  }
  if (!TOPIC_SLUG_PATTERN.test(key)) {
    throw new Error(`Invalid agent memory file key: ${key}`)
  }
}

export function parseAgentMemoryMarkdownBundle(input: unknown): AgentMemoryMarkdownBundle {
  const bundle = AgentMemoryMarkdownBundleSchema.parse(input)
  const seen = new Set<string>()
  let totalBytes = 0

  for (const file of bundle.files) {
    assertValidKey(file.key)
    if (seen.has(file.key)) {
      throw new Error(`Duplicate agent memory file key: ${file.key}`)
    }
    seen.add(file.key)

    if (containsCredential(file.key) || containsCredential(file.content)) {
      throw new Error('Agent memory import contains credentials')
    }

    totalBytes += Buffer.byteLength(file.content, 'utf8')
    if (totalBytes > AGENT_MEMORY_MARKDOWN_MAX_BYTES) {
      throw new Error('Agent memory import exceeds the Markdown size limit')
    }
  }

  return bundle
}

export async function exportAgentMemoryMarkdown(
  store: Pick<AgentMemoryStore, 'readMemoryIndexSnapshot' | 'listTopics' | 'readTopicMemory'>,
  agent: MemoryAgent,
  options?: AgentMemoryMarkdownExportOptions
): Promise<AgentMemoryMarkdownBundle> {
  const maxFiles = Math.max(
    1,
    Math.min(options?.maxFiles ?? AGENT_MEMORY_MARKDOWN_MAX_FILES, AGENT_MEMORY_MARKDOWN_MAX_FILES)
  )
  const maxBytes = Math.max(
    1,
    Math.min(options?.maxBytes ?? AGENT_MEMORY_MARKDOWN_MAX_BYTES, AGENT_MEMORY_MARKDOWN_MAX_BYTES)
  )
  const files: AgentMemoryMarkdownFile[] = []
  let totalBytes = 0

  const add = (key: string, content: string): void => {
    if (files.length >= maxFiles) {
      throw new Error('Agent memory export exceeds the Markdown file limit')
    }

    totalBytes += Buffer.byteLength(content, 'utf8')
    if (totalBytes > maxBytes) {
      throw new Error('Agent memory export exceeds the Markdown size limit')
    }

    files.push({ key, content })
  }

  const index = await store.readMemoryIndexSnapshot(agent)
  if (index !== null) {
    add(MEMORY_INDEX_KEY, index)
  }

  for (const topic of await store.listTopics(agent)) {
    if (files.length >= maxFiles) {
      throw new Error('Agent memory export exceeds the Markdown file limit')
    }

    const content = await store.readTopicMemory(agent, topic)
    if (content !== null) {
      add(topic, content)
    }
  }

  return { version: AGENT_MEMORY_MARKDOWN_VERSION, files }
}

export function applyAgentMemoryMarkdownBundle(
  writer: AgentMemoryMarkdownSyncWriter,
  agent: MemoryAgent,
  bundle: AgentMemoryMarkdownBundle,
  options: AgentMemoryMarkdownImportOptions = {}
): AgentMemoryMarkdownImportResult {
  const topicsBefore = options.replace ? writer.listTopics(agent) : []
  const hasIndexBefore = options.replace ? writer.readMemoryIndexSnapshot(agent) !== null : false
  const providedKeys = new Set(bundle.files.map((file) => file.key))

  let written = 0
  for (const file of bundle.files) {
    if (file.key === MEMORY_INDEX_KEY) {
      writer.writeMemoryIndex(agent, file.content)
    } else {
      writer.writeTopicMemory(agent, file.key, file.content)
    }
    written++
  }

  let removed = 0
  if (options.replace) {
    for (const topic of topicsBefore) {
      if (providedKeys.has(topic)) {
        continue
      }
      if (writer.deleteTopicMemory(agent, topic)) {
        removed++
      }
    }

    if (hasIndexBefore && !providedKeys.has(MEMORY_INDEX_KEY)) {
      if (writer.deleteMemoryIndex(agent)) {
        removed++
      }
    }
  }

  return { written, removed }
}

export async function importParsedAgentMemoryMarkdown(
  store: AsyncMarkdownStore,
  agent: MemoryAgent,
  bundle: AgentMemoryMarkdownBundle,
  options: AgentMemoryMarkdownImportOptions = {}
): Promise<AgentMemoryMarkdownImportResult> {
  const topicsBefore = options.replace ? await store.listTopics(agent) : []
  const hasIndexBefore = options.replace
    ? (await store.readMemoryIndexSnapshot(agent)) !== null
    : false
  const providedKeys = new Set(bundle.files.map((file) => file.key))

  let written = 0
  for (const file of bundle.files) {
    if (file.key === MEMORY_INDEX_KEY) {
      await store.writeMemoryIndex(agent, file.content)
    } else {
      await store.writeTopicMemory(agent, file.key, file.content)
    }
    written++
  }

  let removed = 0
  if (options.replace) {
    for (const topic of topicsBefore) {
      if (providedKeys.has(topic)) {
        continue
      }
      if (await store.deleteTopicMemory(agent, topic)) {
        removed++
      }
    }

    if (hasIndexBefore && !providedKeys.has(MEMORY_INDEX_KEY)) {
      if (await store.deleteMemoryIndex(agent)) {
        removed++
      }
    }
  }

  return { written, removed }
}

export async function importAgentMemoryMarkdown(
  store: AsyncMarkdownStore & Partial<Pick<AgentMemoryStore, 'importMarkdown'>>,
  agent: MemoryAgent,
  input: unknown,
  options: AgentMemoryMarkdownImportOptions = {}
): Promise<AgentMemoryMarkdownImportResult> {
  const bundle = parseAgentMemoryMarkdownBundle(input)
  if (typeof store.importMarkdown === 'function') {
    return store.importMarkdown(agent, input, options)
  }
  return importParsedAgentMemoryMarkdown(store, agent, bundle, options)
}
