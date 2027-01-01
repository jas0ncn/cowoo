import { constants } from 'node:fs'
import { mkdir, open, readdir, rm } from 'node:fs/promises'
import { join } from 'node:path'
import {
  activeDaemonLog,
  DAEMON_LOG_DIRECTORY,
  DAEMON_LOG_FILENAME,
  DAEMON_LOG_WINDOW_MS,
  formatDiagnosticLine,
  writeDiagnosticLog,
  type EngineKind,
  type MessageStatus,
  type TransportKind
} from '@cowoo/shared'
import type { EngineLogEvent } from '@cowoo/agent-engine'
import type { DaemonOperationalEvent } from './daemon-operational-events.js'
import type { GrowthLogEvent } from '../agents/growth-log-events.js'

export type DaemonLogEvent =
  | DaemonOperationalEvent
  | { event: 'starting' | 'log_rotated' }
  | { event: 'listening'; port: number }
  | { event: 'startup_failed' | 'process_failed'; code?: string }
  | { event: 'stopping'; signal: 'SIGINT' | 'SIGTERM' | 'desktop_disconnect' }
  | { event: 'request_failed'; status: number; route: string; code?: string }
  | { event: 'connector_event_failed'; code?: string }
  | { event: 'telegram_reaction_failed'; code: string }
  | { event: 'engine_models_refresh_failed'; engine: EngineKind; code?: string }
  | { event: 'automation_dispatch_failed'; automationId: string; error: string }
  | { event: 'turn_settlement_failed' | 'message_update_failed'; messageId: string; code?: string }
  | { event: 'distillation_failed'; threadId: string; agentId?: string; code?: string }
  | GrowthLogEvent
  | {
      event:
        | 'growth_retention_prune_failed'
        | 'growth_recovery_failed'
        | 'distillation_sweep_failed'
      error: string
    }
  | {
      event: 'turn_started'
      turnKey: string
      source: 'thread' | 'automation'
      transport?: TransportKind
    }
  | {
      event: 'turn_finished'
      turnKey: string
      status: MessageStatus
      elapsedMs: number
      failureKind?: 'turn_setup_failed' | 'engine_error' | 'resume_failed' | 'human_input_required'
    }
  | EngineLogEvent

export type DaemonLogWriter = (event: DaemonLogEvent) => void

export function createDaemonLog(rootDir: string) {
  const directory = join(rootDir, DAEMON_LOG_DIRECTORY)
  let active: ReturnType<typeof activeDaemonLog>
  let timer: ReturnType<typeof setTimeout> | undefined
  let reportedFailure = false
  let pending = Promise.resolve()
  let closed = false

  async function appendEntry(entry: string, now: number) {
    const append = async (name: string) => {
      const file = await open(
        join(directory, name),
        constants.O_APPEND |
          constants.O_CREAT |
          constants.O_WRONLY |
          constants.O_NOFOLLOW |
          constants.O_NONBLOCK,
        0o600
      )
      try {
        await file.writeFile(entry)
      } finally {
        await file.close()
      }
    }

    try {
      if (active && now >= active.startedAt && now - active.startedAt < DAEMON_LOG_WINDOW_MS) {
        await append(active.name)
        return
      }

      await mkdir(directory, { recursive: true, mode: 0o700 })
      const names = await readdir(directory)
      const next = activeDaemonLog(names, now) ?? { name: `daemon-${now}.log`, startedAt: now }
      await append(next.name)
      for (const name of names) {
        if (name !== next.name && DAEMON_LOG_FILENAME.test(name))
          await rm(join(directory, name), { force: true })
      }
      active = next
      clearTimeout(timer)
      if (!closed) {
        timer = setTimeout(
          () => void write({ event: 'log_rotated' }),
          next.startedAt + DAEMON_LOG_WINDOW_MS - Date.now()
        ).unref()
      }
    } catch {
      if (!reportedFailure) writeDiagnosticLog(console.warn, 'daemon', 'log_write_failed')
      reportedFailure = true
    }
  }

  function write({ event, ...fields }: DaemonLogEvent) {
    if (closed) return pending
    const now = Date.now()
    const entry = `${formatDiagnosticLine('daemon', event, fields, now)}\n`
    pending = pending.then(() => appendEntry(entry, now))
    return pending
  }

  return {
    write,
    async close() {
      closed = true
      clearTimeout(timer)
      await pending
    }
  }
}
