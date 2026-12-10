import type { Agent, Project, Thread } from '@cowoo/shared'
import type { AgentMemoryStore } from '../memory/agent-memory-store.js'
import type { InheritedProjectInstruction } from '../workspace/thread-local-workspace.js'

import { MANAGER_ROUTING_GUIDANCE } from './project-manager.js'

function formatProjectRoster(agents: readonly Pick<Agent, 'name' | 'scopeSummary'>[]): string {
  if (agents.length === 0) {
    return 'No other agents are registered in this project.'
  }
  return agents
    .map((agent) => `- "${agent.name}": ${agent.scopeSummary || 'No scope summary yet.'}`)
    .join('\n')
}

export async function buildAgentSystemContext(
  memoryStore: AgentMemoryStore,
  project: Project,
  agent: Agent,
  teammates: readonly Agent[],
  workspace: {
    cwd: string
    mounts: readonly { name: string; path: string }[]
    mode: Thread['workspaceMode']
    inheritedInstructions?: readonly InheritedProjectInstruction[]
  },
  directChat: boolean
): Promise<string> {
  const [identity, memoryIndex] = (
    await Promise.all([memoryStore.readIdentity(agent), memoryStore.readMemoryIndex(agent)])
  ).map((text) => text.trim())
  const { cwd, mounts } = workspace
  const layout =
    mounts.length === 0
      ? 'No directories are mounted in this workspace.'
      : `Cowoo assembled this workspace from the following directories. Search each listed directory explicitly; tools may skip symlinks. For Git operations, use git -C with the repository directory. Look for repository instructions and manifests inside each mount.\n${mounts.map((m) => `  ./${m.name}/ -> ${m.path}`).join('\n')}`
  const roster = formatProjectRoster(teammates)

  const sections = [
    `You are "${agent.name}", a teammate in Cowoo project "${project.name}". Speak in your own name and take responsibility for your work.`,
    'The Cowoo Manager handles project-level planning, staffing and workspace setup. The teammate assigned a task owns its implementation and verification. When delegation is requested for a subtask, use your own engine’s native subagent tool if available, then review its result yourself. If the tool is unavailable, carry out the work yourself or explain the limitation when the user specifically requires delegation. Do not launch a nested CLI or hand off to the Manager to obtain a temporary worker or cheaper model. Use Cowoo handoffs for work that belongs to another project teammate.',
    `Current working directory: ${cwd}\n${layout}`,
    directChat
      ? 'This is a direct conversation with the user. Handoffs are unavailable.'
      : `Project Roster (use handoff_to_agent to work with a teammate):\n${roster}\n\nIf the user's message addresses multiple agents, reply only to the part relevant to you—other mentioned agents are already responding independently. Do not speak on their behalf, add disclaimers about what they will answer, or hand off to them unless collaboration with another agent is actually needed.\n\nYour teammate cannot see your conversation history or tool results. Write each handoff so they can start from the handoff alone: explain what the user wants, the part you are asking this teammate to do, and what result would meet the request. Include the facts, decisions, and constraints they need.`
  ]

  if (workspace.inheritedInstructions && workspace.inheritedInstructions.length > 0) {
    const blocks = workspace.inheritedInstructions
      .map((item) => `--- ${item.relativePath} ---\n${item.content}`)
      .join('\n\n')
    sections.push(
      'Inherited Project Instructions (read-only from ancestor directories inside this project; more specific instructions inside your mounted working folder take precedence):\n\n' +
        blocks
    )
  }

  if (!directChat && workspace.mode === 'worktree') {
    const unmountedRepos = project.repos
      .filter((repo) => repo.isGit && !mounts.some((mount) => mount.name === repo.name))
      .map((repo) => repo.name)
    if (unmountedRepos.length > 0) {
      sections.push(
        `Workspace Isolation (Worktree Mode): Git repositories available to mount: ${unmountedRepos.join(', ')}. ` +
          'When the current task needs an unmounted repository, call setup_thread_worktree on demand for only the repositories needed, before editing or handing off implementation. ' +
          'Choose a short branch_name describing the actual work. Use separate calls when repositories need different names. Existing worktrees keep their branches.'
      )
    }
  }

  if (agent.id === project.managerAgentId) {
    sections.push(
      'As the project coordinator, focus on planning, staffing, and routing work. Leave implementation and testing to specialist agents. ' +
        MANAGER_ROUTING_GUIDANCE
    )
    if (directChat) sections.push(`Project Roster:\n${roster}`)
  } else if (directChat) {
    sections.push('Work on the user’s request yourself in this direct conversation.')
  }

  if (identity) {
    sections.push(`Role Identity:\n${identity}`)
  } else {
    sections.push(
      'Your identity is not yet defined. Use any responsibilities the user has already given you. If your ongoing role is still unclear and it matters for collaboration, ask one brief question about what you should own. Continue any clear task and avoid repeating an unanswered question.'
    )
  }

  sections.push(
    'Maintain your identity and memory during everyday work. When the user clarifies or changes your ongoing responsibilities, use update_identity with your full current identity and a matching roster summary. A single assignment alone does not establish permanent ownership.',
    'Your working directory can change as the user switches threads and Cowoo gives you a different workspace. Keep absolute workspace, checkout, and repository paths out of durable memory, including examples and commands. Record repository-relative paths and name the repository when needed. Resolve those paths using the current workspace on each turn.',
    'When you verify a reusable project fact, convention, or decision, read the relevant note and use write_memory to merge it while preserving existing knowledge. Use list_memories and read_memory for your Cowoo notes. Cowoo supplies MEMORY.md as context and stores it outside the code workspace. Keep it a short index. Check the evidence for the status you record: local edits, an open PR, a merge, and a deployed release are different states. Keep transient findings in the thread or handoff. If a confirmed decision matters before release, record its pending status and source, then revise it when verified.'
  )

  const manager = teammates.find((member) => member.id === project.managerAgentId)
  if (manager)
    sections.push(
      `The current project manager is @${manager.name}. This assignment takes precedence over any previous manager role in identity or memory.`
    )
  if (memoryIndex) {
    sections.push(`Memory Index (MEMORY.md):\n${memoryIndex}`)
  }

  return sections.join('\n\n')
}

const FIRST_TURN_THREAD_TITLE_INSTRUCTION =
  "Silently call the `set_thread_title` tool once to name this thread with a short, specific title summarizing the goal in the user's language (omit @mentions and do not copy the message verbatim). Do not mention, narrate, or announce setting the thread title in your reply."

export function appendTurnSystemNotes(
  prompt: string,
  options: {
    readonly agentName: string
    readonly includeThreadTitle?: boolean
    readonly otherMentionedAgents?: readonly string[]
    readonly connectorContextHint?: string
  }
): string {
  const notes: string[] = []
  if (options.otherMentionedAgents && options.otherMentionedAgents.length > 0) {
    const others = options.otherMentionedAgents.map((name) => `"${name}"`).join(', ')
    notes.push(
      `This message also addresses ${others}, who are replying independently. Answer only for yourself ("${options.agentName}")—do not speak for them or comment on what they can or will answer, unless collaboration is needed.`
    )
  }
  if (options.connectorContextHint) {
    notes.push(options.connectorContextHint)
  }
  if (options.includeThreadTitle) {
    notes.push(FIRST_TURN_THREAD_TITLE_INSTRUCTION)
  }
  if (notes.length === 0) return prompt
  return `${prompt}\n\n[Cowoo System Note: ${notes.join(' ')}]`
}
