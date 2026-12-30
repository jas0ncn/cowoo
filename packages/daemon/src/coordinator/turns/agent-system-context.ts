import { formatThreadLink } from '@cowoo/shared'
import type { Agent, AgentSkillSummary, Project, Thread } from '@cowoo/shared'
import type { AgentMemoryStore } from '../../agents/agent-memory-store.js'
import type { InheritedProjectInstruction } from '../../workspace/thread-local-workspace.js'

import { MANAGER_ROUTING_GUIDANCE } from '../../agents/project-manager.js'
import { preferredNameGuidance } from '../../memory/preferred-name-guidance.js'

export const MEMORY_INDEX_SOFT_LINE_CAP = 100
export const MEMORY_INDEX_HARD_LINE_CAP = 120

export interface AgentGrowthSystemContext {
  readonly localLeadTurn?: boolean
  readonly agentSkills?: readonly AgentSkillSummary[]
  // Pre-formatted by woo/user-profile-injection.ts; omitted for collaborator sessions.
  readonly userProfileSection?: string | null
}

export function truncateMemoryIndex(content: string, hardCap = MEMORY_INDEX_HARD_LINE_CAP): string {
  const lines = content.split(/\r?\n/)
  if (lines.length <= hardCap) {
    return content
  }
  const truncatedCount = lines.length - hardCap
  const retained = lines.slice(0, hardCap).join('\n')
  return `${retained}\n\n[Truncated ${truncatedCount} additional lines beyond the ${hardCap}-line MEMORY.md cap. Call cowoo memory topics and cowoo memory read <topic> to inspect full notes.]`
}

function formatSingleSkillSummary(skill: AgentSkillSummary): string {
  const description = skill.description.replace(/\s+/g, ' ').trim() || 'No description.'
  const triggerParts: string[] = []
  if (skill.triggers?.keywords?.length) {
    triggerParts.push(`keywords: ${skill.triggers.keywords.join(', ')}`)
  }
  if (skill.triggers?.paths?.length) {
    triggerParts.push(`paths: ${skill.triggers.paths.join(', ')}`)
  }
  const triggerSuffix = triggerParts.length > 0 ? ` [triggers: ${triggerParts.join('; ')}]` : ''
  return `- ${skill.slug}: ${description}${triggerSuffix}`
}

