import type { Agent } from '@cowoo/shared'

export const TOPIC_SLUG_PATTERN = /^(?!memory$|index$)[a-z0-9][a-z0-9_-]{0,63}$/
export const MEMORY_INDEX_KEY = 'index'
export const MEMORY_INDEX_ASSET_KEY = 'MEMORY.md'

export type MemoryAgent = Pick<Agent, 'id' | 'scope' | 'projectId'>

export function normalizeTopicKey(topic: string): string {
  const normalized = topic.trim().toLowerCase()
  if (!TOPIC_SLUG_PATTERN.test(normalized)) {
    throw new Error(`Invalid memory topic name: ${topic}`)
  }
  return normalized
}

export function normalizeMemoryEntryKey(key: string): string {
  if (key === MEMORY_INDEX_KEY) {
    return MEMORY_INDEX_KEY
  }
  return normalizeTopicKey(key)
}

export function memoryEntryTitle(key: string): string {
  return key === MEMORY_INDEX_KEY ? MEMORY_INDEX_ASSET_KEY : `${key}.md`
}

export function memoryEntryScope(agent: MemoryAgent): string | undefined {
  return agent.scope === 'global' ? undefined : (agent.projectId ?? undefined)
}

export function memoryTopicKeyFromAssetKey(assetKey: string): string {
  const base = assetKey.endsWith('.md') ? assetKey.slice(0, -3) : assetKey
  return normalizeTopicKey(base)
}
