// Agent names are identifiers, not translated copy. The desktop app only accepts letters, digits,
// spaces, hyphens, and underscores (CreateAgentInputSchema in packages/shared), so mockups use Latin
// names in every language, exactly like a real project would.
export const AGENTS = {
  lead: 'Lead',
  research: 'Research',
  product: 'Product',
  ops: 'Operations'
} as const

export const TEAM_MEMBER_NAMES = {
  product: ['PM', 'Designer', 'Engineer'],
  research: ['Scout', 'Analyst', 'Editor'],
  ops: ['Campaigns', 'Support', 'Reports']
} as const

/** Default avatar text for a Latin agent name: its first two letters. */
export function avatarText(name: string): string {
  return name.slice(0, 2).toUpperCase()
}

/** The Lead's role line as the daemon writes it (packages/daemon/src/prompts/project-manager.ts). */
export const LEAD_SCOPE = 'Manages project planning, teammate setup, and workspace coordination.'
