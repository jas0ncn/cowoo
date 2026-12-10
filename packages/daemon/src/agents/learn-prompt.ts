import { agentMentionPattern } from '@cowoo/shared'

export function buildLearnPrompt(agentName: string, userDirection: string): string {
  const focus = userDirection.trim()
  return [
    `[Cowoo /learn task for "${agentName}"]`,
    `User direction: ${focus}`,
    '',
    'Instructions:',
    '1. Explore the relevant files and structure inside the project workspace directories.',
    '2. Call the Cowoo MCP tool `update_identity` with a concise 1-line `scope_summary` (<= 160 chars) and a clear `identity_md` defining the responsibilities established by the user, ownership boundaries, and conventions. If the intended role is unclear, ask the user before assigning yourself ownership.',
    '3. Call the Cowoo MCP tool `write_memory` with `topic="index"` to refresh the existing `MEMORY.md` map with verified, reusable paths, commands, and architecture notes (and optionally update detailed topic notes). Use repository-relative paths so notes work across thread workspaces.',
    '4. Reply with a brief summary of your role and what you learned so the user can review or refine it.'
  ].join('\n')
}

export function extractLearnCommand(content: string, agentNames: string[]): string | null {
  const pattern = agentMentionPattern(agentNames)
  const strippedMentions = (
    pattern ? content.replace(new RegExp(`${pattern.source}[,，]?`, pattern.flags), ' ') : content
  ).trim()
  const match = strippedMentions.match(/^\/learn(?:\s+([\s\S]+))?$/i)
  if (!match) {
    return null
  }
  return (
    match[1]?.trim() || 'Inspect the project workspace and define your role and key conventions.'
  )
}
