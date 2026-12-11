import { agentMentionPattern, displayStructuredAgentMentions } from '@cowoo/shared'

export interface BuildLearnPromptOptions {
  readonly isProjectManager?: boolean
  readonly incremental?: boolean
  readonly missingPaths?: readonly string[]
}

export interface DistillCommandMatch {
  readonly focus?: string
}

function stripLeadingAgentMentions(content: string, agentNames: readonly string[]): string {
  const displayed = displayStructuredAgentMentions(content)
  const pattern = agentMentionPattern(agentNames)
  return (
    pattern
      ? displayed.replace(new RegExp(`${pattern.source}[,，]?`, pattern.flags), ' ')
      : displayed
  ).trim()
}

export function buildLearnPrompt(
  agentName: string,
  userDirection: string,
  options: BuildLearnPromptOptions = {}
): string {
  const focus = userDirection.trim()
  const isProjectManager = Boolean(options.isProjectManager)
  const incremental = Boolean(options.incremental)
  const missingPaths = options.missingPaths?.map((path) => path.trim()).filter(Boolean) ?? []

  const domainMapStep = isProjectManager
    ? incremental
      ? `2. Call \`read_domain_map\` to inspect the existing project \`DOMAIN_MAP.md\`, verify any stale or moved entries${missingPaths.length > 0 ? ` (especially: ${missingPaths.map((path) => `\`${path}\``).join(', ')})` : ''}, and call \`write_domain_map\` to refresh only the outdated sections while preserving accurate knowledge.`
      : '2. Call `read_domain_map` and then call `write_domain_map` to populate or refresh the shared project `DOMAIN_MAP.md` with cross-repo layout, entry paths (using repository-relative paths in backticks), build/test commands, and domain-to-agent ownership.'
    : incremental
      ? `2. Call \`read_domain_map\` to orient yourself in the shared project \`DOMAIN_MAP.md\` and focus on verifying stale or missing paths${missingPaths.length > 0 ? ` (${missingPaths.map((path) => `\`${path}\``).join(', ')})` : ''}; call \`write_domain_map\` only if you discover updated or newly verified shared paths.`
      : '2. Call `read_domain_map` to orient yourself in the shared project `DOMAIN_MAP.md` first. Call `write_domain_map` only if you discover missing or newly verified shared repository paths or ownership details.'

  const identityStep =
    '3. Call the Cowoo MCP tool `update_identity` with a concise 1-line `scope_summary` (<= 160 chars) and a clear `identity_md` containing both `Ownership & Conventions` and an explicit `Out-of-Scope & Handoff Boundaries` section specifying which directories, domains, or changes must be handed off via `send_message` (`<mention>@Teammate</mention>`) rather than edited directly. If the intended role is unclear, ask the user before assigning yourself ownership.'

  const memoryStep =
    '4. Call the Cowoo MCP tool `write_memory` with `topic="index"` to keep `MEMORY.md` a concise index (under 100 lines) of verified, reusable paths, commands, and architecture notes, moving deep-dive details into topic notes (such as `pitfalls`, `decisions`, or `<topic>`). Use repository-relative paths so notes work across thread workspaces. Do not record commit hashes or commit/push status.'

  const replyStep =
    '5. Reply with a brief summary of your role, handoff boundaries, and what you learned so the user can review or refine it.'

  return [
    `[Cowoo /learn task for "${agentName}"]`,
    `User direction: ${focus}`,
    '',
    'Instructions:',
    incremental
      ? '1. Perform an incremental refresh across the relevant project workspace directories, prioritizing stale or changed areas rather than re-indexing unchanged files.'
      : '1. Explore the relevant files and structure inside the project workspace directories.',
    domainMapStep,
    identityStep,
    memoryStep,
    replyStep
  ].join('\n')
}

export function extractLearnCommand(content: string, agentNames: string[]): string | null {
  const stripped = stripLeadingAgentMentions(content, agentNames)
  const match = stripped.match(/^\/learn(?:\s+([\s\S]+))?$/i)
  if (!match) {
    return null
  }
  return (
    match[1]?.trim() || 'Inspect the project workspace and define your role and key conventions.'
  )
}

export function extractDistillCommand(
  content: string,
  agentNames: string[]
): DistillCommandMatch | null {
  const stripped = stripLeadingAgentMentions(content, agentNames)
  const match = stripped.match(/^\/distill(?:\s+([\s\S]+))?$/i)
  if (!match) {
    return null
  }
  const focus = match[1]?.trim()
  return focus ? { focus } : {}
}
