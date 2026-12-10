import type { Automation, AutomationRun, DaemonWsEvent, Message, Thread } from '@cowoo/shared'
import type { DatabaseSync } from 'node:sqlite'
import type { ProjectRepository } from '../db/project-repository.js'
import type { ThreadTurnRunner } from '../coordinator/turns/thread-turn-runner.js'
import type { DaemonLogWriter } from '../server/daemon-log.js'
import type { AutomationStore } from './automation-store.js'

const TICK_INTERVAL_MS = 15_000
const TURN_POLL_INTERVAL_MS = 2_000

export interface AutomationSchedulerDeps {
  readonly store: AutomationStore
  readonly repository: ProjectRepository
  readonly turnRunner: ThreadTurnRunner
  readonly db: DatabaseSync
  readonly broadcast: (event: DaemonWsEvent) => void
  readonly log?: DaemonLogWriter
}

function runThreadTitle(automation: Automation): string {
  const timestamp = new Date().toISOString().slice(0, 16).replace('T', ' ')
  return `${automation.name} · ${timestamp}`.slice(0, 120)
}

export class AutomationScheduler {
  private readonly runs = new Set<Promise<void>>()
  private readonly runningIds = new Set<string>()
  private readonly abortControllers = new Map<string, AbortController>()
  private timer: ReturnType<typeof setInterval> | null = null

  constructor(private readonly deps: AutomationSchedulerDeps) {}

  start(): void {
    if (this.timer) return
    this.timer = setInterval(() => this.tick(), TICK_INTERVAL_MS)
  }

  async stop(): Promise<void> {
    if (this.timer) {
      clearInterval(this.timer)
      this.timer = null
    }
    for (const controller of this.abortControllers.values()) {
      controller.abort(new Error('Daemon shutting down'))
    }
    await Promise.allSettled(this.runs)
  }

  tick(now: number = Date.now()): void {
    for (const automation of this.deps.store.listDue(now)) {
      if (this.runningIds.has(automation.id)) continue
      const advanced = this.deps.store.advanceNextRun(automation.id, now)
      if (advanced) this.deps.broadcast({ kind: 'automation_updated', automation: advanced })
      this.executeAutomation(advanced ?? automation)
    }
  }

  runNow(automationId: string): { readonly run: AutomationRun; readonly automation: Automation } {
    const automation = this.deps.store.get(automationId)
    if (!automation) throw new Error(`Automation not found: ${automationId}`)
    if (this.runningIds.has(automationId)) {
      throw new Error(`Automation "${automation.name}" is already running.`)
    }
    if (!automation.runContext) {
      throw new Error('Select a run context for the automation before running it.')
    }
    return this.executeAutomation(automation)
  }

  private executeAutomation(automation: Automation): {
    readonly run: AutomationRun
    readonly automation: Automation
  } {
    const started = this.deps.store.startRun(automation.id, Date.now())
    this.deps.broadcast({ kind: 'automation_run_updated', run: started.run })
    this.deps.broadcast({ kind: 'automation_updated', automation: started.automation })
    this.runningIds.add(automation.id)
    const running = this.dispatch(automation, started.run)
    this.runs.add(running)
    void running.finally(() => this.runs.delete(running))
    return started
  }

  private async dispatch(automation: Automation, run: AutomationRun): Promise<void> {
    const controller = new AbortController()
    this.abortControllers.set(automation.id, controller)
    let threadId = automation.threadId
    try {
      const { project, agent } = this.deps.store.resolveTarget(
        automation.projectId,
        automation.agentId
      )
      const thread =
        automation.runContext === 'fixed_thread'
          ? this.deps.store.resolveFixedThread(automation)
          : this.deps.repository.createThread({
              projectId: project.id,
              title: runThreadTitle(automation)
            })
      threadId = thread.id
      if (this.hasPendingTurn(thread, agent.id)) {
        this.finish(automation.id, run.id, {
          status: 'done',
          output: `Skipped: ${agent.name} still has a pending turn in this thread.`,
          threadId: thread.id
        })
        return
      }

      const result = this.deps.turnRunner.sendUserMessage({
        threadId: thread.id,
        targetAgentId: agent.id,
        content: `[Automation: ${automation.name}]\n\n${automation.prompt}`,
        forceTargetAgentId: true
      })
      if (result.queuedItems.length > 0) {
        this.finish(automation.id, run.id, {
          status: 'done',
          output: 'Queued behind the agent turn already running in this thread.',
          threadId: thread.id
        })
        return
      }
      if (!result.agentMessage) {
        throw new Error('The agent turn could not be started.')
      }
      const message = await this.waitForMessage(result.agentMessage, controller.signal)
      this.finish(automation.id, run.id, {
        status: message.status === 'done' ? 'done' : 'error',
        output: message.content,
        errorMessage:
          message.status === 'done'
            ? null
            : message.status === 'aborted'
              ? 'The agent turn was stopped before it finished.'
              : 'The agent turn failed.',
        threadId: thread.id
      })
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error)
      if (automation.runContext === 'fixed_thread') this.pause(automation.id)
      this.deps.log?.({
        event: 'automation_dispatch_failed',
        automationId: automation.id,
        error: message
      })
      this.finish(automation.id, run.id, {
        status: 'error',
        output: '',
        errorMessage: message,
        threadId
      })
    } finally {
      this.abortControllers.delete(automation.id)
      this.runningIds.delete(automation.id)
    }
  }

  private hasPendingTurn(thread: Thread, agentId: string): boolean {
    return this.deps.turnRunner.hasPendingTurn(thread.id, agentId)
  }

  private async waitForMessage(message: Message, signal: AbortSignal): Promise<Message> {
    let current = message
    while (!signal.aborted && current.status === 'streaming') {
      await new Promise((resolve) => setTimeout(resolve, TURN_POLL_INTERVAL_MS))
      const row = this.deps.db
        .prepare('SELECT status, content FROM messages WHERE id = ?')
        .get(current.id) as { status: Message['status']; content: string } | undefined
      if (!row) return { ...current, status: 'error' }
      current = { ...current, status: row.status, content: row.content }
    }
    if (signal.aborted && current.status === 'streaming') {
      return { ...current, status: 'aborted' }
    }
    return current
  }

  private pause(automationId: string): void {
    const paused = this.deps.store.update(automationId, { enabled: false })
    if (paused) this.deps.broadcast({ kind: 'automation_updated', automation: paused })
  }

  private finish(
    automationId: string,
    runId: string,
    result: {
      readonly status: 'done' | 'error'
      readonly output: string
      readonly errorMessage?: string | null
      readonly threadId: string | null
    }
  ): void {
    const finished = this.deps.store.finishRun(runId, automationId, result)
    const run = this.deps.store.getRun(runId)
    if (run) this.deps.broadcast({ kind: 'automation_run_updated', run })
    this.deps.broadcast({ kind: 'automation_updated', automation: finished.automation })
  }
}
