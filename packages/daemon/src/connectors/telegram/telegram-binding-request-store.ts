import type { TelegramBindingRequest, TelegramIssue } from '@cowoo/shared'
import type { DatabaseSync } from 'node:sqlite'

export interface BindingRequest extends TelegramBindingRequest {
  codeHash: string
  botGeneration: number
  ownerRevision: number
  fallbackAgentId: string | null
}

interface BindRequestRow {
  id: string
  project_id: string
  bot_id: string
  status: TelegramBindingRequest['status']
  binding_id: string | null
  expires_at: number
  issue_json: string | null
  code_hash: string
  bot_generation: number
  owner_revision: number
  fallback_agent_id: string | null
}

function readBindRequest(row: BindRequestRow): BindingRequest {
  return {
    id: row.id,
    projectId: row.project_id,
    botId: row.bot_id,
    status: row.status,
    bindingId: row.binding_id,
    expiresAt: row.expires_at,
    issue: row.issue_json ? (JSON.parse(row.issue_json) as TelegramIssue) : null,
    codeHash: row.code_hash,
    botGeneration: row.bot_generation,
    ownerRevision: row.owner_revision,
    fallbackAgentId: row.fallback_agent_id
  }
}

export class TelegramBindingRequestStore {
  constructor(private readonly db: DatabaseSync) {}

  list(): TelegramBindingRequest[] {
    const rows = this.db
      .prepare(`SELECT * FROM telegram_binding_requests
      ORDER BY status = 'waiting_for_group' DESC, rowid DESC LIMIT 100`)
      .all() as unknown as BindRequestRow[]
    return rows.map((row) => {
      const { id, projectId, botId, status, bindingId, expiresAt, issue } = readBindRequest(row)
      return { id, projectId, botId, status, bindingId, expiresAt, issue }
    })
  }

  requestByCode(codeHash: string): BindingRequest | null {
    const row = this.db
      .prepare('SELECT * FROM telegram_binding_requests WHERE code_hash = ?')
      .get(codeHash) as BindRequestRow | undefined
    return row ? readBindRequest(row) : null
  }

  insertRequest(request: BindingRequest): void {
    this.db
      .prepare(`INSERT INTO telegram_binding_requests (id, bot_id, project_id, fallback_agent_id,
      code_hash, bot_generation, owner_revision, status, expires_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`)
      .run(
        request.id,
        request.botId,
        request.projectId,
        request.fallbackAgentId,
        request.codeHash,
        request.botGeneration,
        request.ownerRevision,
        request.status,
        request.expiresAt
      )
  }

  finishRequest(
    id: string,
    status: TelegramBindingRequest['status'],
    bindingId: string | null = null,
    issue: TelegramIssue | null = null
  ): boolean {
    return Boolean(
      this.db
        .prepare(`UPDATE telegram_binding_requests SET status = ?, binding_id = ?, issue_json = ?
      WHERE id = ? AND status = 'waiting_for_group'`)
        .run(status, bindingId, issue && JSON.stringify(issue), id).changes
    )
  }

  cancelRequest(id: string): boolean {
    return Boolean(
      this.db
        .prepare(`UPDATE telegram_binding_requests SET status = 'cancelled', issue_json = NULL
      WHERE id = ? AND status IN ('waiting_for_group', 'conflict')`)
        .run(id).changes
    )
  }

  resolveRebind(bindingId: string, projectId: string): void {
    this.db
      .prepare(`UPDATE telegram_binding_requests SET status = 'bound', issue_json = NULL
      WHERE binding_id = ? AND project_id = ? AND status = 'conflict'`)
      .run(bindingId, projectId)
  }

  expire(now: number): boolean {
    return Boolean(
      this.db
        .prepare(`UPDATE telegram_binding_requests SET status = 'expired', issue_json = ?
      WHERE status = 'waiting_for_group' AND expires_at <= ?`)
        .run(
          JSON.stringify({
            code: 'binding_expired',
            message: 'Start a new group binding request in Cowoo Desktop.'
          }),
          now
        ).changes
    )
  }
}
