import type { WooRole } from '../woo/woo-access.js'
import type { WooOperationName } from '@cowoo/shared'
import type { AgentPermissionMode } from '@cowoo/shared'
import type { TurnCallerContext } from './turn-credentials.js'

export type AgentRouteScope = 'none' | 'project' | 'thread' | 'self_agent' | 'project_thread'
export type AgentRouteEffect = 'read' | 'mutate'
export type AgentRouteApproval = 'none' | 'in_ask_mode' | 'always'

export interface AgentPolicyEvalContext {
  readonly caller: TurnCallerContext
  readonly permissionMode: AgentPermissionMode
  readonly browserEnabled: boolean
  readonly isManager: boolean
  readonly isDirect: boolean
  readonly isHidden: boolean
  readonly wooRole?: WooRole
  readonly isWooSession?: boolean
  readonly isCollaborator: boolean
  readonly isRemoteOrigin: boolean
  readonly isActiveTurn: boolean
  readonly isHumanTriggered: boolean
  readonly nativeGroupBotId?: string
  readonly hasAttachments: boolean
  readonly hasAuthorizedSessions: boolean
}

export interface AgentRoutePolicy {
  readonly memoryAccess?: 'both' | 'owner' | 'woo' | 'agent'
  readonly wooAction?: WooOperationName | 'list'
  readonly capabilityId: string
  readonly scope: AgentRouteScope
  readonly effect: AgentRouteEffect
  readonly requireManager?: boolean
  readonly disallowDirect?: boolean
  readonly disallowHidden?: boolean
  readonly requireNativeGroupBot?: boolean
  readonly disallowCollaborator?: boolean
  readonly disallowRemoteOrigin?: boolean
  readonly requireActiveTurn?: boolean
  readonly requireHumanTriggered?: boolean
  readonly requireBrowserEnabled?: boolean
  readonly approval?: AgentRouteApproval
  readonly visibleWhen?: (ctx: AgentPolicyEvalContext) => boolean
}
