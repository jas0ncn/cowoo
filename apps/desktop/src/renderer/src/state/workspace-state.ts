import type {
  Agent,
  DaemonRuntimeInfo,
  CreateProjectAgentInput,
  CreateProjectInput,
  CreateProjectResult,
  LocalThreadWorkspaceInput,
  Project,
  Thread,
  ThreadStatus,
  UpdateAgentInput,
  UpdateProjectInput,
  UpdateThreadAgentOptionsInput,
  UpdateThreadInput
} from '@cowoo/shared'
import type { TaskThreadDraft } from './workspace-thread-drafts'
export interface WorkspaceState {
  bootstrapped: boolean
  daemon: DaemonRuntimeInfo | null
  connectionError: string | null
  projects: Project[]
  expandedProjectIds: Set<string>
  expandedThreadListProjectIds: Set<string>
  expandedArchivedProjectIds: Set<string>
  activeProjectId: string | null
  agentsByProject: Record<string, Agent[]>
  threadsByProject: Record<string, Thread[]>
  pendingDirectAgentId: string | null
  openDirectChat(projectId: string, agentId: string): void
  ensureDirectThread(projectId: string, agentId: string): Promise<Thread>
  activeThreadId: string | null
  taskThreadDrafts: Record<string, TaskThreadDraft>
  openTaskThreadDraft(projectId: string, localWorkspace?: LocalThreadWorkspaceInput): void
  updateTaskThreadDraftAgent(projectId: string, input: UpdateThreadAgentOptionsInput): Promise<void>
  ensureTaskDraftThread(projectId: string): Promise<Thread>
  finishTaskThreadDraft(thread: Thread): void
  discardEmptyTaskDraftThread(thread: Thread): Promise<void>

  bootstrap(): Promise<void>
  loadProjectChildren(projectId: string): Promise<void>
  reorderProject(fromId: string, toId: string, after: boolean): void
  toggleProject(projectId: string): Promise<void>
  toggleProjectThreadList(projectId: string): void
  toggleProjectArchivedList(projectId: string): void
  expandProjectArchivedList(projectId: string): void
  openChief(): void
  selectThread(projectId: string, threadId: string): void
  createProject(input: CreateProjectInput): Promise<CreateProjectResult>
  updateProject(projectId: string, input: UpdateProjectInput): Promise<Project | null>
  createThread(
    projectId: string,
    title?: string,
    draft?: string,
    localWorkspace?: LocalThreadWorkspaceInput
  ): Promise<Thread | null>
  branchThread(sourceThreadId: string, sourceMessageId: string): Promise<Thread | null>
  archiveThread(thread: Thread): Promise<Thread | null>
  unarchiveThread(
    thread: Pick<Thread, 'id' | 'projectId'>,
    options?: { readonly restorePinned?: boolean; readonly select?: boolean }
  ): Promise<Thread | null>
  deleteThread(thread: Thread): Promise<void>
  removeThread(projectId: string, threadId: string): void
  updateThread(threadId: string, patch: UpdateThreadInput): Promise<Thread | null>
  updateThreadAgentOptions(
    threadId: string,
    patch: UpdateThreadAgentOptionsInput
  ): Promise<Thread | null>
  createAgent(
    projectId: string,
    input: CreateProjectAgentInput & { welcomeMessage: string }
  ): Promise<{ agent: Agent; thread: Thread }>
  updateAgentOptions(
    agentId: string,
    projectId: string | null,
    patch: Pick<UpdateAgentInput, 'model' | 'permissionMode'>
  ): Promise<void>
  setAgentArchived(agentId: string, archived: boolean): Promise<Agent>
  reorderProjectAgents(projectId: string, activeAgentIds: readonly string[]): Promise<void>
  applyProjectAgentOrder(projectId: string, agentIds: readonly string[]): void
  upsertAgent(agent: Agent): void
  upsertThread(thread: Thread): void
  updateThreadStatus(threadId: string, status: ThreadStatus): void
}