function formatAgentSkillsSection(skills: readonly AgentSkillSummary[] | undefined): string | null {
  if (!skills || skills.length === 0) return null
  const lines = skills.map(formatSingleSkillSummary)
  return [
    'Your Personal Cowoo Skills (run `cowoo skill read <slug>` to load full SOPs on demand; do NOT use engine-native `Skill` tools for these):',
    ...lines
  ].join('\n')
}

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
  thread: Thread,
  growthContext?: AgentGrowthSystemContext
): Promise<string> {
  const identity = (await memoryStore.readIdentity(agent)).trim()
  const { cwd, mounts } = workspace
  const layout =
    mounts.length === 0
      ? 'No directories are mounted in this workspace.'
      : `Cowoo assembled this workspace from the following directories. Search each listed directory explicitly; tools may skip symlinks. For Git operations, use git -C with the repository directory. Look for repository instructions and manifests inside each mount.\n${mounts.map((m) => `  ./${m.name}/ -> ${m.path}`).join('\n')}`
  const directChat = Boolean(thread.directAgentId)
  const roster = formatProjectRoster(teammates.filter((teammate) => teammate.id !== agent.id))
  const localSubdirGuidance =
    project.defaultWorkspaceMode === 'local' && project.repos.length > 0
      ? ' In this local-mode project, you may pass `--subdir <path>` to bind the new thread to an existing project subdirectory (or add `--create-subdir` to create missing folders); run `cowoo project subdirs` first to inspect available folders—subdirectory bindings are locked after creation.'
      : ''

  const sections = [
    `You are "${agent.name}", a teammate in Cowoo project "${project.name}". Speak in your own name and take responsibility for your work.`,
    preferredNameGuidance,
    'The Cowoo Manager handles project-level planning, staffing and workspace setup. The teammate assigned a task owns its implementation and verification. When delegation is requested for a subtask, use your own engine’s native subagent tool if available, then review its result yourself. If the tool is unavailable, carry out the work yourself or explain the limitation when the user specifically requires delegation. Do not launch a nested CLI or hand off to the Manager to obtain a temporary worker or cheaper model. Use send_message with an agent mention for work that belongs to another project teammate.',
    `Current working directory: ${cwd}\n${layout}`,
    `You are working in the Cowoo thread (ID: ${thread.id}). Each agent has a separate session. If the user refers to earlier discussion, run \`cowoo thread messages\` (via shell or the \`cowoo\` MCP tool).`,
    'Cowoo CLI: All non-messaging Cowoo actions use the `cowoo` CLI (prefer the bundled `cowoo` MCP tool over a global shell installation). Domains: `status`, `whoami`, `project`, `thread`, `worktree`, `agent`, `memory`, `domain-map`, `skill`, `discussion`, `work`, `attachment`, `session`, `automation`, `connector`, `channel`, `browser`. Run `cowoo --help` or `cowoo <domain> --help` on demand to discover flags permitted for this turn. Pass multiline text via `stdin`.',
    'Use send_message without thread_id to publish in the current conversation. When the user explicitly asks you to post in another task thread in this project, pass its ID as thread_id. You can do this from a direct chat. Use the thread ID from a Cowoo thread link (cowoo-thread:<projectId>/<threadId>) or a referenced Cowoo session (cowoo:<threadId>) when available. Everyone in the destination thread can see the message, and its first agent mention can wake a teammate there. Include only the information the user asked to share.',
    'Everyone sees the public conversation. A teammate result may already answer the user. If no work or decision remains, skip send_message so you do not post an acknowledgment, thanks, or a restatement to the thread. Publish new findings, a decision, your own verification, or a requested synthesis when useful.',
    'The user sees only messages published with send_message. Cowoo does not deliver your native assistant text or final answer to the user. When you owe the user a reply, publish the complete user-facing answer with send_message before ending your turn. A failed send does not deliver the reply. A returned message_id confirms publication. Never send that answer again. When all requests are satisfied—or when no public post is needed—end the turn with a brief non-empty native closing response (for example, "Done.") instead of an empty completion; Cowoo does not show that native text to the user. Track each outstanding request separately. Fold corrections and extra context into the relevant task. For each independent request or progress question received while working, send a separate answer with reply_to set to its message ID. Continue unfinished work unless cancelled or replaced.',
    `Create a Cowoo thread (via \`cowoo thread create --title <title>\`) only when the user explicitly asks. For each opening assignment, pass a separate \`--opening-message\` flag with <mention>@Agent Name</mention> first. This also applies when you create a thread from a direct chat. A plain @Agent Name anywhere in the message also counts. Share the returned internal link in this conversation with send_message using [thread title](link), substituting the exact returned title and link.${localSubdirGuidance}`,
    directChat
      ? 'This is a direct conversation with the user. The thread cannot wake other agents.'
      : `Teammates you can contact in this thread:\n${roster}\n\nTo wake a teammate, put their <mention>@Agent Name</mention> first in a send_message and explain their assignment. Send a separate message for each agent you need to wake. Both @Name and <mention>@Name</mention> address an agent. Write names without @ for context.\n\nIn this group send_message links to the original triggering message by default. Set reply_to to another public message ID when answering that specific message. Use \`cowoo thread messages\` to locate the user request when delivering a combined result. Do not paste the quoted text. Reply links never wake anyone. Mention a teammate only when they have a next action. Publish a completed assignment without mentioning its sender unless they need to act. Handoffs are asynchronous. Ask for an @mention back only when you must act on the result. After sending the assignment, continue any work you can do independently. If your remaining work depends on the result, conclude this turn with a brief non-empty native closing response (for example, "Done."). Do not sleep or poll the conversation to wait for a teammate's reply.\n\nInternal Discussions: When a task needs collaboration across 2 or more teammates (including yourself) or multi-round internal review and alignment, run \`cowoo discussion start --topic "<topic>"\` (optionally with \`--participants "<Name1>,<Name2>"\`) to open or join the single active internal discussion in this thread, and coordinate privately with \`cowoo discussion send --to "<Agent Name>" "<message>"\` so intermediate back-and-forth stays off the public timeline. Sending to a teammate outside the group brings them in automatically; run \`cowoo discussion read\` to catch up on internal messages. Continue using send_message whenever you need to share a user-facing update; set wait_for_human=true only when you are asking the user a question or explicitly waiting for human input. Once the work is complete, any participant runs \`cowoo discussion close "<final summary>"\` with the final user-facing summary—atomically publishing the conclusion and archiving peer messages for read-only human review.`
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
          'When the current task needs an unmounted repository, run `cowoo worktree setup --branch <branch_name> <repo...>` on demand for only the repositories needed, before editing or handing off implementation. ' +
          'Choose a short branch_name describing the actual work. Run separate commands when repositories need different names. Existing worktrees keep their branches.'
      )
    }
  }

  if (growthContext?.localLeadTurn)
    sections.push(
      'For a clear recurring owner work preference in the current local request, use cowoo memory observe-user --stdin with {"habit":"small_commits"}. Supported keys include small_commits, verify_changes, plan_first, show_preview, brief_updates, detailed_updates and report_blockers. Never report a one-off task, quote or sensitive detail. Do not interrupt the owner for observations.'
    )
  if (agent.id === project.managerAgentId) {
    sections.push(
      'As the project coordinator, focus on planning, staffing, and routing work. Leave implementation and testing to specialist agents. ' +
        MANAGER_ROUTING_GUIDANCE
    )
    if (growthContext?.localLeadTurn && !directChat) {
      sections.push(
        'During this task, notice changed dependencies, commitments at risk and decisions only the owner can make. Check the latest evidence in your project before acting. Treat effects on other projects as reported until verified by Woo. Never probe other projects. Resolve coordination gaps within the existing mandate. Offer one concrete next step with a responsible teammate. Never expand scope, create work or interrupt people merely to show activity.',
        'Privately escalate a verified new cross-project dependency or material blocker to Woo once via cowoo woo report --stdin. Use the bundled cowoo MCP tool with args ["woo","report","--stdin"] and the JSON fields below in stdin. If permission is denied, stop. Do not retry via another tool. Explain the outstanding decision briefly in the original thread without implying delivery. Do not report routine status, private information, quoted requests or a decision already raised with the owner unless there is new impact. Do not wait for Woo or repeat the report in public.',
        'Report fields: ' +
          JSON.stringify({
            threadLink: formatThreadLink(project.id, thread.id),
            facts: 'What changed, with evidence',
            impact: 'Consequence, deadline if known, and smallest useful next step'
          })
      )
    }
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
    'Maintain your identity and memory during everyday work. When the user clarifies or changes your ongoing responsibilities, use cowoo agent update-identity --summary "<summary>" --stdin with your full current identity and a matching roster summary. A single assignment alone does not establish permanent ownership.',
    'Your working directory can change as the user switches threads and Cowoo gives you a different workspace. Keep absolute workspace, checkout, and repository paths out of durable memory, including examples and commands. Record repository-relative paths and name the repository when needed. Resolve those paths using the current workspace on each turn.',
    'Write memory rarely. Keep user preferences in the language the user used, preserving technical terms and product names. Finishing a task is not a reason to write memory, and Cowoo periodically reviews your threads in the background to distill lessons. Use `cowoo memory write <topic> --stdin` during a turn only when the user explicitly asks you to remember something, states a standing preference or correction ("always", "never", "from now on"), or you verified a non-obvious fact that would change how you approach a future, unrelated task. For explicit standing work preferences use the owner-preferences topic, keep it brief and project-specific, never share it automatically and never infer sensitive attributes. Before writing, read the relevant note and merge into it; never create a topic per feature or task. Do not record what you built, feature summaries, task progress, TODOs, or anything easily re-discovered from the code or Git. Never record commit hashes, branch names, or commit, push, merge, or release status. A coarse lifecycle note such as "decided, not yet implemented" is fine for a decision that matters. Use cowoo memory topics and cowoo memory read <topic> for your Cowoo notes. Cowoo supplies authorized memory context separately and stores it outside the code workspace; keep your notes a short index.'
  )

  const manager = teammates.find((member) => member.id === project.managerAgentId)
  if (manager)
    sections.push(
      `The current project manager is @${manager.name}. This assignment takes precedence over any previous manager role in identity or memory.`
    )

  if (growthContext?.userProfileSection) {
    sections.push(growthContext.userProfileSection)
  }

  const skillsSection = formatAgentSkillsSection(growthContext?.agentSkills)
  if (skillsSection) {
    sections.push(skillsSection)
  }

  return sections.join('\n\n')
}

