import { WooPlanVerbs } from './woo-plan.js'
// Stable wire vocabulary for the CLI, scoped help and explicit daemon routes.
function operation<Name extends string>(
  name: Name,
  command: string,
  path: string,
  effect: 'read' | 'mutate',
  summary: string,
  method: 'GET' | 'POST' = 'POST'
) {
  const [domain, verb] = command.split(' ')
  return {
    name,
    domain: domain!,
    verb: verb!,
    command,
    path: '/api/woo/' + path,
    method,
    effect,
    summary,
    capabilityId: name.startsWith('plan_') ? 'woo.' + domain + '.' + verb : 'woo.' + verb
  }
}

export const WOO_PLAN_OPERATIONS = (['follow_up', 'reminder', 'briefing'] as const).flatMap(
  (kind) =>
    WooPlanVerbs.map((verb) => {
      const domain = kind.replace('_', '-')
      const read = ['list', 'get', 'history'].includes(verb)
      return {
        ...operation(
          `plan_${kind}_${verb}` as const,
          domain + ' ' + verb,
          'plans/' + domain + '/' + verb,
          read ? 'read' : 'mutate',
          `${verb} Woo ${domain} items.` +
            (read
              ? ''
              : verb === 'create'
                ? ' Reuse operationKey on retry. Times are Unix milliseconds.'
                : ' Provide the current revision.')
        ),
        kind,
        action: verb
      }
    })
)
export const WOO_OPERATIONS = [
  ...WOO_PLAN_OPERATIONS,
  operation(
    'plan_preview',
    'briefing preview',
    'plans/briefing/preview',
    'read',
    'Preview the live briefing evidence without sending or changing the schedule.'
  ),
  operation(
    'woo_work_overview',
    'work overview',
    'work/overview',
    'read',
    'Summarize active task threads across projects by status and update time.'
  ),
  operation(
    'woo_match_agents',
    'agent match',
    'agents/match',
    'read',
    'Find active project members by name and declared responsibilities.'
  ),
  operation(
    'woo_list_dispatches',
    'woo dispatches',
    'dispatches/list',
    'read',
    'Find Woo dispatches by request, project, thread, agent or handoff status.'
  ),
  operation(
    'woo_cancel_dispatch',
    'woo cancel',
    'dispatches/cancel',
    'mutate',
    'Cancel one queued or confirmation-pending Woo handoff by publication message ID.'
  ),
  operation(
    'woo_search_work',
    'work search',
    'work/search',
    'read',
    'Find projects and threads across the workspace.'
  ),
  operation(
    'woo_read_thread',
    'work evidence',
    'work/evidence',
    'read',
    'Read thread evidence by Cowoo link.'
  ),
  operation(
    'woo_work_upper_bound',
    'work watermark',
    'work/watermark',
    'read',
    'Freeze the last available change sequence.',
    'GET'
  ),
  operation(
    'woo_read_work_changes',
    'work changes',
    'work/changes',
    'read',
    'Read changes in a bounded sequence range.'
  ),
  operation(
    'woo_inspect_destination',
    'woo inspect',
    'destinations/inspect',
    'read',
    'Verify a recipient and audience before dispatch.'
  ),
  operation(
    'woo_dispatch_work',
    'woo dispatch',
    'dispatches',
    'mutate',
    'Queue work against a verified destination revision.'
  ),
  operation(
    'woo_read_dispatch_receipt',
    'woo receipt',
    'dispatches/receipt',
    'read',
    'Check delivery and replies by message ID.'
  ),
  operation(
    'woo_retry_group_sync',
    'woo retry-sync',
    'dispatches/retry-sync',
    'mutate',
    'Retry synchronization of the original group message.'
  ),
  operation(
    'woo_create_work_project',
    'project create',
    'projects',
    'mutate',
    'Create a managed project under the configured root.'
  ),
  operation(
    'woo_create_work_thread',
    'woo create-thread',
    'threads',
    'mutate',
    'Create a task thread in an authorized project.'
  ),
  operation(
    'woo_ensure_work_team',
    'agent ensure-team',
    'teams',
    'mutate',
    'Reuse or create project roles.'
  ),
  operation(
    'woo_ask_private',
    'woo inquire',
    'inquiries',
    'mutate',
    'Request a private fact check.'
  ),
  operation(
    'woo_read_private_record',
    'woo inquiry-record',
    'inquiries/record',
    'read',
    'Read a private coordination record.'
  ),
  operation(
    'woo_mark_confidential',
    'woo confidential',
    'inquiries/confidential',
    'mutate',
    'Stop sharing the current matter.'
  ),
  operation(
    'woo_cancel_private',
    'woo cancel-inquiry',
    'inquiries/cancel',
    'mutate',
    'Cancel a private coordination.'
  ),
  operation(
    'woo_retry_private',
    'woo retry-inquiry',
    'inquiries/retry',
    'mutate',
    'Retry a failed private exchange.'
  ),
  operation(
    'read_source_thread',
    'woo source',
    'inquiries/source',
    'read',
    'Read an allowed source thread.'
  ),
  operation(
    'reply_to_woo',
    'woo reply',
    'inquiries/replies',
    'mutate',
    'Answer a private inquiry.'
  ),
  operation(
    'woo_list_preferences',
    'woo preferences',
    'learned-preferences',
    'read',
    'List learned preferences.',
    'GET'
  ),
  operation(
    'woo_learn_preference',
    'woo learn',
    'learned-preferences',
    'mutate',
    'Record a preference supported by owner evidence.'
  ),
  operation(
    'woo_explain_preference',
    'woo explain',
    'learned-preferences/evidence',
    'read',
    'Show evidence for a preference.'
  ),
  operation(
    'woo_correct_preference',
    'woo correct',
    'learned-preferences/corrections',
    'mutate',
    'Correct a learned preference.'
  ),
  operation(
    'woo_forget_preference',
    'woo forget',
    'learned-preferences/removals',
    'mutate',
    'Forget a learned preference.'
  ),
  operation(
    'woo_track_progress',
    'follow-up progress',
    'plans/follow-up/progress',
    'mutate',
    'Record verified progress on a linked active follow-up.'
  ),
  operation(
    'woo_check_progress',
    'follow-up inquire',
    'plans/follow-up/inquire',
    'mutate',
    'Privately check a due follow-up with its linked agent.'
  ),
  operation(
    'woo_observe',
    'follow-up observe',
    'plans/follow-up/observe',
    'mutate',
    'Record a silent task observation from patrol evidence.'
  ),
  operation(
    'woo_patrol_status',
    'patrol status',
    'patrol/status',
    'read',
    'Read the patrol checkpoint and last run.'
  ),
  operation(
    'woo_patrol_run',
    'patrol run',
    'patrol/run',
    'mutate',
    'Request one incremental check after this turn.'
  ),
  operation(
    'woo_patrol_history',
    'patrol history',
    'patrol/history',
    'read',
    'Read recent patrol runs.'
  ),
  operation(
    'publish_woo_update',
    'woo notify',
    'notifications',
    'mutate',
    'Notify the owner of an important internal update.'
  ),
  operation(
    'report_to_woo',
    'woo report',
    'reports',
    'mutate',
    'Report a project development to Woo.'
  )
] as const

export type WooOperationName = (typeof WOO_OPERATIONS)[number]['name']
