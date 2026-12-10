import type { Agent, Thread, UpdateThreadAgentOptionsInput } from '@cowoo/shared'
import type { DatabaseSync } from 'node:sqlite'

export function updateThreadAgentOptionsRow(
  db: DatabaseSync,
  existing: Thread | null,
  agent: Agent | null,
  input: UpdateThreadAgentOptionsInput
): boolean {
  if (!existing || !agent) return false
  const nextOverrides = { ...existing.agentOverrides }
  const nextEntry = { ...nextOverrides[input.agentId] }
  if (input.model !== undefined) {
    if (input.model === agent.model) delete nextEntry.model
    else nextEntry.model = input.model
  }
  if (input.permissionMode !== undefined) {
    if (input.permissionMode === (agent.permissionMode ?? null)) delete nextEntry.permissionMode
    else nextEntry.permissionMode = input.permissionMode
  }
  if (
    Object.prototype.hasOwnProperty.call(nextEntry, 'model') ||
    Object.prototype.hasOwnProperty.call(nextEntry, 'permissionMode')
  ) {
    nextOverrides[input.agentId] = nextEntry
  } else {
    delete nextOverrides[input.agentId]
  }
  const serialized = Object.keys(nextOverrides).length > 0 ? JSON.stringify(nextOverrides) : null
  db.prepare('UPDATE threads SET agent_overrides_json = ?, updated_at = ? WHERE id = ?').run(
    serialized,
    Date.now(),
    existing.id
  )
  return true
}
