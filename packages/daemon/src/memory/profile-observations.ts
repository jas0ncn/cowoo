import type { DatabaseSync } from 'node:sqlite'
import { messageAgentMentions, type WorkHabit } from '@cowoo/shared'
import type { TurnCallerContext } from '../auth/turn-credentials.js'
import { sensitiveFact, temporary, unsafeMemory } from '../woo/learning-evidence.js'
import { MemoryError } from './memory-reader.js'
import { hashText } from './user-profile-renderer.js'

const patterns: Record<WorkHabit, RegExp> = {
  small_commits:
    /\b(?:small|separate|atomic|incremental) commits?\b|commit (?:separately|in batches)|(?:\u5206\u6279|\u5206\u5f00|\u5206\u522b|\u62c6\u5206).{0,8}(?:\u63d0\u4ea4|commit)/iu,
  verify_changes:
    /\b(?:run (?:the )?tests|test (?:it|your changes)|verify (?:the )?changes)\b|\u81ea\u5df1.{0,5}(?:\u6d4b|\u9a8c\u8bc1)|\u5148(?:\u6d4b\u8bd5|\u9a8c\u8bc1)/iu,
  plan_first:
    /\b(?:plan first|discuss (?:the )?(?:plan|design) first)\b|\u5148.{0,4}(?:\u8ba8\u8bba|\u8bbe\u8ba1|\u51fa\u65b9\u6848)/iu,
  show_preview:
    /\b(?:show (?:me )?a preview|preview first)\b|\u5148.{0,5}(?:\u9884\u89c8|\u770b.{0,3}\u6548\u679c)/iu,
  brief_updates:
    /\b(?:brief updates|keep (?:it|updates) short|concise replies)\b|\u7b80\u77ed\u6c47\u62a5|\u7b80\u6d01\u56de\u590d/iu,
  detailed_updates: /\bdetailed (?:updates|replies)\b|\u8be6\u7ec6(?:\u6c47\u62a5|\u56de\u590d)/iu,
  report_blockers:
    /\b(?:report|flag) blockers\b|\u9047\u5230\u963b\u585e.{0,4}(?:\u544a\u8bc9\u6211|\u6c47\u62a5)/iu
}
export function observationText(raw: string, recipient: string) {
  if (!raw.includes('@')) return raw.trim()
  let text = raw
  for (const mention of messageAgentMentions(raw, [recipient]).toReversed()) {
    if (mention.name.toLowerCase() !== recipient.toLowerCase()) continue
    text = text.slice(0, mention.index) + ' ' + text.slice(mention.index + mention.length)
  }
  return text.trim()
}

export function observeUser(db: DatabaseSync, caller: TurnCallerContext, habit: WorkHabit) {
  const row = db
    .prepare(`SELECT a.name recipient,u.id,u.content,u.created_at,u.sender_type,u.status,u.turn_anchor,u.origin_json,u.quote_json
 FROM messages m JOIN agents a ON a.id=m.sender_agent_id JOIN threads t ON m.thread_id=t.id JOIN messages u ON u.thread_id=t.id
 WHERE m.id=? AND m.thread_id=? AND m.sender_type='agent' AND m.sender_agent_id=? AND m.status='streaming'
 AND t.project_id=? AND t.hidden=0 AND t.archived_at IS NULL AND t.status<>'archived' AND u.rowid<m.rowid AND u.created_at<=m.created_at
 ORDER BY u.rowid DESC LIMIT 1`)
    .get(caller.sourceMessageId, caller.threadId, caller.agentId, caller.projectId)
  if (
    !row ||
    row.sender_type !== 'user' ||
    row.status !== 'done' ||
    row.turn_anchor !== 0 ||
    row.origin_json !== null ||
    row.quote_json !== null
  )
    throw new MemoryError('forbidden')
  const raw = String(row.content)
  if (raw.length > 2000) throw new MemoryError('invalid')
  const text = observationText(raw, String(row.recipient))
  if (
    unsafeMemory(text) ||
    sensitiveFact(text) ||
    temporary(text) ||
    /[?>\uFF1F\x60"]|\b(?:no|not|never|avoid|don['\u2019]t|dislike|hate|stop|without|instead of|skip)\b|[\u4e0d\u65e0\u6ca1]|(?<!\u5206)\u522b/iu.test(
      text
    ) ||
    !patterns[habit].test(text)
  )
    throw new MemoryError('invalid')
  const result = db
    .prepare(`INSERT OR IGNORE INTO profile_observations(message_id,habit,agent_id,evidence_hash,observed_at)
 SELECT ?,?,?,?,? WHERE NOT EXISTS (SELECT 1 FROM profile_choices WHERE subject=? AND visibility='forgotten')`)
    .run(
      String(row.id),
      habit,
      caller.agentId,
      hashText(raw),
      Number(row.created_at),
      'habit:' + habit
    )
  return result.changes > 0
}
