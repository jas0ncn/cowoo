import type {
  AgentPermissionMode,
  EngineKind,
  InteractionResponseInput,
  MessageImageMimeType,
  TransportKind,
  UnifiedAgentEvent
} from '@cowoo/shared'

export interface AgentTurnImageAttachment {
  readonly name: string
  readonly mimeType: MessageImageMimeType
  readonly path: string
}

export type EngineNodeExecutableResolver = (
  engine: EngineKind,
  signal?: AbortSignal
) => Promise<string | undefined>

export interface SessionHandle {
  readonly transport: TransportKind
  readonly engine: EngineKind
  readonly nativeSessionId: string
}

export interface EngineMcpStdioSpec {
  readonly name: string
  readonly command: string
  readonly args: readonly string[]
  readonly env: Record<string, string>
  readonly autoApproveTools?: readonly string[]
  /**
   * Strictly read-only, caller-scoped tools (such as thread attachment readers)
   * that may be auto-approved even in `ask` / `accept-edits` permission modes.
   */
  readonly alwaysAutoApproveTools?: readonly string[]
}

export interface EngineSession {
  resource?: { close(): void | Promise<void> }
  invalidate(): void
}

export interface AgentTurnInput {
  readonly inferenceOnly?: boolean
  readonly session?: EngineSession
  readonly turnKey?: string
  readonly engine: EngineKind
  readonly workspaceMountPaths?: readonly string[]
  /** Local folder references attached to this turn; never copied into attachments/. */
  readonly attachedFolderPaths?: readonly string[]
  /** Hosted thread attachment snapshots; read-only for the agent. */
  readonly readonlyAttachmentDir?: string
  readonly singleMountName?: string
  readonly cwd: string
  readonly forkAt?: string
  readonly forkSession?: boolean
  readonly prompt: string
  readonly images?: readonly AgentTurnImageAttachment[]
  readonly systemContext: string
  readonly resumeHandle?: SessionHandle
  readonly nativeSessionDirectory?: string
  readonly mcpServers?: readonly EngineMcpStdioSpec[]
  readonly env?: Record<string, string>
  readonly effort?: string
  readonly model?: string | null
  readonly executableOverride?: string
  readonly extraArgs?: readonly string[]
  readonly permissionMode?: AgentPermissionMode
  readonly signal: AbortSignal
}

export type SteerTurnResult = 'accepted' | 'rejected' | 'uncertain'

export interface AgentEngineAdapter {
  readonly transport: TransportKind
  runTurn(input: AgentTurnInput): AsyncIterable<UnifiedAgentEvent>
  respondInteraction(requestId: string, response: InteractionResponseInput): Promise<void>
  steerTurn?(
    turnKey: string,
    prompt: string,
    cwd: string,
    images?: readonly AgentTurnImageAttachment[]
  ): Promise<SteerTurnResult>
}