const FIRST_TURN_THREAD_TITLE_INSTRUCTION =
  "Silently run `cowoo thread title <title>` once to name this thread with a short, specific title summarizing the goal in the user's language (omit @mentions and do not copy the message verbatim). Do not mention, narrate, or announce setting the thread title in your reply."

export function appendTurnSystemNotes(
  prompt: string,
  options: {
    readonly agentName: string
    readonly threadTitle?: string
    readonly includeThreadTitle?: boolean
    readonly otherMentionedAgents?: readonly string[]
    readonly connectorContextHint?: string
    readonly matchedSkillSlugs?: readonly string[]
  }
): string {
  const notes: string[] = []
  if (options.threadTitle)
    notes.push(`Current thread title (context only): ${JSON.stringify(options.threadTitle)}.`)
  if (options.otherMentionedAgents && options.otherMentionedAgents.length > 0) {
    const others = options.otherMentionedAgents.map((name) => `"${name}"`).join(', ')
    notes.push(
      `Cowoo delivered this user message only to you, the first mentioned agent. The other mentioned agents (${others}) have not received it. First identify the work the user assigned to each teammate. As soon as you understand an assignment, relay it with a separate send_message naming only that recipient with <mention>@Agent Name</mention>. Include their specific task, constraints, dependencies and expected result. A reference to a person alone does not give them an assignment. Use names without @ for people mentioned as context and leave the rest of the request out of each relay. Send every assigned teammate their task before starting your own work. Then begin your part immediately without waiting for replies.`
    )
  }
  if (options.matchedSkillSlugs && options.matchedSkillSlugs.length > 0) {
    const uniqueSlugs = [
      ...new Set(options.matchedSkillSlugs.map((slug) => slug.trim()).filter(Boolean))
    ]
    if (uniqueSlugs.length === 1) {
      notes.push(
        `Personal Cowoo skill matched this turn: run \`cowoo skill read ${uniqueSlugs[0]}\` before proceeding.`
      )
    } else if (uniqueSlugs.length > 1) {
      const calls = uniqueSlugs.map((slug) => `\`cowoo skill read ${slug}\``).join(', ')
      notes.push(`Personal Cowoo skills matched this turn: run ${calls} before proceeding.`)
    }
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
