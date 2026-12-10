import {
  readAvatarAppearance,
  type Agent,
  type AgentPermissionMode,
  type AvatarAppearance,
  type EngineKind,
  type TurnReasoning
} from '@cowoo/shared'

export interface ProfileMemory {
  agent: Agent
  identityMd: string
  memoryIndexMd: string
  topics: string[]
}

export interface AgentProfileState {
  readonly assignManager: boolean
  readonly name: string
  readonly avatar: AvatarAppearance
  readonly engine: EngineKind | undefined
  readonly model: string | null
  readonly reasoning: TurnReasoning | null
  readonly permissionMode: AgentPermissionMode | null
  readonly identity: string
  readonly scope: string
  readonly ready: boolean
  readonly saving: boolean
  readonly archiveError: 'busy' | 'failed' | null
  readonly error: string
}

export type AgentProfileAction =
  | { type: 'loaded'; data: ProfileMemory }
  | { type: 'load_error'; error: string }
  | { type: 'patch'; patch: Partial<AgentProfileState> }
  | { type: 'submit_start' }
  | { type: 'submit_done'; data?: ProfileMemory }
  | { type: 'submit_error'; error?: string; archiveError?: 'busy' | 'failed' | null }

export function createInitialAgentProfileState(
  original: Agent | undefined,
  isNew: boolean
): AgentProfileState {
  return {
    assignManager: false,
    name: original?.name ?? '',
    avatar: readAvatarAppearance(original?.config.avatar),
    engine: original?.engine,
    model: original?.model ?? null,
    reasoning: original?.reasoning ?? null,
    permissionMode: original?.permissionMode ?? null,
    identity: '',
    scope: '',
    ready: isNew,
    saving: false,
    archiveError: null,
    error: ''
  }
}

export function agentProfileReducer(
  state: AgentProfileState,
  action: AgentProfileAction
): AgentProfileState {
  switch (action.type) {
    case 'loaded':
      return { ...state, ...profileFields(action.data), ready: true, error: '' }
    case 'load_error':
      return { ...state, error: action.error }
    case 'patch':
      return { ...state, ...action.patch }
    case 'submit_start':
      return { ...state, saving: true, error: '', archiveError: null }
    case 'submit_done':
      return {
        ...state,
        saving: false,
        assignManager: false,
        ...(action.data ? profileFields(action.data) : {})
      }
    case 'submit_error':
      return {
        ...state,
        saving: false,
        ...(action.error !== undefined ? { error: action.error } : {}),
        ...(action.archiveError !== undefined ? { archiveError: action.archiveError } : {})
      }
  }
}

function profileFields(data: ProfileMemory) {
  return {
    name: data.agent.name,
    avatar: readAvatarAppearance(data.agent.config.avatar),
    engine: data.agent.engine,
    model: data.agent.model,
    reasoning: data.agent.reasoning ?? null,
    permissionMode: data.agent.permissionMode ?? null,
    identity: data.identityMd,
    scope: data.agent.scopeSummary
  }
}

// Memory autosaves independently, so it never counts toward unsaved profile changes.
export function isProfileDirty(
  state: AgentProfileState,
  baseline: ProfileMemory | null,
  isManager: boolean
): boolean {
  if (!baseline || !state.ready) return false
  const saved = profileFields(baseline)
  return (
    state.name !== saved.name ||
    JSON.stringify(state.avatar) !== JSON.stringify(saved.avatar) ||
    state.engine !== saved.engine ||
    state.model !== saved.model ||
    JSON.stringify(state.reasoning) !== JSON.stringify(saved.reasoning) ||
    state.permissionMode !== saved.permissionMode ||
    state.identity !== saved.identity ||
    state.scope !== saved.scope ||
    (state.assignManager && !isManager)
  )
}
