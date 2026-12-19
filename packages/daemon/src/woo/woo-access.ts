import type { WooOperationName } from '@cowoo/shared'
import type { DatabaseSync } from 'node:sqlite'
import type { TurnCallerContext } from '../auth/turn-credentials.js'
import { WOO_PLAN_OPERATIONS, WOO_THREAD_ID, WOO_AGENT_ID } from '@cowoo/shared'
import { WOO_STORAGE_PROJECT_ID, isWooScope } from './woo-identity.js'
import { PrivateInquiryStore } from './private-inquiry-store.js'
import { isProjectManager } from '../mcp/cowoo-mcp-caller.js'

export const briefingTurns = new WeakMap<DatabaseSync, string>()
export type WooRole = 'briefing' | 'owner' | 'report' | 'patrol' | 'recipient' | 'manager'

export function wooRole(db: DatabaseSync, caller: TurnCallerContext): WooRole | undefined {
  if (isWooScope(caller)) {
    if (
      caller.threadId !== WOO_THREAD_ID ||
      caller.agentId !== WOO_AGENT_ID ||
      caller.projectId !== WOO_STORAGE_PROJECT_ID
    )
      return
    const row = db
      .prepare(`SELECT m.turn_anchor, t.state, t.source_message_id, u.sender_type
      FROM messages m LEFT JOIN woo_turns t ON t.response_message_id = m.id
      LEFT JOIN messages u ON u.id = t.request_message_id AND u.thread_id = m.thread_id
      WHERE m.id = ? AND m.thread_id=? AND m.sender_agent_id=? AND m.sender_type='agent' AND m.status='streaming'`)
      .get(caller.sourceMessageId, caller.threadId, caller.agentId)
    if (!row) return
    if (briefingTurns.get(db) === caller.sourceMessageId) return 'briefing'
    if (!row.state) return row.turn_anchor ? 'patrol' : undefined
    if (row.state !== 'running') return
    if (row.source_message_id) return 'report'
    return row.sender_type === 'user' ? 'owner' : undefined
  }
  const session = new PrivateInquiryStore(db).sessionInfo(caller.threadId)
  if (session) {
    return session.recipientAgentId === caller.agentId && session.projectId === caller.projectId
      ? 'recipient'
      : undefined
  }
  if (isProjectManager(db, caller)) return 'manager'
}

const work: WooRole[] = ['owner', 'report', 'patrol']
const owner: WooRole[] = ['owner']
const audiences: Record<Exclude<WooOperationName, `plan_${string}`>, readonly WooRole[]> = {
  woo_work_overview: work,
  woo_match_agents: owner,
  woo_list_dispatches: work,
  woo_cancel_dispatch: owner,
  woo_search_work: work,
  woo_read_thread: work,
  woo_inspect_destination: owner,
  woo_work_upper_bound: work,
  woo_read_work_changes: work,
  woo_read_dispatch_receipt: work,
  woo_dispatch_work: owner,
  woo_retry_group_sync: owner,
  woo_create_work_thread: owner,
  woo_create_work_project: owner,
  woo_ensure_work_team: owner,
  woo_ask_private: owner,
  woo_mark_confidential: owner,
  woo_read_private_record: ['owner', 'report'],
  woo_cancel_private: owner,
  woo_retry_private: owner,
  woo_learn_preference: owner,
  woo_list_preferences: owner,
  woo_explain_preference: owner,
  woo_correct_preference: owner,
  woo_forget_preference: owner,
  woo_track_progress: work,
  woo_check_progress: ['patrol'],
  woo_observe: ['patrol'],
  woo_patrol_status: owner,
  woo_patrol_run: owner,
  woo_patrol_history: owner,
  publish_woo_update: ['report', 'patrol'],
  reply_to_woo: ['recipient'],
  read_source_thread: ['recipient'],
  report_to_woo: ['manager']
}

export function canUseWooAction(role: WooRole | undefined, action: string): boolean {
  if (action.startsWith('plan_'))
    return (
      role === 'owner' &&
      (action === 'plan_preview' || WOO_PLAN_OPERATIONS.some((op) => op.name === action))
    )
  return Boolean(
    role &&
    Object.hasOwn(audiences, action) &&
    audiences[action as keyof typeof audiences].includes(role)
  )
}
