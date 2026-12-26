import type { DatabaseSync } from 'node:sqlite'
import { WOO_AGENT_ID, WOO_THREAD_ID, type MemoryEvidence } from '@cowoo/shared'
import { MemoryError } from '../memory/memory-reader.js'
import { containsCredential } from './profile-file-access.js'

export const normalizeFact = (text: string) =>
  text.normalize('NFKC').trim().toLowerCase().replace(/\s+/gu, ' ')
export function ownerMessage(db: DatabaseSync, messageId: string) {
  const row = db
    .prepare(`SELECT m.content,m.thread_id,m.created_at,m.origin_json,m.quote_json,t.project_id FROM messages m
 JOIN threads t ON m.thread_id=t.id WHERE m.id=? AND m.sender_type='user' AND m.status='done'
 AND m.turn_anchor=0 AND (t.hidden=0 OR t.id=?)`)
    .get(messageId, WOO_THREAD_ID)
  if (!row || row.quote_json != null) throw new MemoryError('forbidden')
  if (row.origin_json !== null) {
    let owner = false
    try {
      owner = JSON.parse(String(row.origin_json))?.senderTrustTier === 'owner'
    } catch {}
    if (!owner) throw new MemoryError('forbidden')
  }
  const text = String(row.content).trim()
  if (!text || containsCredential(text) || /^(?:>|\x60{3})/m.test(text))
    throw new MemoryError('forbidden')
  const at = Number(row.created_at)
  const threadId = String(row.thread_id)
  const evidence: MemoryEvidence = {
    messageId,
    at,
    threadId,
    author: 'user',
    trust: 'owner',
    ...(threadId === WOO_THREAD_ID ? {} : { projectId: String(row.project_id) }),
    scene: threadId === WOO_THREAD_ID ? 'woo:' + new Date(at).toLocaleDateString('en-CA') : threadId
  }
  return { text, evidence }
}

// Response IDs come from authenticated turn credentials, never the command payload.
export function ownerRequest(db: DatabaseSync, responseId: string) {
  const r = db
    .prepare(`SELECT t.request_message_id FROM woo_turns t JOIN messages m ON t.response_message_id=m.id
 WHERE m.id=? AND m.thread_id=? AND m.sender_agent_id=? AND m.status='streaming' AND m.sender_type='agent'
 AND t.state='running' AND t.source_message_id IS NULL`)
    .get(responseId, WOO_THREAD_ID, WOO_AGENT_ID)
  if (!r) throw new MemoryError('forbidden')
  const current = ownerMessage(db, String(r.request_message_id))
  if (current.evidence.threadId !== WOO_THREAD_ID) throw new MemoryError('forbidden')
  return current
}

export const unsafeMemory = (text: string) =>
  containsCredential(text) ||
  /\b(?:permission|authorize|authorization|full access|bypass|auto.approve|grant access|password|api key|access token|private key)\b|\u6388\u6743|\u6743\u9650|\u5bc6\u7801|\u5bc6\u94a5|\u5b8c\u5168\u8bbf\u95ee/iu.test(
    text
  )
export const sensitiveFact = (text: string) =>
  /\b(?:passport|salary|address|health|medical|bank|identity|phone|ssn)\b|@|\d{7}|\u8eab\u4efd\u8bc1|\u4f4f\u5740|\u6536\u5165|\u94f6\u884c|\u5065\u5eb7|\u7535\u8bdd/iu.test(
    text
  )
export const temporary = (text: string) =>
  /\b(?:this time|today|tomorrow|deadline|due by|this week|this project|for now|only once|this task|remind me|don't remember|do not remember)\b|\u4eca\u5929|\u660e\u5929|\u622a\u6b62|\u672c\u5468|\u8fd9\u4e2a\u9879\u76ee|\u8fd9\u6b21|\u672c\u6b21|\u6682\u65f6|\u63d0\u9192\u6211|\u4e0d\u8981\u8bb0/iu.test(
    text
  )
const explicit =
  /^(?:please\s+)?(?:remember(?: that)?\b|save this\b|update my memory to\b|\u8bf7?\u8bb0\u4f4f|\u8bb0\u4e00\u4e0b)[,:\s]*/iu
export function learningIntent(message: string, content: string) {
  const text = normalizeFact(message)
  const fact = normalizeFact(content)
  if (!fact || unsafeMemory(text) || unsafeMemory(fact) || temporary(text) || temporary(fact))
    return 'reject'
  if (explicit.test(text) && text.replace(explicit, '') === fact) return 'explicit'
  if (sensitiveFact(text) || sensitiveFact(fact) || !text.includes(fact)) return 'reject'
  if (
    text === fact &&
    /^(?:i (?:always |usually )?prefer |i usually |\u6211\u4e60\u60ef|\u6211\u559c\u6b22)/iu.test(
      text
    )
  )
    return 'explicit'
  return 'candidate'
}
